import { isOneOf } from "@/server/domain/is-one-of";
import type { LimitKind } from "@/server/domain/stage-cap";
import type { WorkItemKind, WorkItemStatus } from "@/server/domain/work-item";

export const FAILURE_KINDS = [
  "setup_failed",
  "checks_failed",
  "missing_trailer",
  "no_commits",
  "time_exceeded",
  "budget_exceeded",
  "extension_mismatch",
  "codex_unsupported",
  "agent_error",
  "leak_found",
  "leak_scan_failed",
  "publish_failed",
  "worktree_missing",
  "config_exists",
  "branch_diverged",
  "head_changed",
  "no_result",
  "no_requirements",
  "no_design",
  "conflict_unsupported",
  "conflict_unresolved",
  "review_state_unsafe",
  "sandbox_failed",
  "services_failed",
] as const;

export const RUN_PHASES = [
  "preparing",
  "defining_requirements",
  "designing",
  "implementing",
  "verifying",
  "fixing",
  "publishing",
  "reporting",
] as const;

export const RUN_RESULTS = [
  "running",
  "paused",
  "succeeded",
  "failed",
  "canceled",
] as const;

export const PAUSE_REASONS = [
  "user",
  "factory_stopped",
  "usage_limit",
  "ci_files_changed",
  "requirements_review",
  "requirements_redo",
  "design_review",
  "design_redo",
  "mockup_redo",
] as const;

/**
 * 人か、任せたエージェントの判断を待つ一時停止の理由。「再開」を押しても進めず、承認するまで、また止まる。
 * ファクトリーが自分で再開しない(`resumesByItself`)。画面は、この理由の一時停止に「再開」を出さない。
 */
export const DECISION_PAUSE_REASONS = [
  "ci_files_changed",
  "requirements_review",
  "design_review",
] as const satisfies readonly (typeof PAUSE_REASONS)[number][];

/**
 * ファクトリーが止まった後に、ファクトリーが同じ実行を自分で再開してよい回数の上限。
 *
 * 再開するたびにサーバーが止まる実行や、終わりを書けないことが続く実行が、止まっては再開する繰り返しに入らないための歯止めである。
 * 上限に達した実行は、人が「再開」を押すまで、一時停止のまま残る。
 * 数えるのは、状態の履歴の理由 `factory_stopped_resume` の行である。数は、実行ごとに、実行が終わるまで持つ。
 * 人の「再開」は数えず、数を戻しもしない。
 */
export const MAX_AUTO_RESUMES_AFTER_STOP = 2;

/**
 * ファクトリーが止まって一時停止にした実行を、ファクトリーが自分で再開してよい、一時停止からの長さの上限(ミリ秒)。
 *
 * 一晩のサーバーの停止は、人が戻る前に、ひとりでに続きを進められるようにする。
 * それより古い一時停止は、人が放っておくと決めたものかもしれないので、再開するかは人が決める。
 * 長さは、一時停止にした時刻(`pausedAt`)から数える。時刻が分からない一時停止は、再開しない。
 */
export const MAX_AUTO_RESUME_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * ファクトリーが止まった一時停止を、ファクトリーが自分で再開するか。
 *
 * - `none`: 当てはまらない。別の理由の一時停止、自動進行が切れている、利用者が「再開」を押した後
 * - `will_resume`: 自動進行が入っていて、回数と長さの上限の内にあるので、ファクトリーが自分で再開する
 * - `gave_up`: 自動進行が入っているが、回数か長さの上限を超えたので、ファクトリーは再開しない。利用者の「再開」を待つ
 */
export const STOP_RESUME_STATES = ["none", "will_resume", "gave_up"] as const;

/** ファクトリーが止まった一時停止を、ファクトリーが自分で再開するか。 */
export type StopResumeState = (typeof STOP_RESUME_STATES)[number];

/**
 * PR をマージせずに閉じた理由の値。人が画面で選ぶ。PR を閉じて中止かやり直しにするときは、閉じると決めた人か、任せたエージェントが渡す。
 *
 * `intent` は意図違い、`approach` は方針違い、`defect` は不具合、`too_big` は大きすぎる、`other` はその他。
 * 値と並びの SSOT は、この定数である。画面の選択肢と `afktory metrics` の表は、この順に並べる。
 * `shared` の `CLOSE_REASONS`(`src/shared/close-reason-text.ts`)は、この定数を写したものなので、同じ値を同じ順で持つ。
 */
