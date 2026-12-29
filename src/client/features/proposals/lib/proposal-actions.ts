import type { ProposalSectionId } from "@/client/features/proposals/lib/proposal-sections";
import { workItemRef } from "@/shared/work-item-ref";

/**
 * 改善案の詳細で選べる操作。
 *
 * - `make`: 案からタスクを作る
 * - `dismiss`: 案を見送る
 * - `reopen`: 見送った案を、一覧に戻す
 */
export type ProposalAction = "make" | "dismiss" | "reopen";

/** 操作の名前。ボタンと、コマンドパレットが使う。 */
export const PROPOSAL_ACTION_LABELS = {
  make: "タスクにする",
  dismiss: "見送る",
  reopen: "一覧に戻す",
} as const satisfies Record<ProposalAction, string>;

/** コマンドパレットで、操作を探す語。 */
export const PROPOSAL_ACTION_KEYWORDS: Readonly<
  Record<ProposalAction, readonly string[]>
> = {
  make: ["タスク", "対応", "task", "accept"],
  dismiss: ["見送り", "dismiss"],
  reopen: ["戻す", "reopen"],
};

/**
 * 案で選べる操作を決める。先頭が、主な操作である。
 *
 * タスクにした案では、そのタスクが進んでいるか、直し終えているので、もう1つ作る操作は出さない。
 *
 * @param section 案を置く区切り。
 */
export function actionsOf(
  section: ProposalSectionId,
): readonly ProposalAction[] {
  if (section === "linked") return ["dismiss"];
  return ["make", section === "dismissed" ? "reopen" : "dismiss"];
}

/**
 * 案を見送ったときに、トーストで知らせる文。
 *
 * @param number 案の番号。
 */
export function dismissedText(number: number): string {
  return `改善案 #${number} を見送りました`;
}

/**
 * 見送った案を一覧に戻したときに、トーストで知らせる文。
 *
 * @param number 案の番号。
 */
export function reopenedText(number: number): string {
  return `改善案 #${number} を一覧に戻しました`;
}

/**
 * 案からタスクを作ったときに、トーストで知らせる文。
 *
 * @param number 案の番号。
 * @param itemNumber 作ったタスクの番号。
 */
export function madeText(number: number, itemNumber: number): string {
  return `改善案 #${number} を ${workItemRef(itemNumber)} にしました`;
}

/** 案の扱いを変えられなかったときに、エラーのトーストで知らせる文。 */
export const DECISION_FAILURE_TEXT =
  "改善案を変えられませんでした。もう一度お試しください。";

/** タスクの下書きを作れなかったときに、エラーのトーストで知らせる文。 */
export const DRAFT_FAILURE_TEXT =
  "タスクの下書きを作れませんでした。もう一度お試しください。";
