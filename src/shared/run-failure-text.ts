import type { FailureKind, Run, WorkItemStatus } from "@/shared/api-types";
import { GATE_DOCUMENT_TEXTS } from "@/shared/gate-document-text";
import {
  type DescribedItem,
  hasDescription,
} from "@/shared/work-item-description";

/**
 * 実行が失敗した理由の文。キーは、サーバーの `FailureKind` である。
 *
 * 一覧の行と詳細(`FAILURE_LABELS`)と、ブラウザの通知が使う。
 * `FAILURE_LABELS` が、キーがサーバーの `FailureKind` と過不足なく同じことを型で確かめる。
 */
export const FAILURE_TEXTS = {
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
  no_requirements: GATE_DOCUMENT_TEXTS.requirements.noDocumentText,
  no_design: GATE_DOCUMENT_TEXTS.design.noDocumentText,
  conflict_unsupported: "ファクトリーでは解消できない衝突です",
  conflict_unresolved: "衝突を解消できませんでした",
  review_state_unsafe:
    "承認か自動マージがあるか、読めなかったため、ファクトリーか、MCP で接続したエージェントが依頼した修正を進めませんでした",
  sandbox_failed: "作業を動かす VM か、コマンドの囲いを使えなくなりました",
  services_failed: "サービスを起動するコマンドが通りませんでした",
} as const;

const RETRY = "やり直してください。";
const REWRITE = `何を変えればよいか分かるように説明を書き直してから、${RETRY}`;
const REWRITE_QUESTION = `何を知りたいか分かるように説明を書き直してから、${RETRY}`;
const SPLIT_OR_RAISE_LIMIT = `タスクを小さく分けるか、上限を上げてから、${RETRY}`;
const RAISE_LIMIT = `上限を上げてから、${RETRY}`;

// 失敗の種類ごとの、人がすること。「下の出力」は、回の中身に出る失敗の詳細を指す。
// undefined は、修正の実行だけが持つ失敗である。タスクは確認待ちのままで、失敗にはならない。
const ADVICE: Readonly<Record<FailureKind, string | undefined>> = {
  setup_failed: `下の出力を見て、リポジトリか準備のコマンドを直してから、${RETRY}`,
  checks_failed: `下の出力を見て、検証のコマンドかタスクの説明を直してから、${RETRY}`,
  missing_trailer: `${RETRY}続くときは、リポジトリの指示がコミットの書き方を決めていないか確認してください。`,
  no_commits: REWRITE,
  time_exceeded: SPLIT_OR_RAISE_LIMIT,
  budget_exceeded: SPLIT_OR_RAISE_LIMIT,
  extension_mismatch: `下の出力を見て、拡張を直してから、${RETRY}`,
  codex_unsupported: `設定の「基本のモデル」で Claude のモデルを選んでから、${RETRY}`,
  agent_error: `下の出力と、エージェントのログインを確認してから、${RETRY}`,
  leak_found: `本物の値なら、すぐに発行し直してください。下の出力を見て、値を元の場所から消すか、誤検出なら除外してから、${RETRY}`,
  leak_scan_failed: `下の出力を見て、原因を直してから、${RETRY}`,
  publish_failed: `下の出力と、GitHub のログインと書き込みの権限を確認してから、${RETRY}`,
  worktree_missing: RETRY,
  config_exists:
    "今の設定のファイルを使えるので、このタスクは中止してください。",
  branch_diverged: undefined,
  head_changed: undefined,
  no_result: REWRITE_QUESTION,
  no_requirements: REWRITE,
  no_design: REWRITE,
  conflict_unsupported: undefined,
  conflict_unresolved: undefined,
  review_state_unsafe: undefined,
  sandbox_failed: `下の出力を見て、Docker の準備か囲いの問題を直してから、${RETRY}`,
  services_failed: `下の出力を見て、サービスの設定を直してから、${RETRY}`,
};

/**
 * 失敗したタスクで、人がすることの文を決める。詳細の知らせの帯と `afktory show` が、理由の文の下に出す。
 *
 * 入力待ちのタスクには出さない。することは、カードが言うため。
 *
 * @param item タスクの種別と追加元と状態と、今の実行の失敗の種類。
 * @returns 失敗したタスクでないか、理由の記録がなければ undefined。
 */
export function failureAdviceOf(
  item: DescribedItem & {
    readonly status: WorkItemStatus;
    readonly run:
      { readonly failureKind: FailureKind | null } | null | undefined;
  },
): string | undefined {
  const failureKind = item.run?.failureKind ?? null;
  if (item.status !== "failed" || failureKind === null) return undefined;
  const advice = ADVICE[failureKind];
  switch (advice) {
    // レビューと監査は、人が書いた説明を持たないので、書き直せない。
    case REWRITE:
    case REWRITE_QUESTION:
      return hasDescription(item) ? advice : RETRY;
    // 範囲が決まっているタスクは、分けられない。
    case SPLIT_OR_RAISE_LIMIT:
      return hasDescription(item) && item.kind !== "setup"
        ? advice
        : RAISE_LIMIT;
    default:
      return advice;
  }
}

/**
 * 実装の流れの実行が、何もコミットしなかったときの、失敗の詳細。サーバーが書く英語の固定文である。
 *
 * 画面は、失敗の種類が `no_commits` で、詳細がこの文と同じときだけ、詳細の箱を出さない。
 * 知らせの帯と、入力待ちのカードが、同じことを日本語で言っているため。
 * サーバーの `src/server/domain/run.ts` の `NO_COMMITS_DETAIL` と、同じ文でなければならない(テストが確かめる)。
 * 修正の実行が書く、別の固定文は、情報を持つので、出したままにする。
 */
