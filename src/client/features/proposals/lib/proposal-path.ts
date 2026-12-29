import type { ScreenLink } from "@/client/lib/back-target";

/** 提案の一覧のパス。 */
export const PROPOSALS_PATH = "/proposals";

/** 提案の一覧の、見出しとパス。詳細の「戻る」が、直前の画面がわからないときに指す。 */
export const PROPOSALS_SCREEN: ScreenLink = {
  title: "提案",
  href: PROPOSALS_PATH,
};

/**
 * 提案1つの詳細のパスを作る。
 *
 * @param number 案の番号。
 */
export function proposalPath(number: number): string {
  return `${PROPOSALS_PATH}/${number}`;
}

/**
 * 監査が見つけた不具合1件の詳細のパスを作る。一覧が同じなので、提案のパスの下に置く。
 *
 * @param number 不具合の番号。
 */
export function defectPath(number: number): string {
  return `${PROPOSALS_PATH}/defects/${number}`;
}

/**
 * 提案と不具合の、詳細のパスの中の番号を読む。サーバーが受ける形と同じで、1 から始まる10進の数字だけを受ける。
 *
 * @param value パスの中の文字。
 * @returns 番号。形が違えば undefined で、画面は「見つかりません」にする。
 */
export function parseProposalNumber(value: string): number | undefined {
  return /^[1-9]\d{0,14}$/.test(value) ? Number(value) : undefined;
}
