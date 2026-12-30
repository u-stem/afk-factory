import type { WorkItemSummary } from "@/shared/api-types";
import type { FactoryWait, FindingFixWait } from "@/shared/finding-fix-text";
import {
  isRevisionRun,
  phaseText,
  REVISION_MARK,
  revisionStateOf,
} from "@/shared/run-labels";
import { KIND_LABELS, STATUS_LABELS } from "@/shared/work-item-labels";

/**
 * 状態の種類。画面はアイコンを、`afktory list` は印を、これで選ぶ。
 *
 * - `running`: ファクトリーが動かしている
 * - `waiting`: 待てば、ひとりでに動く
 * - `question`: 質問への答えを待っている
 * - `report`: レビューか監査の結果が出ている
 * - `conflict`: PR が衝突している
 * - `failed`: 実行か CI が失敗した
 * - `paused`: 人が動かすまで、一時停止のままである
 * - `held`: 保留にしてある
 */
export type WorkStateMark =
  | "running"
  | "waiting"
  | "question"
  | "report"
  | "conflict"
  | "failed"
  | "paused"
  | "held";

/** 一覧の行に出す、短い状態。 */
export type WorkState = {
  readonly mark: WorkStateMark;
  readonly label: string;
};

/** 状態を決める材料。一覧の1件の一部である。`turn` を持たない古いサーバーの応答では、人の番かが分からない。 */
export type WorkStateItem = Pick<
  WorkItemSummary,
  | "status"
  | "kind"
  | "source"
  | "changeRequestQueued"
  | "pullRequestConflicting"
> &
  Partial<
    Pick<
      WorkItemSummary,
      | "turn"
      | "inputState"
      | "pullRequestCiFailed"
      | "factoryWait"
      | "findingFixWait"
    >
  > & {
    readonly run: Pick<
      NonNullable<WorkItemSummary["run"]>,
      | "phase"
      | "fixCount"
      | "result"
      | "originRunId"
      | "pauseReason"
      | "resumeRequested"
    > | null;
  };

const REVIEW = KIND_LABELS.review;
const AUDIT = "監査";

const REVIEW_RUNNING: WorkState = { mark: "running", label: REVIEW };
const REVIEW_WAITING: WorkState = { mark: "waiting", label: REVIEW };
const FIX_WAITING: WorkState = { mark: "waiting", label: REVISION_MARK };
const REREVIEW_WAITING: WorkState = { mark: "waiting", label: "再レビュー" };

// 確認待ちのタスクが待っているものの状態。何が止めているかは、題の下の文が言う。
const WAIT_STATES = {
  reviewing: REVIEW_RUNNING,
  review_queued: REVIEW_WAITING,
  review_blocked: REVIEW_WAITING,
  review_paused: REVIEW_WAITING,
  review_awaiting_input: REVIEW_WAITING,
  handoff_pending: FIX_WAITING,
  handoff_undecided: FIX_WAITING,
  fix_queued: FIX_WAITING,
  fix_update_hold: FIX_WAITING,
  fix_update_pending: FIX_WAITING,
  fix_usage_threshold: FIX_WAITING,
  fix_usage_limit: FIX_WAITING,
  change_request_queued: FIX_WAITING,
  fix_running: { mark: "running", label: REVISION_MARK },
  rereview_pending: REREVIEW_WAITING,
  rereview_undecided: REREVIEW_WAITING,
  review_post_pending: { mark: "waiting", label: "レビューの投稿" },
  ci_repairing: { mark: "running", label: "CI の修正" },
} as const satisfies Record<FactoryWait["reason"] | FindingFixWait, WorkState>;

// 待っているものがあれば、その状態。待つのは、PR の確認待ちのタスクと、結果の出たレビューだけである。
// 結果が出ていて、指摘の修正も人も待っていないレビューは、指摘がなく、投稿が片づくのを待っている。
function waitState({
  status,
  turn,
  factoryWait,
  findingFixWait,
}: WorkStateItem): WorkState | undefined {
  const reason = factoryWait?.reason ?? findingFixWait;
  if (reason != null) return WAIT_STATES[reason];
  return status === "reported" && turn === null
    ? WAIT_STATES.review_post_pending
    : undefined;
}

// 動いている実行の状態。修正の実行と監査は、段階より、何をしているかを言う。
function runningState(
  item: WorkStateItem,
  fixLimit: number | undefined,
): WorkState {
  const { run, kind } = item;
  const label = () => {
    if (item.source === "audit") return AUDIT;
    if (run === null) return STATUS_LABELS.running;
    return isRevisionRun(run)
      ? REVISION_MARK
      : phaseText(run.phase, run.fixCount, fixLimit, kind);
  };
  return { mark: "running", label: label() };
}

