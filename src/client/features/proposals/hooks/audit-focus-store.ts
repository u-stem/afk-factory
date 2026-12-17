import type { FocusTarget } from "@/client/features/proposals/lib/audit-view";

// 「作業項目を足す」で開いたダイアログの、元の行の案の番号。ダイアログを開いてから、閉じ終えるまでの間だけ持つ。
let addRow: number | undefined;

// 読み直しで、その行が別の区画へ移ったときの、フォーカスの移し先の候補。ダイアログが開いている間は、フォーカスがダイアログにあるので、移さず、ここに置く。
let pendingMove: readonly FocusTarget[] | undefined;

/**
 * 「作業項目を足す」のダイアログを開くことを覚える。前の移し先は、捨てる。
 *
 * @param number 案の番号。
 */
export function beginAddFromRow(number: number): void {
  addRow = number;
  pendingMove = undefined;
}

/** ダイアログを開いた行の案の番号。ダイアログが閉じ終えるまで、なければ undefined。 */
export function currentAddRow(): number | undefined {
  return addRow;
}

/**
 * ダイアログが開いている間に、行が移ったときの、フォーカスの移し先の候補を置く。
 *
 * 時間では捨てない。ダイアログは、長く開いたままのことがある。
 * 次の `beginAddFromRow` か、`takePendingMove` が、捨てる。
 *
 * @param candidates 先に試す順の候補。
 */
export function setPendingMove(candidates: readonly FocusTarget[]): void {
  pendingMove = candidates;
}

/**
 * ダイアログが閉じ終えたときに、置いた移し先を取り出す。取り出したら、行の覚えも、移し先も忘れる。
 *
 * @returns 候補。行が移っていなければ undefined。
 */
export function takePendingMove(): readonly FocusTarget[] | undefined {
  const taken = pendingMove;
  pendingMove = undefined;
  addRow = undefined;
  return taken;
}
