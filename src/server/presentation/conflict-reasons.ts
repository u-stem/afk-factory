/**
 * API が 409 の本文(`{ "error": "Conflict", "reason": … }`)に載せる、理由の名前。
 *
 * MCP の入口の失敗(`isError`)も、同じ名前を `reason` に載せる。名前は、呼ぶ側が読むので変えない。
 * 一覧と意味は、`docs/development/entries.md` の「409 の本文」にある。`conflict-reasons.medium.test.ts` が、2つの一覧を突き合わせる。
 * 型は、ユースケースの結果の理由から、API と MCP の入口が取る。理由を足したり変えたりすると、ここを直すまで型検査が通らない。
 */
export const CONFLICT_REASONS = [
  "anchor_not_found",
  "not_retryable",
  "split_not_retryable",
  "not_deletable",
  "split_not_deletable",
  "not_closable",
  "pr_changed",
  "closed_not_finished",
  "not_pausable",
  "not_holdable",
  "not_releasable",
  "not_resumable",
  "not_cancelable",
  "not_undoable",
  "not_change_requestable",
  "setup_not_change_requestable",
  "change_request_full",
  "not_conflicting",
  "not_withdrawable",
  "not_confirmable",
  "run_changed",
  "not_continuable",
  "input_request_changed",
  "not_completable",
  "work_changed",
  "not_postable",
  "pull_request_not_open",
  "head_moved",
  "not_rereviewable",
  "rereview_settings_off",
  "pull_request_approved",
  "auto_merge_enabled",
  "label_missing",
  "label_not_yours",
  "label_unverified",
  "readiness_in_progress",
  "worktree_missing",
  "not_auditable",
  "already_audited",
  "repository_not_registered",
  "records_unreadable",
  "design_unaffordable",
  "requirements_unaffordable",
  "factory_held",
  "not_updatable",
  "update_started",
  "conflict",
] as const;

export type ConflictReason = (typeof CONFLICT_REASONS)[number];