export const CLOSE_REASONS = [
  "intent",
  "approach",
  "defect",
  "too_big",
  "other",
] as const;

/**
 * 実行が何もコミットしなかったときの、失敗の詳細(`no_commits`)。
 *
 * 画面は、同じ文を `src/shared/run-failure-text.ts` の `NO_COMMITS_DETAIL` に持ち、知らせの帯と同じことを言うだけの詳細を、出さずに省く。
 * サーバーは `shared` を import できないので、2つの定数は別に持ち、`run-failure-text.small.test.ts` が同じ文であることを確かめる。
 */
export const NO_COMMITS_DETAIL = "the agent made no commits";

/**
 * 直しを始めずに失敗にしたときの、失敗の詳細の最初の文の頭。この文の後に、見つけた問題が続く。
 * 残りの金額と、直しを始める下限が、続く(`run-work-item-verify.ts`)。
 *
 * 画面は、同じ頭を `src/shared/run-failure-text.ts` に持ち、問題だけを箱に出すため、この文を省く(`failureOutput`)。
 * サーバーは `shared` を import できないので、定数は別に持ち、`run-failure-text.small.test.ts` が同じ頭であることを確かめる。
 */
export const FIX_NOT_STARTED_DETAIL_PREFIX =
  "the fix was not started because only $";

/**
 * 実行の金額の上限を使い切ったときの、失敗の詳細の最初の文の頭。直しの前に使い切ったときは、この文の後に、見つけた問題が続く。
 * 画面が省く理由と、2つの定数が同じ頭であることを確かめる仕組みは、`FIX_NOT_STARTED_DETAIL_PREFIX` と同じである。
 */
export const BUDGET_USED_UP_DETAIL_PREFIX = "used up the budget of $";

/** 実行が失敗した理由の種類。 */
export type FailureKind = (typeof FAILURE_KINDS)[number];

/** 実行の全体に掛かる上限に達した、失敗の種類の一覧。 */
export const RUN_LIMITS = [
  "budget_exceeded",
  "time_exceeded",
] as const satisfies readonly FailureKind[];

/**
 * 実行の全体に掛かる上限のうち、達したもの。
 *
 * - `budget_exceeded`: 金額の上限
 * - `time_exceeded`: 時間の上限
 */
export type RunLimit = (typeof RUN_LIMITS)[number];

/** 達した上限の名前。上限に達したことを人に伝える、ファクトリーの決まった文に入れる。 */
export const RUN_LIMIT_LABELS: Readonly<Record<RunLimit, string>> = {
  budget_exceeded: "金額",
  time_exceeded: "時間",
};

/** 実行が今どの段階にいるか。 */
export type RunPhase = (typeof RUN_PHASES)[number];

/**
 * 実行の結果。動いている間は `running`。
 *
 * `paused` は止めてあり、同じ実行を続きから再開できる。`canceled` は利用者が中止した。
 */
export type RunResult = (typeof RUN_RESULTS)[number];

// 作業を進めている段階。エージェントが書き、ファクトリーが検証し、直させる。
const WORKING_PHASES: readonly RunPhase[] = [
  "implementing",
  "verifying",
  "fixing",
];

