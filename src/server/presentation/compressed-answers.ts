import { promisify } from "node:util";
import { brotliCompress, constants } from "node:zlib";

const compressBrotli = promisify(brotliCompress);

// 圧縮する中身。画像は、もう圧縮されている。
// アシスタントの答え(`application/x-ndjson`)は、届いた順に出すので、まとめてから送ると遅れる。
const COMPRESSED_TYPES: ReadonlySet<string> = new Set([
  "application/json",
  "text/css",
  "text/javascript",
]);

// これより短い答えは、1回で届くので、圧縮しても速くならない。
const MIN_BYTES = 1024;

// ファイルは1回だけ圧縮して使い回すので、いちばん小さくなる強さにする。
const FILE_QUALITY = constants.BROTLI_MAX_QUALITY;
// データは送るたびに圧縮するので、待たせない強さにする。
const DATA_QUALITY = 5;

function acceptsBrotli(request: Request): boolean {
  return (request.headers.get("Accept-Encoding") ?? "")
    .split(",")
    .some((each) => /^\s*br\s*(?:;\s*q=(?!0(?:\.0*)?\s*$).*)?$/.test(each));
}

function isCompressible(response: Response): boolean {
  const type = response.headers.get("Content-Type")?.split(";")[0]?.trim();
  return (
    response.status === 200 &&
    response.body !== null &&
    !response.headers.has("Content-Encoding") &&
    type !== undefined &&
    COMPRESSED_TYPES.has(type)
  );
}

function compress(
  bytes: Uint8Array,
  quality: number,
): Promise<Uint8Array<ArrayBuffer>> {
  return compressBrotli(bytes, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: quality,
      [constants.BROTLI_PARAM_SIZE_HINT]: bytes.byteLength,
    },
  });
}

/**
 * 応答を圧縮して返すための、入口の関数を包む道具を作る。
 *
 * 遅い回線を通る、デバイスの入口に使う。`tailscale serve` は、圧縮せず、届いた形のまま渡す。
 * Mac の画面は、同じ Mac の中の通信なので、包んでも速くならない。
 *
 * `ETag` のある答えはファイルとみなし、同じ `ETag` の間は、圧縮した結果を使い回す。
 * 圧縮は、ほかの要求を待たせないよう、サーバーの処理とは別のスレッドで行う。
 *
 * @returns 入口の関数を受け取り、圧縮して返す関数にする道具。圧縮しない答えは、そのまま返す。
 */
export function createAnswerCompressor(): (
  answer: (request: Request) => Response | Promise<Response>,
) => (request: Request) => Promise<Response> {
  const files = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();

  const compressFile = (etag: string, response: Response) => {
    const kept = files.get(etag);
    if (kept !== undefined) return kept;
    const made = response
      .bytes()
      .then((bytes) => compress(bytes, FILE_QUALITY));
    files.set(etag, made);
    // 作れなかった結果は、覚えない。
    made.catch(() => files.delete(etag));
    return made;
  };

  return (answer) => async (request) => {
    const response = await answer(request);
    if (!acceptsBrotli(request) || !isCompressible(response)) return response;
    const headers = new Headers(response.headers);
    headers.delete("Content-Length");
    headers.append("Vary", "Accept-Encoding");
    const etag = response.headers.get("ETag");
    if (etag === null) {
      const bytes = await response.bytes();
      if (bytes.byteLength < MIN_BYTES) return new Response(bytes, { headers });
      headers.set("Content-Encoding", "br");
      return new Response(await compress(bytes, DATA_QUALITY), { headers });
    }
    headers.set("Content-Encoding", "br");
    return new Response(await compressFile(etag, response), { headers });
  };
}
