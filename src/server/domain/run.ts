import type { WorkItemKind } from "@/server/domain/work-item";

/**
 * 実行が失敗した理由の種類。
 *
 * `interrupted` は、サーバーが止まって実行が途中で切れたとき。
 *
 * @public 使う側のタスクが入るまで、knip の未使用検出から外す。使われ始めたらこの行を消す。
 */
export type FailureKind =
  | "setup_failed"
  | "checks_failed"
  | "missing_trailer"
  | "no_commits"
  | "time_exceeded"
  | "budget_exceeded"
  | "extension_mismatch"
  | "agent_error"
  | "publish_failed"
  | "usage_limited"
  | "interrupted";

/**
 * 実行が今どの段階にいるか。
 *
 * @public 使う側のタスクが入るまで、knip の未使用検出から外す。使われ始めたらこの行を消す。
 */
export type RunPhase =
  "preparing" | "implementing" | "verifying" | "fixing" | "publishing";

/**
 * 実行の結果。終わるまでは `running`。
 *
 * @public 使う側のタスクが入るまで、knip の未使用検出から外す。使われ始めたらこの行を消す。
 */
export type RunResult = "running" | "succeeded" | "failed";

// ブランチ名の区切り。バグだけは、種別の名前と区切りが違う。
const BRANCH_PREFIXES = {
  feature: "feature",
  bug: "fix",
  chore: "chore",
} as const satisfies Record<WorkItemKind, string>;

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
  const base = `${BRANCH_PREFIXES[kind]}/afk-${number}`;
  return attempt === 1 ? base : `${base}-${attempt}`;
}
