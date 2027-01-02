import type { Attention } from "@/server/application/attention";
import type { ContinuationWait } from "@/server/application/continuation-wait";
import type { StartIdleReason } from "@/server/application/start-state";
import { CONFIG_PATH } from "@/server/domain/config-rules";
import type { PostMergeProblem } from "@/server/domain/post-merge";
import type { FailureKind, PauseReason, RunPhase } from "@/server/domain/run";
import type { ScheduledCheckBlock } from "@/server/domain/scheduled-check-round";
import type { StartBlocker } from "@/server/domain/start-blocker";
import type { WorkItemKind, WorkItemStatus } from "@/server/domain/work-item";

// エージェントに状況を伝える、日本語の呼び名。画面と同じ言葉にする。アシスタントの答えの言葉を、画面と揃えるため。
// サーバーは `src/shared/` を import できないので、使う呼び名だけを、ここに写して持つ。
// 画面の文と同じことは、`src/shared/assistant-words-server-parity.small.test.ts` が確かめる。

/** 種別の呼び名。登録の前の確かめの頼みも使う。 */
export const KIND_WORDS: Readonly<Record<WorkItemKind, string>> = {
  feature: "機能",
  bug: "不具合",
  chore: "改善",
  setup: "初期設定",
  investigation: "調査",
  review: "レビュー",
};

/** 状態の呼び名。 */
export const STATUS_WORDS: Readonly<Record<WorkItemStatus, string>> = {
  todo: "着手待ち",
  on_hold: "保留",
  running: "進行中",
  paused: "一時停止",
  awaiting_input: "入力待ち",
  in_review: "確認待ち",
  reported: "確認待ち",
  merge_checking: "マージ後の CI 待ち",
  awaiting_children: "サブタスクの完了待ち",
  done: "完了",
  canceled: "中止",
  failed: "失敗",
};

/** タスクに着手できない理由の文。 */
export const START_BLOCKER_WORDS: Readonly<Record<StartBlocker, string>> = {
  no_product: "プロダクトを選んでください",
  no_repository: "プロダクトにリポジトリがありません",
  repository_not_chosen: "リポジトリを選んでください",
  scheduled: "開始日時になるのを待っています",
  missing_config: `${CONFIG_PATH} がありません`,
  invalid_config: `${CONFIG_PATH} の形が正しくありません`,
  config_present: "設定のファイルはすでにあります",
  setup_in_progress: "このリポジトリの初期設定がすでに進んでいます",
  extension_denied: "拡張リポジトリを使えません",
  extension_unavailable: "拡張リポジトリを取り込めません",
  extension_invalid: "拡張リポジトリの中身が正しくありません",
  investigation_backlog:
    "確認待ちの調査が上限に達しています。結果を確認すると着手します",
  predecessor_unmerged: "前のサブタスクの PR がマージされるのを待っています",
  ci_running: "CI を待っています（最長30分）",
  repository_unsynced: "リポジトリを取り込めません。自動で再試行します",
  repository_busy: "同じリポジトリの作業が終わるのを待っています",
  pull_request_busy: "この PR の別の作業が終わるのを待っています",
  docker_busy: "VM が空くのを待っています",
  docker_not_ready: "Docker Sandboxes の準備ができていません",
  docker_login_missing: "VM で使う Claude にログインしていません",
  docker_github_login: "Docker Sandboxes に GitHub の認証が登録されています",
  not_found: "リポジトリが見つかりません",
  owner_outside: "リポジトリがあなたか所属する組織の下にありません",
  no_push: "リポジトリに push できません",
  archived: "リポジトリがアーカイブされています",
};

