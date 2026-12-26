import type { WorkItemImageFailure } from "@/server/domain/work-item-image";

/**
 * Issue の画像を取りに行く時間の上限(ミリ秒)。
 *
 * - `imageMs`: 1枚を取り終えるまで。転送をたどる時間も含む
 * - `roundMs`: 見張りの1回で、画像を待つ時間の合計。ほかの Issue と、見張りのほかの段を待たせないため
 *
 * 決まりは docs/factory/limits.md の「Issue の画像を取る時間の上限」にある。
 */
export const ISSUE_IMAGE_TIME_LIMITS = {
  imageMs: 15 * 1000,
  roundMs: 60 * 1000,
} as const;

// GitHub が、添付された画像だけを置くホスト。
const IMAGE_HOSTS: ReadonlySet<string> = new Set([
  "private-user-images.githubusercontent.com",
  "user-images.githubusercontent.com",
]);

// 添付した人の本文に書かれる住所。
const ATTACHMENT_HOST = "github.com";
const ATTACHMENT_PATH = /^\/user-attachments\/assets\/[0-9a-f-]{36}$/i;

// 利用者の名前やポートの付いた住所は、GitHub が作る形ではないので読まない。
function plainHttpsUrl(address: string): URL | undefined {
  if (!URL.canParse(address)) return undefined;
  const url = new URL(address);
  return url.protocol === "https:" &&
    url.username === "" &&
    url.password === "" &&
    url.port === ""
    ? url
    : undefined;
}

/**
 * 住所が、GitHub が添付された画像を置くホストのものかを答える。転送先として許すのは、このホストだけである。
 *
 * ホストは、完全な一致で比べる。camo(ほかのサイトの画像の中継)と、S3 の置き場は含めない。
 *
 * @param address 画像の住所。
 */
export function isImageHostUrl(address: string): boolean {
  const url = plainHttpsUrl(address);
  return url !== undefined && IMAGE_HOSTS.has(url.hostname);
}

/**
 * 住所が、GitHub に添付された画像のものかを答える。取りに行くのは、この住所だけである。
 *
 * @param address 画像の住所。
 */
export function isAttachedImageUrl(address: string): boolean {
  const url = plainHttpsUrl(address);
  return (
    url !== undefined &&
    (IMAGE_HOSTS.has(url.hostname) ||
      (url.hostname === ATTACHMENT_HOST && ATTACHMENT_PATH.test(url.pathname)))
  );
}

/**
 * 保存する、画像の出どころの住所。GitHub が期限のある鍵を付ける、問い合わせの部分を除く。
 *
 * @param address `isAttachedImageUrl` が真の住所。
 */
export function imageSourceUrl(address: string): string {
  const { origin, pathname } = new URL(address);
  return `${origin}${pathname}`;
}

// 画像の書き方(`![文](住所)` と `<img src="住所">`)。長さに上限を置き、閉じない構文が並んでも、時間を本文の長さに比例させる。
const WRITTEN_IMAGE =
  /(?<=!\[[^\]\n]{0,300}\]\(<?|<img\b[^>]{0,300}?\ssrc=["']?)https:[^\s"'<>()]{1,300}/gi;

/**
 * 書かれた本文にある、添付された画像の数を数える。同じ住所は1枚と数える。
 *
 * 描いた本文を読めないときだけに使う目安である。コードの中に書いたものも数える。
 *
 * @param body 描かれない文を除いた、書かれた本文。
 */
export function countWrittenAttachments(body: string): number {
  const addresses = body.match(WRITTEN_IMAGE) ?? [];
  return new Set(addresses.filter(isAttachedImageUrl)).size;
}

/**
 * 取り込めなかった理由を、理由ごとの枚数にまとめる。
 *
 * @param reasons 画像ごとの理由。
 * @returns 理由ごとの枚数。並びは、理由が初めて出た順。
 */
export function countImageFailures(
  reasons: readonly WorkItemImageFailure["reason"][],
): readonly WorkItemImageFailure[] {
  const counts = new Map<WorkItemImageFailure["reason"], number>();
  for (const reason of reasons) {
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  return [...counts].map(([reason, count]) => ({ reason, count }));
}
