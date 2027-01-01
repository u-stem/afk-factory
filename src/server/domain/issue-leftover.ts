import {
  issueCloseStateOf,
  type IssueClosureRecord,
} from "@/server/domain/issue-closure";

/**
 * マージしてから、元の Issue の状態を確かめ始めるまでの長さ(ミリ秒)。マージを取り込んだ時刻から数える。
 *
 * PR の本文の閉じる行で、GitHub が Issue を閉じ終える前に読んで、開いたままと取り違えないための長さである。
 * 設定にはしない。
 */
export const LEFTOVER_CHECK_DELAY_MS = 10 * 60 * 1000;

/**
 * 元の Issue の状態を、確かめてよいか。
 *
 * @param mergedAt マージを取り込んだ時刻。
 * @param now 今の時刻。
 */
export function isLeftoverCheckDue(mergedAt: Date, now: Date): boolean {
  return now.getTime() - mergedAt.getTime() >= LEFTOVER_CHECK_DELAY_MS;
}

/** 見張りが、元の Issue について読んだことの記録。 */
export type IssueLeftoverRecord = {
  /** 開いていると最後に読めた時刻。読めたことがなければ null。 */
  readonly openSeenAt: Date | null;
  /** 最後の読み出しが失敗した時刻。最後に読めていれば null。 */
  readonly unreadableAt: Date | null;
  /** 閉じていると読めた時刻。読めていなければ null。以後は、開き直されても、読まず、知らせない。 */
  readonly closedSeenAt: Date | null;
  /** 人か、任せたエージェントが、開いたまま残すと決めた時刻。決めていなければ null。以後は、読まず、知らせない。 */
  readonly keptAt: Date | null;
};

// もう読まず、知らせない記録か。閉じていると読めたか、残すと決めた。
function isSettled(record: IssueLeftoverRecord): boolean {
  return record.closedSeenAt !== null || record.keptAt !== null;
}

/** 残っている元の Issue について、人か、任せたエージェントが選ぶこと。`close` はファクトリーが閉じる。`keep` は開いたまま残し、もう知らせない。 */
export const LEFTOVER_ISSUE_ACTIONS = ["close", "keep"] as const;

/** `LEFTOVER_ISSUE_ACTIONS` の1つ。 */
export type LeftoverIssueAction = (typeof LEFTOVER_ISSUE_ACTIONS)[number];

/**
 * 1回の読み出しで分かった、元の Issue の様子。
 * 問い合わせに失敗したときと、答えにその Issue がないときは `unreadable`。
 */
export type LeftoverObservation = "open" | "closed" | "unreadable";

/**
 * マージの後に残っている、元の Issue の状態。
 *
 * - `open`: 最後の読み出しで開いていた
 * - `unreadable`: 前は開いていたが、今は状態を確かめられない。閉じる予定をあきらめた後も、読めなければこれである
 * - `closing`: 閉じる予定が済んでいない
 * - `close_failed`: 期限を過ぎて閉じられず、最後の読み出しでも開いていた
 */
export type IssueLeftoverState = (typeof ISSUE_LEFTOVER_STATES)[number];

/** `IssueLeftoverState` の一覧。MCP の入口の結果の形も、この配列から作る。 */
export const ISSUE_LEFTOVER_STATES = [
  "open",
  "unreadable",
  "closing",
  "close_failed",
] as const;

/**
 * マージの後に残っている、元の Issue の状態を決める。
 *
 * @param record 見張りの記録。まだ一度も読んでいなければ undefined。
 * @param closure 元の Issue を閉じる予定の記録。予定がなければ undefined。
 * @returns 状態。知らせるものがなければ(開いていると読めたことがない、閉じた、残すと決めた)null。
 */
export function issueLeftoverStateOf(
  record: IssueLeftoverRecord | undefined,
  closure: IssueClosureRecord | undefined,
): IssueLeftoverState | null {
  if (record === undefined || record.openSeenAt === null || isSettled(record)) {
    return null;
  }
  switch (issueCloseStateOf(closure)) {
    case "closed":
      return null;
    case "pending":
      return "closing";
    case "failed":
      // 今は読めないなら、まだ開いていると読める文を出さない。
      return record.unreadableAt === null ? "close_failed" : "unreadable";
    case "keep_open":
      return record.unreadableAt === null ? "open" : "unreadable";
  }
}

/**
 * 元の Issue の状態を、GitHub から読む必要があるか。
 *
 * 閉じたと読んだ Issue と、残すと決めた Issue と、閉じる予定が進行中か済んだ Issue は、読まない。
 * あきらめた予定の Issue は読む。人が GitHub で閉じたら、知らせを消すため。
 *
 * @param record 見張りの記録。まだ一度も読んでいなければ undefined。
 * @param closure 元の Issue を閉じる予定の記録。予定がなければ undefined。
 */
export function needsLeftoverRead(
  record: IssueLeftoverRecord | undefined,
  closure: IssueClosureRecord | undefined,
): boolean {
  if (record !== undefined && isSettled(record)) return false;
  const closing = issueCloseStateOf(closure);
  return closing === "keep_open" || closing === "failed";
}
