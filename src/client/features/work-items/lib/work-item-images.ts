import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";

type ImageFailure = WorkItemDetail["imageFailures"][number];

/**
 * 画像を読めなかったときに、画像の代わりに出す文。どの画像を外すのかが分かるよう、番号を入れる。
 *
 * @param name 画像の名前(`imageName`)。
 */
export function imageLoadFailedText(name: string): string {
  return `${name}を読み込めませんでした`;
}

// 理由の値ごとに決まった語。並びは、画面に並べる順である。
const REASON_TEXTS: Readonly<Record<ImageFailure["reason"], string>> = {
  too_large: "大きすぎる",
  too_many: "枚数の上限を超えた",
  unsupported_type: "対応していない形式",
  not_attachment: "GitHub に添付された画像でない",
  not_rendered: "GitHub が描いた本文を読めなかった",
  fetch_failed: "取得できなかった",
};

/**
 * 画像の名前。並び順の番号で言う。
 *
 * @param index 0 からの並び順。
 */
export function imageName(index: number): string {
  return `画像${index + 1}`;
}

/**
 * 取り込めなかった画像の、枚数と理由を伝える1行。
 *
 * @param failures 理由ごとの枚数。
 * @returns 文。取り込めなかった画像がなければ undefined。
 */
export function imageFailuresText(
  failures: readonly ImageFailure[],
): string | undefined {
  if (failures.length === 0) return undefined;
  const order = Object.keys(REASON_TEXTS);
  const reasons = failures
    .toSorted((a, b) => order.indexOf(a.reason) - order.indexOf(b.reason))
    .map(({ reason, count }) => `${REASON_TEXTS[reason]}${count}`)
    .join("、");
  const total = failures.reduce((sum, { count }) => sum + count, 0);
  return `取り込めなかった画像: ${total}枚（${reasons}）`;
}
