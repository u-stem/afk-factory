import { MAX_REQUEST_BODY_BYTES } from "@/server/presentation/request-limits";

/** 画像つきで作業項目を足すルートの、`/api` を除いたパス。 */
export const WITH_IMAGES_PATH = "/work-items/with-images";

/**
 * 画像を受ける要求か。
 *
 * この要求だけが、multipart の本文(`requestGuard`)と、画像の分だけ大きい本文(`createBodyLimit`)を送れる。
 *
 * @param method 要求のメソッド。大文字。
 * @param url 要求の URL。
 */
export function isImageUpload(method: string, url: string): boolean {
  return (
    method === "POST" && new URL(url).pathname === `/api${WITH_IMAGES_PATH}`
  );
}

type Handler = (request: Request) => Response | Promise<Response>;

// `Bun.serve` のサーバーのうち、idleTimeout を変える口だけ。
type IdleTimeoutServer = {
  timeout(request: Request, seconds: number): void;
};

// Bun.serve が、`maxRequestBodySize` を超えた要求に返す答えと同じにする。
function tooLarge(): Response {
  return new Response(null, { status: 413 });
}

// 上限まで読む。超えたら、残りを読まずに undefined を返す。
async function readUpTo(
  body: ReadableStream<Uint8Array>,
  limit: number,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  // 途中で抜けると、流れは取り消される。
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > limit) return undefined;
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * 画像を受けない要求の本文を、`MAX_REQUEST_BODY_BYTES` に保つ道具を作る。
 *
 * `Bun.serve` の `maxRequestBodySize` は、サーバー全体に1つで、画像を受ける要求に合わせてある。ほかの入口は、これで包んで、手前で断る。
 *
 * - `Content-Length` が上限を超えれば、本文を読まずに 413 を返す
 * - 長さが分からない本文は、上限まで読む。超えれば 413 を返し、収まれば、読んだ本文で要求を組み直して渡す
 *
 * @returns `limit` は、入口の処理を包む関数。
 *   `liftIdleTimeout` は、入口が受けた要求の idleTimeout を外す関数。`server.timeout` は、Bun が渡した要求にしか効かないので、組み直した要求なら、元の要求を渡す。
 */
export function createBodyLimit() {
  const originals = new WeakMap<Request, Request>();

  // `Transfer-Encoding` のある要求の `Content-Length` は、本文の長さを表さない。
  const lengthOf = (request: Request): number | undefined => {
    const text = request.headers.get("Content-Length");
    return text === null || request.headers.has("Transfer-Encoding")
      ? undefined
      : Number(text);
  };

  const limit =
    (handler: Handler): Handler =>
    async (request) => {
      if (isImageUpload(request.method, request.url)) return handler(request);
      const length = lengthOf(request);
      if (length !== undefined && Number.isSafeInteger(length)) {
        return length > MAX_REQUEST_BODY_BYTES ? tooLarge() : handler(request);
      }
      if (request.body === null) return handler(request);
      let body: Uint8Array<ArrayBuffer> | undefined;
      try {
        body = await readUpTo(request.body, MAX_REQUEST_BODY_BYTES);
      } catch {
        // 送る側が途中で切った。サーバーの誤りではないので、内部エラーに数えない。
        return new Response(null, { status: 400 });
      }
      if (body === undefined) return tooLarge();
      const rebuilt = new Request(request.url, {
        method: request.method,
        headers: request.headers,
        body,
        signal: request.signal,
      });
      originals.set(rebuilt, request);
      return handler(rebuilt);
    };

  return {
    limit,
    liftIdleTimeout: (server: IdleTimeoutServer, request: Request): void =>
      server.timeout(originals.get(request) ?? request, 0),
  };
}
