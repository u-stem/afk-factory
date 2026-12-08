import type { WorkItemKind, WorkItemStatus } from "@/server/domain/work-item";

export const FAILURE_KINDS = [
  "setup_failed",
  "checks_failed",
  "missing_trailer",
  "no_commits",
  "time_exceeded",
  "budget_exceeded",
  "extension_mismatch",
  "agent_error",
  "leak_found",
  "leak_scan_failed",
  "publish_failed",
  "worktree_missing",
  "invalid_draft",
  "no_checks",
  "config_exists",
] as const;

export const RUN_PHASES = [
  "preparing",
  "drafting",
  "implementing",
  "verifying",
  "fixing",
  "publishing",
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
  "ci_exposure",
  "ci_files_changed",
  "draft_approval",
] as const;

/**
 * PR をマージせずに閉じた理由の値。人が画面で選ぶ。
 *
 * `intent` は意図違い、`approach` は方針違い、`defect` は不具合、`too_big` は大きすぎる、`other` はその他。
 * 値と並びの SSOT は、この定数である。画面の選択肢と `afkctl metrics` の表は、この順に並べる。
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
 * エージェントのコミットの末尾に要る行。
 *
 * エージェントの設定の `attribution.commit` で足させ、ファクトリーが検証で確かめる。
 */
export const COMMIT_TRAILER = "Co-Authored-By: Claude <noreply@anthropic.com>";

/**
 * コミットの本文に、`COMMIT_TRAILER` の行があるかを答える。
 *
 * 行の一部ではなく、行の全体が一致するものだけを数える。
 *
 * @param message コミットの本文。末尾の行を含む。
 */
export function hasCommitTrailer(message: string): boolean {
  return message.split("\n").some((line) => line === COMMIT_TRAILER);
}

/**
 * 人が PR に足したコミットの数を数える。
 *
 * 末尾に `COMMIT_TRAILER` の行がないコミットを、人のコミットとして数える。エージェントのコミットには、この行が要るため。
 * 親が2つ以上のコミット(GitHub の「ブランチを最新にする」で入るマージ)は数えない。
 *
 * @param commits 着手のコミットより後の、PR のコミット。`parentCount` は親の数。
 * @returns 人のコミットの数。
 */
export function countHumanCommits(
  commits: readonly {
    readonly parentCount: number;
    readonly message: string;
  }[],
): number {
  return commits.filter(
    (commit) => commit.parentCount < 2 && !hasCommitTrailer(commit.message),
  ).length;
}

/** 実行が失敗した理由の種類。 */
export type FailureKind = (typeof FAILURE_KINDS)[number];

/** 実行が今どの段階にいるか。 */
export type RunPhase = (typeof RUN_PHASES)[number];

/**
 * 実行の結果。動いている間は `running`。
 *
 * `paused` は止めてあり、同じ実行を続きから再開できる。`canceled` は利用者が中止した。
 */
export type RunResult = (typeof RUN_RESULTS)[number];

/**
 * 作業項目が、進行中か一時停止から中止されたかを答える。
 *
 * そのときは、最新の実行が中止で終わっている。失敗からの中止は実行が失敗のまま、PR を閉じての中止は成功のまま残る。
 * この中止は「元に戻す」で一時停止に戻り、着手したときのリポジトリで続きを進めうる(`uncancel-work-item.ts`)。
 *
 * @param status 作業項目の状態。
 * @param latestRunResult 作業項目の最新の実行の結果。実行がなければ undefined。
 */
export function isCanceledMidRun(
  status: WorkItemStatus,
  latestRunResult: RunResult | undefined,
): boolean {
  return status === "canceled" && latestRunResult === "canceled";
}

/**
 * 実行を一時停止した理由。
 *
 * `user` は利用者の「一時停止」、`factory_stopped` はファクトリーが止まったこと、`usage_limit` は Claude の利用の上限。
 * `ci_exposure` は、push の直前の確かめで CI の判断が要るか確かめられなかったこと。
 * `ci_files_changed` は、push する差分が CI のファイルに触れたこと。
 * `draft_approval` は、初期設定の実行が、設定の案の人の承認を待っていること。人が承認するまで再開しない。
 */
