/**
 * 実行が失敗した理由の文。キーは、サーバーの `FailureKind` である。
 *
 * 一覧の行と詳細(`FAILURE_LABELS`)と、ブラウザの通知が使う。
 * `FAILURE_LABELS` が、キーがサーバーの `FailureKind` と過不足なく同じことを型で確かめる。
 */
export const FAILURE_TEXTS = {
  setup_failed: "準備のコマンドが通りませんでした",
  checks_failed: "検証が通りませんでした",
  missing_trailer: "Co-Authored-By の行がないコミットが残りました",
  no_commits: "エージェントが何もコミットしませんでした",
  time_exceeded: "時間の上限に達しました",
  budget_exceeded: "金額の上限に達しました",
  extension_mismatch: "拡張に食い違いがありました",
  agent_error: "エージェントが途中で止まりました",
  leak_found: "push する変更に、秘密の値が見つかりました",
  leak_scan_failed: "秘密の値の走査ができませんでした",
  publish_failed: "push か PR の作成が通りませんでした",
  worktree_missing: "再開する作業のフォルダが見つかりませんでした",
  config_exists: "着手のコミットに、もう設定のファイルがあります",
  branch_diverged:
    "PR のブランチが、作業を始めたコミットを含まなくなったか、origin からなくなりました",
  head_changed:
    "PR の先頭が、ファクトリーが最後に push したコミットと違うか、push の記録がないため、コメントからの修正を始めませんでした",
  no_result: "調査かレビューの結果を、エージェントが書きませんでした",
  conflict_unsupported: "ファクトリーでは解消できない衝突です",
  conflict_unresolved: "衝突を解消できませんでした",
  review_state_unsafe:
    "承認か自動マージがあるか、読めなかったため、ファクトリーが並べた衝突の解消を進めませんでした",
  review_target_closed:
    "レビューする PR が、閉じられたか、マージされたか、読めなくなりました",
} as const;

/**
 * CI のファイルの変更で止めた一時停止の理由の文。キーは、一時停止の理由の `ci_files_changed` である。
 *
 * 一覧の行と詳細と、ブラウザの通知が使う。
 */
export const CI_PAUSE_TEXTS = {
  ci_files_changed: "ワークフローの変更を確かめてください",
} as const;