/**
 * 失敗の種類と、そのとき実行がいた段階から、入力待ちにして止めるかを決める。
 *
 * 入力待ちにするのは、作業を残して人が補足を渡せば進められる止まり方だけである。
 * - `checks_failed`、`missing_trailer`、`no_commits`: 作業の段階(実装、検証、直し)で、直しを使い切ったか、直せなかった
 * - `time_exceeded`、`budget_exceeded`: 作業の段階(実装、検証、直し)で、上限に達した。時間だけは、入力待ちの続きの準備で達したときも含む
 * - `sandbox_failed`: 作業の段階(実装、検証、直し)か、PR の段階か、入力待ちの続きの準備で、VM を使えなくなった。作業のせいではないので、そのまま続ければ進みうる
 * - `setup_failed`: 前の作業を続ける実行の準備が、通らなかった(着手のときに決めたコミットから、拡張を読めないときなど)。`setup` のコマンドが通らないときは、止めずに進む(`reopenPlace`)
 *
 * 初めての準備の段階の失敗(`setup` のコマンドの時間切れなど)と、要件と設計の段階の失敗(時間切れ、金額の上限、要件や設計が書かれなかったなど)と、PR の段階の `checks_failed`(検証の後にブランチが動いた)は、止めずに失敗にする。
 * PR の文を書かせている間(`publishing`)に上限に達したときは、入力待ちにも失敗にもせず、代わりの文で PR を作る(`writePrText`)。修正の実行は、もともと入力待ちにしないが、コミットがあれば、同じく失敗にせず push する(`recordEntryReplies`)。
 * 要件と設計の段階は、作業を何も書かず、人が補足を渡しても、同じ文書をやり直すだけなので、作業の段階に数えない。
 * 拡張の食い違い、秘密の値の検出、push の失敗、作業のフォルダがない、エージェントの失敗は、種類が失敗である。
 *
 * @param kind 失敗の種類。
 * @param phase 失敗したときの実行の段階。流れを始めた時の行ではなく、止まったときの行から読む。
 * @param continuesWork 入力待ちの続きの実行か。準備の段階でも、前の実行の作業を持っている。
 * @returns 入力待ちにして止めるなら true。失敗にするなら false。
 */
export function isParkableStop(
  kind: FailureKind,
  phase: RunPhase,
  continuesWork: boolean,
): boolean {
  // 続きの実行は、準備の段階でも、前の実行の作業を持っている。
  const hasWork =
    WORKING_PHASES.includes(phase) || (phase === "preparing" && continuesWork);
  switch (kind) {
    case "checks_failed":
    case "missing_trailer":
    case "no_commits":
    case "budget_exceeded":
      return WORKING_PHASES.includes(phase);
    case "setup_failed":
    case "time_exceeded":
      return hasWork;
    case "sandbox_failed":
      // PR の段階では、検証を通った作業ができている。VM のために捨てない。
      return phase === "publishing" || hasWork;
    default:
      return false;
  }
}

/**
 * タスクが、進行中、一時停止、入力待ちから中止されたかを答える。
 *
 * 進行中か一時停止からの中止は、最新の実行が中止で終わっている。失敗からの中止は実行が失敗のまま、PR を閉じての中止は成功のまま残る。
 * レビューの準備が、PR が閉じられているのを見つけた中止も、実行は中止で終わるが、続きがないので、この中止ではない(`canceledForClosedPullRequest`)。
 * 入力待ちからの中止は、最新の実行が失敗のまま残る。止まりの行が、開いたまま(続きの実行も、閉じた時刻もない)残るので、それで見分ける。
 * この中止は「元に戻す」で一時停止か入力待ちに戻り、着手したときのリポジトリで続きを進めうる(`uncancel-work-item.ts`)。
 *
 * @param status タスクの状態。
 * @param latestRunResult タスクの最新の実行の結果。実行がなければ undefined。
 * @param hasOpenInputRequest タスクに、開いた入力待ちの止まりがあるか。
 * @param canceledForClosedPullRequest 最後の中止が、PR が閉じられたためか(履歴の理由 `pr_closed`)。そうなら、続きから進める中止ではない。
 */
export function isCanceledMidRun(
  status: WorkItemStatus,
  latestRunResult: RunResult | undefined,
  hasOpenInputRequest: boolean,
  canceledForClosedPullRequest: boolean,
): boolean {
  return (
    status === "canceled" &&
    !canceledForClosedPullRequest &&
    (latestRunResult === "canceled" || hasOpenInputRequest)
  );
}

/**
 * 実行を一時停止した理由。
 *
 * `user` は利用者の「一時停止」、`factory_stopped` はファクトリーが止まったか、流れが終わりを書けなかったこと、`usage_limit` は claude か codex の利用の上限。
 * `ci_files_changed` は、push する差分が CI のファイルに触れ、設定が止める側(`workflowChanges` が `hold`)であること。
 * `requirements_review` と `design_review` は、要件か設計を書いた後に、人がそれを確かめる門で止めたこと(`gateAfter`)。
 * `requirements_redo` と `design_redo` は、人が要件か設計のやり直しを頼み、新しい実行が、まだ始まっていないこと。「再開」を押した時刻を持ち、枠が空いたら、ファクトリーが始める。
 * `mockup_redo` は、人が画面のモックアップの直しを頼み、設計の門で止めた同じ実行が、まだ直し始めていないこと。やり直しと同じく「再開」を押した時刻を持つ。
 * この3つは、人の判断を待つ一時停止ではない(`isDecisionPauseReason`)。人が待つのは、ファクトリーが始めるのである。
 */