/** 実行が失敗した理由の文。 */
export const FAILURE_WORDS: Readonly<Record<FailureKind, string>> = {
  setup_failed: "準備のコマンドが通りませんでした",
  checks_failed: "検証が通りませんでした",
  missing_trailer: "署名のないコミットが残りました",
  no_commits: "エージェントが何もコミットしませんでした",
  time_exceeded: "時間の上限に達しました",
  budget_exceeded: "金額の上限に達しました",
  extension_mismatch: "拡張に食い違いがありました",
  codex_unsupported: "Codex ではまだ動かせないものを使っています",
  agent_error: "エージェントが異常終了しました",
  leak_found: "push する変更に秘密の値が見つかりました",
  leak_scan_failed: "秘密の値の走査ができませんでした",
  publish_failed:
    "push か PR の作成が通らないか、作業のフォルダを元に戻せませんでした",
  worktree_missing: "再開できる作業のフォルダがありませんでした",
  config_exists: "着手のコミットにすでに設定のファイルがあります",
  branch_diverged:
    "PR のブランチが作業を始めたコミットを含まなくなったか、origin からなくなりました",
  head_changed:
    "PR にファクトリーの知らないコミットがあるため、自動の修正を始めませんでした",
  no_result: "調査かレビューの結果をエージェントが書きませんでした",
  no_requirements: "要件をエージェントが書きませんでした",
  no_design: "設計をエージェントが書きませんでした",
  conflict_unsupported: "ファクトリーでは解消できない衝突です",
  conflict_unresolved: "衝突を解消できませんでした",
  review_state_unsafe:
    "承認か自動マージがあるか、読めなかったため、ファクトリーか、MCP で接続したエージェントが依頼した修正を進めませんでした",
  sandbox_failed: "作業を動かす VM か、コマンドの囲いを使えなくなりました",
  services_failed: "サービスを起動するコマンドが通りませんでした",
};

/** 実行の段階の呼び名。 */
export const PHASE_WORDS: Readonly<Record<RunPhase, string>> = {
  preparing: "準備",
  defining_requirements: "要件",
  designing: "設計",
  implementing: "実装",
  verifying: "検証",
  fixing: "直し",
  publishing: "PR",
  reporting: "報告",
};

/** 一時停止の理由の文。`user` は、画面が文を出さないので、ここだけの言葉である。 */
export const PAUSE_WORDS: Readonly<Record<PauseReason, string>> = {
  user: "利用者が止めました",
  factory_stopped: "実行が途切れました",
  usage_limit: "利用の上限に達しました",
  ci_files_changed: "ワークフローの変更を確認してください",
  requirements_review: "要件の確認を待っています",
  requirements_redo: "要件の書き直しを待っています",
  design_review: "設計の確認を待っています",
  design_redo: "設計の書き直しを待っています",
  mockup_redo: "モックアップの直しを待っています",
};

/** 続きがファクトリー全体の理由で始まらない間の文。 */
export const CONTINUATION_WAIT_WORDS: Readonly<
  Record<ContinuationWait, string>
> = {
  held: "更新の準備のため続きはまだ始めません。終わると始めます",
  update_pending:
    "新しいバージョンへの更新を待っているため続きはまだ始めません。更新が終わると始めます",
  usage_limited:
    "利用の上限に達しているため続きはまだ始めません。解除されると始めます",
};

/** 続きが、リポジトリを使えなくて始まらない間の文。人が直すまで始まらないので、いつ始めるかを言わない。 */
export const CONTINUATION_DENIED_WORDS =
  "リポジトリを使えないため続きはまだ始めません";

/** 続きが、VM を使う準備が足りなくて始まらない間の文。人が直すまで始まらないので、いつ始めるかを言わない。 */
export const CONTINUATION_UNPREPARED_WORDS =
  "VM を使う準備が足りないため続きはまだ始めません";

/** ファクトリーが止まった一時停止を、自分では再開しないときの文。 */
export const STOP_GAVE_UP_WORDS = "自動では再開しませんでした";

/**
 * 新しい作業を始めていない理由の文。
 *
 * `auto_run_off`、`busy`、`nothing_to_start`、`update_pending`、`review_backlog` は、画面が別の形で見せるので、ここだけの言葉である。
 */
export const IDLE_WORDS: Readonly<Record<StartIdleReason, string>> = {
  held: "更新の準備のため、新しい作業の開始を止めています",
  auto_run_off: "自動進行が無効です",
  busy: "実行の枠が埋まっています",
  update_pending: "新しいバージョンに更新するため、着手を控えています",
  not_logged_in: "claude にログインしてください",
  login_expired: "claude のログインの期限が切れました",
  codex_not_logged_in: "codex のログインを確認してください",
  gh_not_logged_in: "gh にログインしてください",
  leak_scanner_missing: "betterleaks を入れてください",
  review_backlog: "確認待ちが上限に達したため待っています",
  usage_limited: "利用の上限に達しました",
  usage_threshold: "利用の枠の残りを取っておくため、待っています",
  gh_missing: "gh が見つかりません",
  gh_timeout: "GitHub に問い合わせられません（時間切れ）",
  gh_network: "GitHub に接続できません",
  gh_rate_limited: "GitHub への問い合わせの回数が上限に達しました",
  gh_token_rejected:
    "GH_TOKEN または GITHUB_TOKEN のトークンを GitHub が受け付けませんでした",
  gh_unexpected: "GitHub の応答を読み取れませんでした",
  nothing_to_start: "着手できるタスクがありません",
};

