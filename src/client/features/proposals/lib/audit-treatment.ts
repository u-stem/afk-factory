import type { AuditProposalTreatment } from "@/shared/api-types";

/** 扱いを保存した結果への対応。`reload` は loader を読み直す、`revert` は見た目を戻して知らせる、`ignore` は何もしない。 */
export type SaveSettlement = "reload" | "revert" | "ignore";

/**
 * 案の扱いの保存の結果を、どう扱うか決める。
 *
 * 続けて選んで保存が重なったときは、最後に選んだ分の結果だけで、見た目を戻すかを決める。
 * 前に選んだ分の失敗で見た目を戻すと、後で選んだ見た目を狂わせるため。
 * 前に選んだ分でも、保存できたら読み直す。後の分が失敗したときに、画面がサーバーの値と食い違ったまま残らないため。
 *
 * @param saved 保存に成功したか。
 * @param isLatest この保存が、最後に選んだ分か。
 * @returns 成功なら `reload`。最後の分が失敗なら `revert`。前に選んだ分の失敗は `ignore`。
 */
export function settleSave(saved: boolean, isLatest: boolean): SaveSettlement {
  if (saved) return "reload";
  return isLatest ? "revert" : "ignore";
}

/**
 * 「元に戻す」で戻す扱いを決める。
 *
 * 見送ったままのときだけ戻す。見送った後に、あなた(か別の入口)が選び直した扱いを、古い扱いで上書きしないため。
 *
 * @param current いま保存してある扱い。
 * @param before 見送る前の扱い。
 * @returns 戻す扱い。見送りでなくなっていれば undefined(何もしない)。
 */
export function undoDismissTarget(
  current: AuditProposalTreatment | undefined,
  before: AuditProposalTreatment,
): AuditProposalTreatment | undefined {
  return current === "dismissed" ? before : undefined;
}

/**
 * 読み直した値で、見た目を上書きしてよいかを決める。
 *
 * 保存の途中の分が残る間は上書きしない。前の保存の読み直しが、後で選んだ見た目を、一度前の値へ戻すため。
 *
 * @param pending 保存の途中の数。
 */
export function mayOverwriteWithLoaded(pending: number): boolean {
  return pending === 0;
}
