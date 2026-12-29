/** 点検の一覧のパス。 */
export const SCHEDULED_CHECKS_PATH = "/scheduled-checks";

/** 1つの点検を指す値。同じ名前の点検が、ほかのプロダクトやリポジトリにもあるので、3つで指す。 */
export type ScheduledCheckTarget = {
  readonly productId: string;
  /** 登録を持つリポジトリ(`owner/name`)。 */
  readonly repository: string;
  readonly name: string;
};

// 文字の並びを、16進の16桁にする。守りのためではなく、短く見分けるためのハッシュ(cyrb53 の作り)である。
function hashOf(text: string): string {
  let high = 0xdeadbeef;
  let low = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    high = Math.imul(high ^ code, 0x9e3779b1);
    low = Math.imul(low ^ code, 0x5f356495);
  }
  high =
    Math.imul(high ^ (high >>> 16), 0x85ebca6b) ^
    Math.imul(low ^ (low >>> 13), 0xc2b2ae35);
  low =
    Math.imul(low ^ (low >>> 16), 0x85ebca6b) ^
    Math.imul(high ^ (high >>> 13), 0xc2b2ae35);
  return [high, low]
    .map((half) => (half >>> 0).toString(16).padStart(8, "0"))
    .join("");
}

/**
 * 点検の詳細のパスに入れる ID を作る。
 *
 * 点検は、リポジトリの設定のファイルに名前だけで登録される。保存した ID を持つのは、頻度を決めた後である。
 * 決める前の点検にも同じ ID を使えるように、指す値から計算する。
 *
 * @param target 指す点検。
 * @returns 英数字だけの16文字。同じ点検なら、いつも同じである。
 */
export function scheduledCheckPageId({
  productId,
  repository,
  name,
}: ScheduledCheckTarget): string {
  return hashOf(JSON.stringify([productId, repository, name]));
}

/**
 * 点検の詳細のパスを作る。通知を押したときの行き先にも使う。
 *
 * @param target 指す点検。
 */
export function scheduledCheckPath(target: ScheduledCheckTarget): string {
  return `${SCHEDULED_CHECKS_PATH}/${scheduledCheckPageId(target)}`;
}
