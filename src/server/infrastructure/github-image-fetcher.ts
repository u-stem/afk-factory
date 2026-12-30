import type {
  FetchedIssueImage,
  IssueImageFetcher,
} from "@/server/application/ports/issue-image-fetcher";
import { APP_NAME } from "@/server/domain/app-name";
import {
  isAttachedImageUrl,
  isImageHostUrl,
} from "@/server/domain/issue-image";
import {
  readWorkItemImages,
  WORK_ITEM_IMAGE_LIMITS,
} from "@/server/domain/work-item-image";

/** HTTP を送る関数。本物は `fetch`、テストでは偽物を渡す。 */
export type ImageTransport = (
  input: string,
  init: RequestInit,
) => Promise<Response>;

const FAILED: FetchedIssueImage = { ok: false, reason: "fetch_failed" };

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([
  301, 302, 303, 307, 308,
]);

// 答えの本文を読む。上限を超えたら、超えたと分かる分だけを持って、読むのをやめる。
async function readBody(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  while (reader !== undefined && size <= maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  if (size > maxBytes) await reader?.cancel();
  return Buffer.concat(chunks);
}

// 形式と大きさは、画面から付ける画像と同じ関数で確かめる。
function judge(data: Uint8Array): FetchedIssueImage {
  const read = readWorkItemImages([data]);
  const [image] = read.ok ? read.value : [];
  if (image !== undefined) return { ok: true, image };
  const tooLarge =
    !read.ok && read.errors.some((error) => error.code === "too_large");
  return { ok: false, reason: tooLarge ? "too_large" : "unsupported_type" };
}

/**
 * GitHub に添付された画像を取る `IssueImageFetcher` を作る。
 *
 * つなぐのは、添付された画像の住所(`isAttachedImageUrl`)だけである。
 * 転送は自動でたどらない。行き先が画像を置くホスト(`isImageHostUrl`)のときだけ、1回たどる。
 * `gh` のトークンは付けない。住所に付いた鍵を残さないため、失敗の文は捨て、理由だけを返す。
 *
 * @param options `timeoutMs` は、1枚を取り終えるまでの時間の上限(ミリ秒)。`transport` の既定は `fetch`。
 * @returns 画像を取る口。
 */
export function createGithubImageFetcher(options: {
  readonly timeoutMs: number;
  readonly transport?: ImageTransport;
}): IssueImageFetcher {
  const transport: ImageTransport =
    options.transport ?? ((input, init) => fetch(input, init));

  // 転送なら、許した行き先を1回だけたどった答えを返す。許さない行き先なら undefined。
  const request = async (address: string): Promise<Response | undefined> => {
    const init: RequestInit = {
      headers: { accept: "image/*", "user-agent": APP_NAME },
      redirect: "manual",
      signal: AbortSignal.timeout(options.timeoutMs),
    };
    const first = await transport(address, init);
    if (!REDIRECT_STATUSES.has(first.status)) return first;
    await first.body?.cancel();
    const location = first.headers.get("location");
    if (location === null) return undefined;
    const target = new URL(location, address).href;
    return isImageHostUrl(target) ? transport(target, init) : undefined;
  };

  return {
    async fetch(address) {
      if (!isAttachedImageUrl(address)) return FAILED;
      try {
        const response = await request(address);
        if (response?.status !== 200) {
          await response?.body?.cancel();
          return FAILED;
        }
        return judge(await readBody(response, WORK_ITEM_IMAGE_LIMITS.bytes));
      } catch {
        return FAILED;
      }
    },
  };
}