/**
 * 人が確かめる PR の、いつもと違う状態。一覧の行の状態と、次にすることが、同じ答えを使う。
 *
 * 優先の順は、並んでいる依頼、衝突、CI の失敗、修正の失敗である。
 * 並んでいる依頼は、これから PR の先頭を動かすので、衝突と CI は、その後に決まり直す。
 *
 * @param item PR の確認待ちのタスク。
 * @returns 状態。ふつうに確かめられる PR なら undefined。
 */
export function pullRequestStateOf(
  item: Pick<
    WorkStateItem,
    | "status"
    | "changeRequestQueued"
    | "pullRequestConflicting"
    | "pullRequestCiFailed"
  > & {
    readonly run: Pick<
      NonNullable<WorkStateItem["run"]>,
      "originRunId" | "result"
    > | null;
  },
): WorkState | undefined {
  if (item.changeRequestQueued) return FIX_WAITING;
  if (item.pullRequestConflicting) return { mark: "conflict", label: "衝突" };
  if (item.pullRequestCiFailed === true) {
    return { mark: "failed", label: "CI の失敗" };
  }
  return revisionStateOf(item, item.run) === "failed"
    ? { mark: "failed", label: "修正の失敗" }
    : undefined;
}

// 入力待ちの状態。答えた後は、続きが始まるのを待っている。
function questionState({ turn, inputState }: WorkStateItem): WorkState {
  return turn === null || inputState === "queued"
    ? { mark: "waiting", label: "続き" }
    : { mark: "question", label: STATUS_LABELS.awaiting_input };
}

// 一時停止の状態。承認を待つ止まりは、次にすることが言うので、何も出さない。
function pausedState({ run, turn }: WorkStateItem): WorkState | undefined {
  if (turn === "approval") return undefined;
  const resumesByItself =
    turn === null
      ? run?.pauseReason !== "user"
      : run?.pauseReason === "usage_limit";
  return resumesByItself || run?.resumeRequested === true
    ? { mark: "waiting", label: "再開" }
    : { mark: "paused", label: STATUS_LABELS.paused };
}

// レビューか監査が、元のタスクの行に出ているときの状態。何の状態かが分かるよう、名前を添える。
// ほかの状態は、名前がなくても分かるか、名前を含んでいる。
function attachedState({ kind, status }: WorkStateItem): WorkState | undefined {
  const name = kind === "review" ? REVIEW : AUDIT;
  if (status === "todo") return { mark: "waiting", label: name };
  if (status === "failed") return { mark: "failed", label: `${name}の失敗` };
  return status === "reported"
    ? { mark: "report", label: `${name}の結果` }
    : undefined;
}

/**
 * 一覧の行に出す、短い状態を決める。
 *
 * 出すのは、動いているときと、いつもと違うときだけである。読めば済む PR、承認、着手待ちには出さない。区切りの見出しと、次にすることが言うため。
 *
 * @param item 行の状態を決めるタスク。
 * @param options `fixLimit` は、直しの上限(`直し 1/2` の分母)。分からなければ省く。
 *   `attached` は、レビューか監査が、元のタスクの行に出ているか。
 * @returns 状態。言うことがなければ undefined。
 */
export function workStateOf(
  item: WorkStateItem,
  options: {
    readonly fixLimit?: number | undefined;
    readonly attached?: boolean;
  } = {},
): WorkState | undefined {
  return (
    waitState(item) ??
    (options.attached === true ? attachedState(item) : undefined) ??
    ownState(item, options.fixLimit)
  );
}

function ownState(
  item: WorkStateItem,
  fixLimit: number | undefined,
): WorkState | undefined {
  switch (item.status) {
    case "running":
      return runningState(item, fixLimit);
    case "in_review":
      return pullRequestStateOf(item);
    case "awaiting_input":
      return questionState(item);
    case "failed":
      return { mark: "failed", label: STATUS_LABELS.failed };
    case "paused":
      return pausedState(item);
    case "merge_checking":
      return item.turn === "post_merge"
        ? undefined
        : { mark: "waiting", label: "マージ後の CI" };
    case "on_hold":
      return { mark: "held", label: STATUS_LABELS.on_hold };
    case "todo":
    case "reported":
    case "awaiting_children":
    case "done":
    case "canceled":
      return undefined;
  }
}