export const NO_COMMITS_DETAIL = "the agent made no commits";

/**
 * 通らなかった検証の見出しの行。失敗の詳細は、この行で始まり、検証の出力が続く。
 *
 * サーバーの `src/server/application/run-work-item-verify.ts` が詳細に残す形と、同じでなければならない。
 * `runChecks` は、改行のない `check <名前> failed:` だけを書き、`problemText` が、改行と出力をつなぐ。
 * この行は、そのつなぎ方に頼っている。
 * 画面の箱(`failureOutput`)と `afktory show` は、名前を別の行に出すので、詳細の先頭のこの行を省く。
 *
 * @param name 通らなかった検証の名前。
 * @returns 末尾の改行までを含む見出しの行。
 */
export function failedCheckHeader(name: string): string {
  return `check ${name} failed:\n`;
}

/**
 * 直しを始めずに失敗にしたときの、詳細の最初の文の頭。サーバーの `src/server/domain/run.ts` の `FIX_NOT_STARTED_DETAIL_PREFIX` と、同じ文字でなければならない(テストが確かめる)。
 * 画面は、この文で始まる詳細から、この文を省き、問題だけを箱に出す。知らせの帯が、始められなかったことを日本語で言っているため。
 */
export const FIX_NOT_STARTED_DETAIL_PREFIX =
  "the fix was not started because only $";

/**
 * 実行の金額の上限を使い切ったときの、詳細の最初の文の頭。サーバーの `BUDGET_USED_UP_DETAIL_PREFIX` と、同じ文字でなければならない(テストが確かめる)。
 * 画面は、問題が続くときに、この文を省く。
 */
export const BUDGET_USED_UP_DETAIL_PREFIX = "used up the budget of $";

/**
 * ファクトリーが止まった一時停止を、自分で再開する上限を超えて、再開しなかったことを言う文。
 * 通知の題と、詳細の回の下の文が使う。
 */
export const STOP_GAVE_UP_TEXT = "自動では再開しませんでした";

/**
 * 人の判断を待つ一時停止の理由の文。キーは、一時停止の理由の `ci_files_changed`、`requirements_review`、`design_review` である。
 *
 * 一覧の行と詳細と、ブラウザの通知が使う。
 */
export const DECISION_PAUSE_TEXTS = {
  ci_files_changed: "ワークフローの変更を確認してください",
  requirements_review: GATE_DOCUMENT_TEXTS.requirements.waitingText,
  design_review: GATE_DOCUMENT_TEXTS.design.waitingText,
} as const;

/** CI のファイルの変更で止めたタスクを、CLI が言う文と、承認の仕方。CLI を使う人に向けた案内で、CLI から承認する操作はないので、画面を指す。 */
export const PUSH_WAITING_TEXT = "ワークフローの変更の確認を待っています";
export const PUSH_APPROVAL_HINT = "承認は、画面の「承認して進める」で行います";

const PUSH_ALLOWED_OVER_MCP_TEXT = "MCP からワークフローの変更を承認しました。";

/**
 * MCP の入口が CI のファイルの変更の push を許した実行の回に添える行を返す。画面の回と `afktory show` が、同じ文を出す。
 *
 * @param run 実行。`pushAllowedEntry` は、push を許した入口。欄を持たない古いサーバーでは undefined で、行を出さない。
 * @returns 出す行。MCP の入口が許していなければ空。
 */
export function pushAllowedOverMcpLines(run: {
  readonly pushAllowedEntry?: Run["pushAllowedEntry"] | undefined;
}): readonly string[] {
  return run.pushAllowedEntry === "mcp" ? [PUSH_ALLOWED_OVER_MCP_TEXT] : [];
}

/** 人が承認したことを言う文。続きがいつ始まるかの文を、後ろに続ける。 */
export const APPROVED_TEXT = "承認しました。";

/**
 * 人の判断を待つ一時停止を、人が承認した後の、実行の枠を待つだけのときの文。承認した後は、人がすることがない。
 *
 * 承認は、「再開」を押した時刻を書く(承認と同じトランザクション)が、人が再開を押すのではない。
 * 実行の枠が空けば、ファクトリーが自分で続きを始める。
 * ファクトリー全体の理由で始まらない間は、この文ではなく、その理由を言う(`continuationWaitText`)。
 * 一覧の行、詳細の帯、CLI が、同じ文を使う(`pauseText`)。
 */
export const APPROVED_WAITING_TEXT = `${APPROVED_TEXT}実行の枠が空いたら続きを進めます`;

/**
 * 一時停止の理由が、人の判断を待つものかを答える。
 *
 * サーバーの `isDecisionPauseReason`(src/server/domain/run.ts)と同じ答えである。キーは `DECISION_PAUSE_TEXTS` と同じで、テストが確かめる。
 * 人の判断を待つ一時停止には、「再開」を出さない。承認せずに再開しても、また止まるだけであるため。
 *
 * @param reason 実行の一時停止の理由。一時停止していなければ null。
 */
export function isDecisionPauseReason(reason: string | null): boolean {
  return reason !== null && Object.hasOwn(DECISION_PAUSE_TEXTS, reason);
}