export type PauseReason = (typeof PAUSE_REASONS)[number];

/** 人の判断を待つ一時停止の理由。 */
export type DecisionPauseReason = (typeof DECISION_PAUSE_REASONS)[number];

/**
 * 一時停止の理由が、人の判断を待つものかを答える。
 *
 * @param reason 実行の一時停止の理由。一時停止していなければ null。
 */
export function isDecisionPauseReason(
  reason: PauseReason | null,
): reason is DecisionPauseReason {
  return isOneOf(DECISION_PAUSE_REASONS, reason);
}

/** PR をマージせずに閉じた理由。 */
export type CloseReason = (typeof CLOSE_REASONS)[number];

/**
 * 失敗の種類が、金額か時間の上限なら、その種類を答える。
 *
 * @param kind 失敗の種類。
 * @returns 上限の種類。ほかの失敗なら undefined。
 */
export function limitKindOf(kind: FailureKind): LimitKind | undefined {
  if (kind === "budget_exceeded") return "budget";
  return kind === "time_exceeded" ? "time" : undefined;
}

/**
 * 値が `FailureKind` かを答える。DB の列は検査しない文字列なので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isFailureKind(value: string): value is FailureKind {
  return isOneOf(FAILURE_KINDS, value);
}

/**
 * 値が `RunPhase` かを答える。
 *
 * @param value DB から読んだ文字列。
 */
export function isRunPhase(value: string): value is RunPhase {
  return isOneOf(RUN_PHASES, value);
}

/**
 * 値が `RunResult` かを答える。
 *
 * @param value DB から読んだ文字列。
 */
export function isRunResult(value: string): value is RunResult {
  return isOneOf(RUN_RESULTS, value);
}

/**
 * 値が `PauseReason` かを答える。
 *
 * @param value DB から読んだ文字列。
 */
export function isPauseReason(value: string): value is PauseReason {
  return isOneOf(PAUSE_REASONS, value);
}

/**
 * 値が `CloseReason` かを答える。
 *
 * @param value DB から読んだ文字列。
 */
export function isCloseReason(value: string): value is CloseReason {
  return isOneOf(CLOSE_REASONS, value);
}

// ブランチ名の区切り。バグだけは、種別の名前と区切りが違う。
// 初期設定は改善と同じ区切りにする。新しい区切りを足すと、初期設定の PR の CI の節の、エージェントのブランチの判定が変わるため。
const BRANCH_PREFIXES = {
  feature: "feature",
  bug: "fix",
  chore: "chore",
  setup: "chore",
  // 調査は、何も push しないので、ブランチは作業のフォルダの名前に過ぎない。新しい区切りを足さず、改善と同じにする。
  investigation: "chore",
  // レビューも、何も push しない。ブランチは、PR の先頭のコミットを置く、手元だけの名前に過ぎない。調査と同じく、改善と同じにする。
  review: "chore",
} as const satisfies Record<WorkItemKind, string>;

// エージェントのブランチの名前の、通し番号より前の部分。区切りの後ろに `/afk-` を続ける。
function agentBranchPrefix(prefix: string): string {
  return `${prefix}/afk-`;
}

/**
 * エージェントのブランチの名前が始まる文字列の一覧(`feature/afk-` など)。
 *
 * `branchName` が作る名前は、どれも、このどれかで始まる。
 * CI の設定を読むときに、ブランチの保護の名前の形が、エージェントのブランチに当たりうるかを見るために使う。
 */
export const AGENT_BRANCH_PREFIXES: readonly string[] = [
  ...new Set(Object.values(BRANCH_PREFIXES).map(agentBranchPrefix)),
];

/**
 * 実行が使うブランチの名前を決める。
 *
 * @param kind タスクの種別。
 * @param number タスクの通し番号。
 * @param attempt 何回目の実行か。1 から数え、1回目には接尾辞を付けない。
 */
export function branchName(
  kind: WorkItemKind,
  number: number,
  attempt: number,
): string {
  const base = `${agentBranchPrefix(BRANCH_PREFIXES[kind])}${number}`;
  return attempt === 1 ? base : `${base}-${attempt}`;
}

