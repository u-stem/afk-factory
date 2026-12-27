import type { FindingFixWait } from "@/server/domain/finding-fix-status";
import type { PostMergeProblem } from "@/server/domain/post-merge";
import type { FactoryWait } from "@/server/domain/pull-request-wait";
import {
  isDecisionPauseReason,
  type PauseReason,
  type StopResumeState,
} from "@/server/domain/run";
import type { WorkItemStatus } from "@/server/domain/work-item";

/**
 * 人の番の種類。「おかえり」の要約の「あなたの番」が、この順に並べる。
 *
 * - `pull_request`: PR の確認待ち。危険度の高い順に並べるので、並びの中でさらに分ける
 * - `report`: 調査かレビューの結果の確認待ち
 * - `question`: エージェントの質問への答え待ち
 * - `approval`: 要件、設計、CI のファイルの変更の承認待ち
 * - `failure`: 失敗か、ファクトリーが再開しなかった停止
 * - `post_merge`: マージの後の CI の失敗か、終わらないこと
 */
export const HUMAN_TURN_KINDS = [
  "pull_request",
  "report",
  "question",
  "approval",
  "failure",
  "post_merge",
] as const;

export type HumanTurnKind = (typeof HUMAN_TURN_KINDS)[number];

/** 人の番かを決める材料。一覧の項目(`ListedWorkItem`)が、すべて持っている。 */
export type HumanTurnSource = {
  readonly status: WorkItemStatus;
  /** マージの後の CI を待つ項目の、人に知らせる問題。 */
  readonly postMergeProblem: PostMergeProblem | null;
  /** 確認待ちのレビューの項目が、指摘の修正かその後の再レビューを待っているときの、待っているもの。 */
  readonly findingFixWait: FindingFixWait | null;
  /** PR の確認待ちの項目が、ファクトリーが進めるのを待っているときの、待っているもの。人の出番なら null(`factoryWaitOf`)。 */
  readonly factoryWait: FactoryWait | null;
  /** 入力待ちの項目の、開いた止まりの状態。 */
  readonly inputState: "unanswered" | "queued" | null;
  /** 一時停止の項目の最後の実行を、ファクトリーが自分で再開するか。 */
  readonly stopResume: StopResumeState;
  /** 最後の実行の、一時停止に関わる値。実行がなければ null。 */
  readonly run: {
    readonly pauseReason: PauseReason | null;
    readonly resumeRequestedAt: Date | null;
  } | null;
};

// 一時停止の項目の番。
function pausedTurn(item: HumanTurnSource): HumanTurnKind | null {
  const run = item.run;
  // 実行がない一時停止は起きないはずだが、人が見るしかない。
  if (run === null || run.pauseReason === null) return "failure";
  // 「再開」を求めた後は、ファクトリーが始めるのを待つだけである。
  if (run.resumeRequestedAt !== null) return null;
  const reason = run.pauseReason;
  if (isDecisionPauseReason(reason)) return "approval";
  switch (reason) {
    // 人が自分で止めた。
    case "user":
    // 解除の時刻に、ファクトリーが再開する。
    case "usage_limit":
    // やり直しの実行は、ファクトリーが始める。
    case "requirements_redo":
    case "design_redo":
      return null;
    case "factory_stopped":
      return item.stopResume === "will_resume" ? null : "failure";
  }
}

/**
 * 項目が、今、人の番かを決める。人の番なら、その種類を返す。
 *
 * 作業項目の一覧の「要対応」も、この答えで決まる。
 * 人が動くと進む状態の項目から、人が動いても進まないものと、人が動き終えたものを除く。除くのは、ファクトリーが進めるのを待つ PR の確認待ち、指摘の修正を待つレビューの確認待ち、答えた後の入力待ち、「再開」を求めた一時停止、ファクトリーが自分で再開する一時停止、人が止めた一時停止、
 * やり直しを待つ一時停止である。
 * 一覧の項目は、すべて決める材料を持つので、読み足さない。
 * 指摘がなく、投稿が片づくのを待つレビューの項目は、ここでは番になる。人の出番(`attention`)と同じく番から外すのは、一覧を作る側である(`createListWorkItems`)。
 *
 * @param item 項目の状態と、材料。
 * @returns 人の番の種類。人の番でなければ null。
 */
export function humanTurnOf(item: HumanTurnSource): HumanTurnKind | null {
  switch (item.status) {
    case "in_review":
      return item.factoryWait === null ? "pull_request" : null;
    case "reported":
      return item.findingFixWait === null ? "report" : null;
    case "awaiting_input":
      return item.inputState === "queued" ? null : "question";
    case "failed":
      return "failure";
    case "merge_checking":
      return item.postMergeProblem === null ? null : "post_merge";
    case "paused":
      return pausedTurn(item);
    // サブ項目の完了待ちの親は、人の出番に数えない。失敗のサブ項目は、サブ項目の側が出番になる。
    // 中止のサブ項目と、ごみ箱のサブ項目は、サブ項目の側でも出番にならない。知らせるのは、一覧の要対応だけである。
    case "awaiting_children":
    case "todo":
    case "running":
    case "on_hold":
    case "done":
    case "canceled":
      return null;
  }
}
