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
  extension_mismatch: "エージェントが読んだ拡張が、渡したものと違いました",
  agent_error: "エージェントが途中で止まりました",
  leak_found: "push する変更に、秘密の値が見つかりました",
  leak_scan_failed: "秘密の値の走査ができませんでした",
  publish_failed: "push か PR の作成が通りませんでした",
  worktree_missing: "再開する作業のフォルダが見つかりませんでした",
  invalid_draft: "エージェントが返した設定の案が、決まった形に合いませんでした",
  no_checks: "流せる検証が、設定の案に1つも残りませんでした",
  config_exists: "リポジトリに、もう設定のファイルがあります",
} as const;

/**
 * CI の確かめで止めた一時停止の理由の文。キーは、サーバーの `CiPauseReason` である。
 *
 * 一覧の行と詳細と、ブラウザの通知が使う。
 */
export const CI_PAUSE_TEXTS = {
  ci_exposure: "CI の設定を確かめてください",
  ci_files_changed: "ワークフローの変更を確かめてください",
} as const;

/**
 * 設定の案の承認を待つ一時停止の文。初期設定の実行が、承認まで止まる。
 *
 * 一覧の行と詳細と、ブラウザの通知が使う。
 */
export const DRAFT_APPROVAL_TEXT = "設定の案を確かめてください";

/**
 * 人の判断を待つ一時停止の理由の文。キーは、サーバーの `DecisionPauseReason` である。
 *
 * ブラウザの通知と `afkctl status` が使う。
 */
export const DECISION_PAUSE_TEXTS = {
  ...CI_PAUSE_TEXTS,
  draft_approval: DRAFT_APPROVAL_TEXT,
} as const;