/**
 * 実行が準備を終えたかを答える。
 *
 * 準備を終えた実行は、再開のときに worktree と着手のコミットを引き継ぐ。終えていない実行は、準備からやり直す。
 *
 * @param run 実行の着手のコミット(決まっていなければ null)と段階。
 */
export function finishedPreparing<
  T extends { readonly startSha: string | null; readonly phase: RunPhase },
>(run: T): run is T & { readonly startSha: string } {
  return run.startSha !== null && run.phase !== "preparing";
}

/**
 * 実行が修正の実行かを答える。
 *
 * 修正の実行は、確認待ちの PR を直す実行で、PR を作った実行(`originRunId`)を指す。PR を作る実行は、指さない。
 * 実行の行だけを持つ呼び出しが使う。実行の流れの中(`RunContext`)は、種類(`RunKind`)を読む。
 * 答えは、`deriveRunKind` が修正の実行と決めることと同じである。
 *
 * @param run 実行の、PR を作った実行への参照。
 */
export function isRevision<T extends { readonly originRunId: string | null }>(
  run: T,
): run is T & { readonly originRunId: string } {
  return run.originRunId !== null;
}

/**
 * 実行が足したコミットの範囲の起点を返す。範囲は、このコミットの後から HEAD まで。
 *
 * 修正の実行は、始めたときの PR の先頭(`baseSha`)から。PR を作る実行は、着手のコミット(`startSha`)から。
 * 検証、走査、CI のファイルの検出、残す patch が使う。
 *
 * @param run 実行の、着手のコミットと、修正の実行が始めたときの PR の先頭。
 */
export function rangeBaseOf(run: {
  readonly baseSha: string | null;
  readonly startSha: string;
}): string {
  return run.baseSha ?? run.startSha;
}

/**
 * 実行の作業のフォルダ(worktree)を持つ実行の ID を返す。
 *
 * 続きの実行と、続きの実行が作った PR への修正の実行は、連なりの最初の実行(`continuesRunId`)のものを使う。
 * 修正の実行は、PR を作った実行の作業のフォルダと、ブランチを使う。実行の場所のフォルダは、実行ごとに別である。
 *
 * @param run 実行の ID と、作業のフォルダを持つ実行への参照と、PR を作った実行への参照。
 */
export function workTreeOwnerId(run: {
  readonly id: string;
  readonly originRunId: string | null;
  readonly continuesRunId: string | null;
}): string {
  return run.continuesRunId ?? run.originRunId ?? run.id;
}

/**
 * 実行が、自分の作業のフォルダ(worktree)とブランチを持つかを答える。
 *
 * 持たない実行(続きの実行、文書のやり直しの実行、修正の実行)は、ほかの実行のものを使う(`workTreeOwnerId`)。
 * 持つ実行の片付けを先にしないと、使っている実行がいる間は、ブランチを消せない。
 *
 * @param run 実行の ID と、作業のフォルダを持つ実行への参照と、PR を作った実行への参照。
 */
export function ownsWorkTree(run: {
  readonly id: string;
  readonly originRunId: string | null;
  readonly continuesRunId: string | null;
}): boolean {
  return workTreeOwnerId(run) === run.id;
}

/**
 * 実行が属する PR を作った実行の ID を返す。
 *
 * 修正の実行は、PR を作った実行(`originRunId`)を指す。PR を作る実行は、自分である。
 * 作業のフォルダを持つ実行(`workTreeOwnerId`)とは別の問いで、衝突の印や PR の記録を引くのは、こちらの実行である。
 *
 * @param run 実行の ID と、PR を作った実行への参照。
 */
export function pullRequestRunId(run: {
  readonly id: string;
  readonly originRunId: string | null;
}): string {
  return run.originRunId ?? run.id;
}

/**
 * 新しい順の実行から、PR を作る側の実行のうち、最新のものを返す。
 *
 * タスクの状態を決めるのは、PR を作る実行である。修正の実行は、確認待ちのまま、PR を直すだけであるため。
 *
 * @param runs タスクの実行。新しい順。
 * @returns 修正の実行を除いた先頭。なければ undefined。
 */
export function latestImplementationRun<
  T extends { readonly originRunId: string | null },
>(runs: readonly T[]): T | undefined {
  return runs.find((run) => !isRevision(run));
}
