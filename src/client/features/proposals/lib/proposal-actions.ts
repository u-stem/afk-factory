import type { ProposalSectionId } from "@/client/features/proposals/lib/proposal-sections";
import { workItemRef } from "@/shared/work-item-ref";

/**
 * 提案と不具合の詳細で選べる操作。
 *
 * - `make`: タスクを作る
 * - `dismiss`: 見送る
 * - `reopen`: 見送ったものを、一覧に戻す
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
 * 案か不具合で選べる操作を決める。先頭が、主な操作である。
 *
 * タスクにしたものでは、そのタスクが進んでいるか、直し終えているので、もう1つ作る操作は出さない。
 *
 * @param section 一覧で置く区切り。
 */
export function actionsOf(
  section: ProposalSectionId,
): readonly ProposalAction[] {
  if (section === "linked") return ["dismiss"];
  return ["make", section === "dismissed" ? "reopen" : "dismiss"];
}

/** 決めたものの呼び名。 */
export type DecidedNoun = "提案" | "不具合";

/**
 * 案か不具合の、画面での呼び方。題の上と、トーストが使う。
 *
 * @param noun どちらか。
 * @param number 案か不具合の番号。
 */
export function decidedName(noun: DecidedNoun, number: number): string {
  return `${noun} #${number}`;
}

/**
 * 見送ったときに、トーストで知らせる文。
 *
 * @param name 決めたものの呼び方(`decidedName`)。
 */
export function dismissedText(name: string): string {
  return `${name} を見送りました`;
}

/**
 * 見送ったものを一覧に戻したときに、トーストで知らせる文。
 *
 * @param name 決めたものの呼び方(`decidedName`)。
 */
export function reopenedText(name: string): string {
  return `${name} を一覧に戻しました`;
}

/**
 * タスクを作ったときに、トーストで知らせる文。
 *
 * @param name 決めたものの呼び方(`decidedName`)。
 * @param itemNumber 作ったタスクの番号。
 */
export function madeText(name: string, itemNumber: number): string {
  return `${name} を ${workItemRef(itemNumber)} にしました`;
}

/**
 * 扱いを変えられなかったときに、エラーのトーストで知らせる文。
 *
 * @param noun どちらか。
 */
export function decisionFailureText(noun: DecidedNoun): string {
  return `${noun}を変えられませんでした。もう一度お試しください。`;
}

/** タスクの下書きを作れなかったときに、エラーのトーストで知らせる文。 */
export const DRAFT_FAILURE_TEXT =
  "タスクの下書きを作れませんでした。もう一度お試しください。";
