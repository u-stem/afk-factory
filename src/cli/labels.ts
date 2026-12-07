/**
 * 端末に出す言葉。画面と同じ言葉を使う。
 *
 * 画面の言葉は `src/client/` にあり、`cli/` は import できないので、同じ値を持つ。
 * キーは API の応答の型から取るので、サーバーの値が増えると、ここが型検査で落ちる。
 * 値が画面と食い違わないことは、`labels.small.test.ts` が確かめる。
 */
import type {
  Attention,
  Factory,
  Run,
  WorkItemKind,
  WorkItemStatus,
  WorkItemSummary,
} from "@/cli/client";

type RunPhase = Run["phase"];
type RunResult = Run["result"];
type FailureKind = NonNullable<Run["failureKind"]>;
type PauseReason = Exclude<NonNullable<Run["pauseReason"]>, "user">;
type StartBlocker = NonNullable<WorkItemSummary["startBlocker"]>;
type EntrySource = WorkItemSummary["source"];

/** 作業項目の種別。 */
export const KIND_LABELS = {
  feature: "機能",
  bug: "不具合",
  chore: "改善",
} as const satisfies Record<WorkItemKind, string>;

/** 作業項目の状態。 */
export const STATUS_LABELS = {
  todo: "待機中",
  on_hold: "保留",
  running: "進行中",
  paused: "一時停止",
  in_review: "確認待ち",
  done: "完了",
  canceled: "中止",
  failed: "失敗",
} as const satisfies Record<WorkItemStatus, string>;

/** 未完了の一覧の区切りの並び。人の出番の順で、人が手を付けるものが上に来る。 */
export const SECTION_ORDER = [
  "failed",
  "in_review",
  "paused",
  "running",
  "todo",
  "on_hold",
] as const satisfies readonly WorkItemStatus[];

/** 実行の段階。 */
export const PHASE_LABELS = {
  preparing: "準備",
  implementing: "実装",
  verifying: "検証",
  fixing: "直し",
  publishing: "PR",
} as const satisfies Record<RunPhase, string>;

/** 実行の結果。 */
export const RUN_RESULT_LABELS = {
  running: "進行中",
  paused: "一時停止",
  succeeded: "成功",
  failed: "失敗",
  canceled: "中止",
} as const satisfies Record<RunResult, string>;

/** 実行が失敗した理由。 */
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
} as const satisfies Record<FailureKind, string>;

/** 一時停止の理由。利用者が止めた一時停止(`user`)には、文を持たない。 */
export const PAUSE_TEXTS = {
  factory_stopped: "ファクトリーが止まりました",
  usage_limit: "利用の上限に達しました",
  ci_exposure: "CI の設定を確かめてください",
  ci_files_changed: "ワークフローの変更を確かめてください",
} as const satisfies Record<PauseReason, string>;

/** 待機中の項目に着手できない理由。 */
export const START_BLOCKER_LABELS = {
  no_product: "プロダクトを選んでください",
  no_repository: "プロダクトにリポジトリがありません",
  repository_not_chosen: "リポジトリを選んでください",
  missing_config: ".afk-factory/config.json がありません",
  invalid_config: ".afk-factory/config.json の形が正しくありません",
  not_found: "リポジトリが見つかりません",
  owner_outside: "リポジトリが、あなたか所属する組織の下にありません",
  no_push: "リポジトリに push できません",
  archived: "リポジトリがアーカイブされています",
  ci_exposure: "CI の設定を確かめてください",
  config_awaiting_approval: "設定の案を確かめてください",
} as const satisfies Record<StartBlocker, string>;

/** 作業項目を作った入口。画面から作った項目は、画面で行を出さないので、ここにも持たない。 */
export const SOURCE_LABELS = {
  mcp: "MCP",
  cli: "CLI",
} as const satisfies Record<Exclude<EntrySource, "ui">, string>;

type IdleReason = NonNullable<Factory["idleReason"]>;

/** 着手しなかった理由のうち、文で伝えるもの。時刻の入る理由は、文を作る側が決める。 */
export const IDLE_TEXTS = {
  gh_not_logged_in: "gh にログインしてください",
  leak_scanner_missing: "gitleaks を入れてください",
  gh_missing: "gh が見つかりません",
  gh_timeout: "GitHub に問い合わせられません（時間切れ）",
  gh_network: "GitHub につながりません",
  gh_rate_limited: "GitHub への問い合わせの回数が上限に達しました",
  gh_unexpected: "GitHub の答えを読めませんでした",
  gh_token_rejected:
    "GH_TOKEN または GITHUB_TOKEN のトークンを GitHub が受け付けませんでした",
} as const satisfies Partial<Record<IdleReason, string>>;

/** 人の出番の1件の題に添える、止まっているものの文(`start_blocked`)。 */
const START_BLOCKED_CONSEQUENCE = "自動進行が止まっています";

/** 人の出番の文。題と、題に添える文。ブラウザの通知と同じ。 */
export type AttentionText = {
  readonly title: string;
  readonly body: string;
};

type StartBlockedReason = Extract<
  Attention,
  { readonly kind: "start_blocked" }
>["reason"];

const START_BLOCKED_TEXTS = {
  not_logged_in: "claude にログインしてください",
  login_expired: "claude のログインの期限が切れました",
  gh_not_logged_in: IDLE_TEXTS.gh_not_logged_in,
  leak_scanner_missing: IDLE_TEXTS.leak_scanner_missing,
  gh_missing: IDLE_TEXTS.gh_missing,
  gh_unexpected: IDLE_TEXTS.gh_unexpected,
  gh_token_rejected: IDLE_TEXTS.gh_token_rejected,
} as const satisfies Record<StartBlockedReason, string>;

/**
 * 人の出番の1件を、題と添える文にする。ブラウザの通知(`notificationContent`)と同じ文である。
 *
 * @param attention 状態の API の `attention` の1件。
 */
export function attentionText(attention: Attention): AttentionText {
  switch (attention.kind) {
    case "start_blocked":
      return {
        title: START_BLOCKED_TEXTS[attention.reason],
        body: START_BLOCKED_CONSEQUENCE,
      };
    case "review_backlog":
      return {
        title: "確認待ちが上限に達しました",
        body: "PR を確認すると、次の項目に着手します",
      };
    case "decision_needed":
      return { title: PAUSE_TEXTS[attention.reason], body: attention.title };
    case "repeated_failure":
      return {
        title: "同じ理由の失敗が続いています",
        body: FAILURE_TEXTS[attention.failureKind],
      };
  }
}