export type PauseReason = (typeof PAUSE_REASONS)[number];

/** PR をマージせずに閉じた理由。 */
export type CloseReason = (typeof CLOSE_REASONS)[number];

/**
 * 値が `FailureKind` かを答える。DB の列は検査しない文字列なので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isFailureKind(value: string): value is FailureKind {
  return FAILURE_KINDS.some((kind) => kind === value);
}

/**
 * 値が `RunPhase` かを答える。
 *
 * @param value DB から読んだ文字列。
 */
export function isRunPhase(value: string): value is RunPhase {
  return RUN_PHASES.some((phase) => phase === value);
}

/**
 * 値が `RunResult` かを答える。
 *
 * @param value DB から読んだ文字列。
 */
export function isRunResult(value: string): value is RunResult {
  return RUN_RESULTS.some((result) => result === value);
}

/**
 * 値が `PauseReason` かを答える。
 *
 * @param value DB から読んだ文字列。
 */
export function isPauseReason(value: string): value is PauseReason {
  return PAUSE_REASONS.some((reason) => reason === value);
}

/**
 * 値が `CloseReason` かを答える。
 *
 * @param value DB から読んだ文字列。
 */
export function isCloseReason(value: string): value is CloseReason {
  return CLOSE_REASONS.some((reason) => reason === value);
}

/** CI の確かめで止めた一時停止の理由。利用者には「再開」を出さず、ファクトリーが再開を試す。 */
export type CiPauseReason = Extract<
  PauseReason,
  "ci_exposure" | "ci_files_changed"
>;

/**
 * 人の判断を待つ一時停止の理由。CI の確かめで止めたものと、設定の案の承認を待つもの。
 *
 * 人の出番として知らせる(`attention.ts`)。
 */
export type DecisionPauseReason = CiPauseReason | "draft_approval";

/**
 * 一時停止の理由が、人の判断を待つものかを答える。
 *
 * @param reason 一時停止の理由。一時停止していなければ null。
 */
export function isDecisionPause(
  reason: PauseReason | null,
): reason is DecisionPauseReason {
  return isCiPause(reason) || reason === "draft_approval";
}

/**
 * 一時停止の理由が、CI の確かめで止めたものかを答える。
 *
 * @param reason 一時停止の理由。一時停止していなければ null。
 */
export function isCiPause(reason: PauseReason | null): reason is CiPauseReason {
  return reason === "ci_exposure" || reason === "ci_files_changed";
}

// ブランチ名の区切り。バグだけは、種別の名前と区切りが違う。
// 初期設定は改善と同じ区切りにする。新しい区切りを足すと、CI の確かめの、エージェントのブランチの判定が変わるため。
const BRANCH_PREFIXES = {
  feature: "feature",
  bug: "fix",
  chore: "chore",
  setup: "chore",
} as const satisfies Record<WorkItemKind, string>;

// エージェントのブランチの名前の、通し番号より前の部分。区切りの後ろに `/afk-` を続ける。
function agentBranchPrefix(prefix: string): string {
  return `${prefix}/afk-`;
}

/**
 * エージェントのブランチの名前が始まる文字列の一覧(`feature/afk-` など)。
 *
 * `branchName` が作る名前は、どれも、このどれかで始まる。
 * CI の確かめで、ブランチの保護の名前の形が、エージェントのブランチに当たりうるかを見るために使う。
 */
export const AGENT_BRANCH_PREFIXES: readonly string[] = [
  ...new Set(Object.values(BRANCH_PREFIXES).map(agentBranchPrefix)),
];

/**
 * 実行が使うブランチの名前を決める。
 *
 * @param kind 作業項目の種別。
 * @param number 作業項目の通し番号。
 * @param attempt 何回目の実行か。1 から数え、1 回目には接尾辞を付けない。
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