const POST_MERGE_WORDS: Readonly<Record<PostMergeProblem, string>> = {
  ci_failed: "マージの後の CI が失敗しました",
  ci_pending: "マージの後の CI が終わっていません",
};

const SCHEDULED_CHECK_WORDS: Readonly<Record<ScheduledCheckBlock, string>> = {
  command_changed: "点検のコマンドが変わったので、承認するまで実行されません",
  config_invalid: "設定ファイルの形式が正しくないので、点検できません",
  cannot_run: "点検のコマンドを実行できませんでした",
  unverified: "通信エラーなどで点検の結果を確認できていません",
};

/** 中身によって文が変わる、人の出番の種類。 */
type VaryingAttention =
  | "start_blocked"
  | "decision_needed"
  | "repeated_failure"
  | "post_merge_problem"
  | "scheduled_check_stopped";

// 種類だけで文が決まる、人の出番の文。
const ATTENTION_WORDS: Readonly<
  Record<Exclude<Attention["kind"], VaryingAttention>, string>
> = {
  review_backlog: IDLE_WORDS.review_backlog,
  input_needed: "作業が止まり入力を待っています",
  change_request_failed: "修正依頼に対応できませんでした",
  change_request_answered: "修正依頼に回答しました",
  change_request_declined: "修正依頼を見送りました",
  comment_intake_paused:
    "コメントの受け取りと、衝突と失敗した CI の自動の修正を止めました",
  investigation_reported: "調査の結果が出ました",
  review_reported: "レビューの結果が出ました",
  reply_held: "GitHub への返信を止めました",
  pull_request_conflicting: "PR が既定のブランチと衝突しています",
  pull_request_ci_failed: "PR の CI が失敗しています",
  phone_registered: "デバイスを登録しました",
  internal_error_surge: "内部エラーが急に増えています",
  issue_changed: "元の Issue が変わりました",
};

/**
 * 人の出番の1件を、何が起きたかの文にする。画面の通知の題と同じ文である。
 *
 * 件数を書く2つ(確認待ちの上限と、元の Issue の変化)だけは、件数のない短い文にする。件数は、状況の別の行に書くため。
 *
 * @param entry 人の出番の1件。
 */
export function attentionWords(entry: Attention): string {
  switch (entry.kind) {
    case "start_blocked":
      return IDLE_WORDS[entry.reason];
    case "decision_needed":
      return entry.reason === "factory_stopped"
        ? STOP_GAVE_UP_WORDS
        : PAUSE_WORDS[entry.reason];
    case "repeated_failure":
      return entry.stopped
        ? "直近2回の実行が同じ理由で中断しました"
        : "直近2回の実行が同じ理由で失敗しました";
    case "post_merge_problem":
      return POST_MERGE_WORDS[entry.problem];
    case "scheduled_check_stopped":
      return SCHEDULED_CHECK_WORDS[entry.reason];
    default:
      return ATTENTION_WORDS[entry.kind];
  }
}

// 週の枠の名前の頭。モデルごとの枠は、この後ろに名前が続く。
const WEEKLY_PREFIX = "seven_day";

// codex の枠の名前の頭。後ろは、claude の枠と同じ名前である。
const CODEX_PREFIX = "codex_";

/**
 * 利用の枠の名前を、画面と同じ呼び名にする。
 *
 * @param key 枠の名前。知らない名前は、そのまま返す。
 */
export function usageWindowWords(key: string): string {
  if (key.startsWith(CODEX_PREFIX)) {
    const name = key.slice(CODEX_PREFIX.length);
    const words = usageWindowWords(name);
    return `Codex の${words === name ? "別の枠" : words}`;
  }
  if (key === "five_hour") return "5時間の枠";
  if (key === WEEKLY_PREFIX) return "週の枠";
  const model = key.startsWith(`${WEEKLY_PREFIX}_`)
    ? key.slice(WEEKLY_PREFIX.length + 1)
    : "";
  return model === "" ? key : `週の枠（${model}）`;
}
