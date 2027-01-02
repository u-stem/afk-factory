import type {
  EntryReplyKind,
  FailureKind,
  PauseReason,
  ReportConfidence,
  Run,
  RunPhase,
  RunResult,
  StartBlocker,
  WorkItemKind,
  WorkItemRunSummary,
  WorkItemSummary,
} from "@/shared/api-types";
import { CAUTION_LABEL } from "@/shared/caution-text";
import {
  blockedByText,
  childrenHoldText,
  type ChildrenProgressField,
  childrenProgressText,
} from "@/shared/children-progress-text";
import {
  CI_FAILED_ROW_TEXT,
  CI_REPAIRING_ROW_TEXT,
} from "@/shared/ci-repair-text";
import { CONFIG_PATH } from "@/shared/config-path";
import { formatReleaseTime } from "@/shared/date-format";
import { formatMinutes } from "@/shared/duration";
import type { FactoryWait, FindingFixWait } from "@/shared/finding-fix-text";
import { STAGE_PARTS } from "@/shared/flow-pattern";
import {
  GATE_DOCUMENT_NAMES,
  GATE_DOCUMENT_TEXTS,
  type GateDocument,
} from "@/shared/gate-document-text";
import {
  USAGE_LIMIT_REACHED_TEXT,
  USAGE_THRESHOLD_WAIT_TEXT,
} from "@/shared/idle-status";
import { ISSUE_CHANGED_ROW_TEXT } from "@/shared/issue-change-text";
import {
  failureLimitPlaceText,
  type LimitStoppedRun,
} from "@/shared/limit-place-text";
import {
  POST_MERGE_WAITING_TEXT,
  postMergeBandText,
  type PostMergeProblemText,
  postMergeTitle,
} from "@/shared/post-merge-text";
import { PULL_REQUEST_CONFLICT_ROW_TEXT } from "@/shared/pull-request-conflict-text";
import type { ChangeRequestWait } from "@/shared/request-entry-text";
import {
  APPROVED_TEXT,
  APPROVED_WAITING_TEXT,
  DECISION_PAUSE_TEXTS,
  FAILURE_TEXTS,
  isDecisionPauseReason,
} from "@/shared/run-failure-text";
import { startAfterText } from "@/shared/start-after-text";
import { STATUS_LABELS } from "@/shared/work-item-labels";
import { workItemRef } from "@/shared/work-item-ref";

/** 実行の段階の表示名。 */
export const PHASE_LABELS = {
  preparing: "準備",
  defining_requirements: "要件",
  designing: "設計",
  implementing: "実装",
  verifying: "検証",
  fixing: "直し",
  publishing: "PR",
  reporting: "報告",
} as const satisfies Record<RunPhase, string>;

/** 調査の流れでの、実行の段階の表示名。実装の段階を「調査」と呼ぶ。ほかは、`PHASE_LABELS` と同じ。 */
const INVESTIGATION_PHASE_LABELS = {
  ...PHASE_LABELS,
  implementing: "調査",
} as const satisfies Record<RunPhase, string>;

/**
 * レビューの流れでの、実行の段階の表示名。読む段階と、コードを動かして確かめる段階を、どちらも「レビュー」と呼ぶ。
 * 動かして確かめる段階は、PR の作者が本人で同じリポジトリのときだけ通るので、段階の並びには出さない。
 */
const REVIEW_PHASE_LABELS = {
  ...PHASE_LABELS,
  implementing: "レビュー",
  verifying: "レビュー",
} as const satisfies Record<RunPhase, string>;

/**
 * 実行が失敗した理由の文。一覧の行と詳細に出す。
 *
 * 文の SSOT は `FAILURE_TEXTS`(通知と共有)。ここで、サーバーの失敗の種類に足りない文があれば、型検査が見つける。
 * 余分な文は、型では見つからない。`run-labels.small.test.ts` が、キーが失敗の種類と過不足なく同じことを確かめる。
 */
export const FAILURE_LABELS = FAILURE_TEXTS satisfies Record<
  FailureKind,
  string
>;

/**
 * 失敗した実行の、理由の文を答える。
 *
 * 失敗の種類の文(`FAILURE_LABELS`)を使う。ただし、要件か設計の段階で止まった、金額か時間の上限の失敗は、その段階で上限に達したと言う。
 * 実行の上限と同じ失敗の種類を使うので、段階を見ないと、どの段階で足りなかったかが伝わらないため。
 * 止めた上限の記録(`limitStop`)があれば、工程の上限か、1回の実行の上限かも言う。記録する前に止まった実行は、今までの文のままにする。
 *
 * @param run 失敗した実行の、失敗の種類と、止まった段階と、止めた上限。
 */
function failureText(
  run: LimitStoppedRun & { readonly failureKind: FailureKind },
): string {
  const document = gateDocumentOf(run.phase);
  if (run.limitStop != null) {
    const { stage, limit, owner } = run.limitStop;
    const { label } = GATE_DOCUMENT_TEXTS[stage];
    const kind = limit === "budget" ? "金額" : "時間";
    return owner === "stage"
      ? `${label}の工程の${kind}の上限に達しました`
      : `${label}の途中で、1回の実行の${kind}の上限に達しました`;
  }
  if (document !== undefined) {
    if (run.failureKind === "budget_exceeded") {
      return GATE_DOCUMENT_TEXTS[document].limitText.budget_exceeded;
    }
    if (run.failureKind === "time_exceeded") {
      return GATE_DOCUMENT_TEXTS[document].limitText.time_exceeded;
    }
  }
  return FAILURE_LABELS[run.failureKind];
}

/**
 * 失敗した実行の、理由の文に、止めた上限を変えられる場所の文を続ける。
 *
 * 詳細の知らせの帯、回の中身、`afktory show` の回の行が使う。一覧の行と通知は、短く保つので、理由だけを言う(`failureText`)。
 *
 * @param run 失敗した実行の、失敗の種類と、止まった段階と、止めた上限。
 * @returns 上限の失敗でなければ、理由の文だけ。
 */
export function failureTextWithPlace(
  run: LimitStoppedRun & { readonly failureKind: FailureKind },
): string {
  return withPlace(failureText(run), run);
}

function withPlace(reason: string, run: LimitStoppedRun): string {
  const place = failureLimitPlaceText(run, gateDocumentOf(run.phase));
  return place === undefined ? reason : `${reason}。${place}`;
}

// 失敗か入力待ちのタスクの、止まった理由。帯では、直しの上限に達したこと(`stop` を渡したとき)と、上限を変えられる場所も言う。
function failedRunText(
  run: WorkItemRunSummary | null,
  surface: "row" | "band",
  stop?: Parameters<typeof fixStopText>[1],
): string | undefined {
  if (run === null || run.failureKind === null) return undefined;
  const failure = { ...run, failureKind: run.failureKind };
  const reason = failureText(failure);
  if (surface === "row") return reason;
  return withPlace(
    stop === undefined ? reason : `${reason}${fixStopText(run, stop)}`,
    failure,
  );
}

// 段階が書く文書。要件と設計のほかの段階なら undefined。
function gateDocumentOf(phase: RunPhase): GateDocument | undefined {
  return GATE_DOCUMENT_NAMES.find((name) =>
    STAGE_PARTS[name].phases.some((part) => part === phase),
  );
}

/**
 * 一時停止の理由の文。出す場所と添えるものは `pauseText` が決める。
 * `factory_stopped` は、サーバーが動いている間に流れだけが終わった実行にも使うので、サーバーが止まったとは書かない。
 * 利用者が止めた一時停止には、文を持たない。止めた本人には、言わなくても分かるため。
 */
const PAUSE_LABELS = {
  factory_stopped: "実行が途切れました",
  usage_limit: "利用の上限に達しました",
  requirements_redo: GATE_DOCUMENT_TEXTS.requirements.redoWaitingText,
  design_redo: GATE_DOCUMENT_TEXTS.design.redoWaitingText,
  mockup_redo: "モックアップの直しを待っています",
  ...DECISION_PAUSE_TEXTS,
} as const satisfies Record<Exclude<PauseReason, "user">, string>;

/**
 * タスクに着手できない理由と、一時停止のタスクを再開できない理由の文。
 *
 * リポジトリの単位の理由(設定のファイルの形、リポジトリを使えないこと)は、設定の画面のリポジトリの行も、同じ文を見出しに使う。
 * 拡張リポジトリの理由のうち、取り込めないことと、中身が正しくないことは、設定の画面の拡張リポジトリの行が、同じ文を見出しに使う。
 * 使ってはいけないこと(`extension_denied`)は、タスクでは1つの文にまとめ、どの理由かは行が言う。
 */
export const START_BLOCKER_LABELS = {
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
} as const satisfies Record<StartBlocker, string>;

/** 実行の結果の表示名。詳細の状況のタブの、回の見出しに出す。 */
export const RUN_RESULT_LABELS = {
  running: "進行中",
  paused: "一時停止",
  succeeded: "成功",
  failed: "失敗",
  canceled: "中止",
} as const satisfies Record<RunResult, string>;

/** 入力待ちの止まりで止まった実行の、結果の表示名。失敗とは呼ばない。 */
const RUN_STOP_LABEL = "中断";

/**
 * 実行が、画面で「中断」と呼ぶ実行か。
 *
 * 入力待ちの止まりで止まった実行は、その後どうなっても(答えた、続けた、変更不要で完了にした、中止した、やり直した)、「中断」と呼ぶ。
 * 呼び名は、実行が何だったか(人の答えを待って止まった)を言うもので、人がその後に何をしたかを言うものではない。
 * 止まりを閉じる操作の違いで呼び名が変わると、同じ実行が、操作のたびに「中断」と「失敗」の間を行き来するため。
 * 止まるのは、実装の流れの実行だけで、結果は失敗のまま残る。結果が失敗でない実行は、止まりを持っても、「中断」とは呼ばない。
 *
 * @param run 実行の結果と、止まった入力待ちの止まり(`inputRequest`)。止まらなかった実行は null。
 */
export function isStopRun(run: Pick<Run, "result" | "inputRequest">): boolean {
  return run.result === "failed" && run.inputRequest !== null;
}

/**
 * 人の判断を待って、一時停止している実行か。タスクの状態(`shownStatusOf`)と同じく、画面は「確認待ち」と呼ぶ。
 *
 * @param run 実行の結果と、一時停止の理由。
 */
export function isConfirmationWait(run: {
  readonly result: RunResult;
  readonly pauseReason?: string | null | undefined;
}): boolean {
  return (
    run.result === "paused" && isDecisionPauseReason(run.pauseReason ?? null)
  );
}

/**
 * 人が要件か設計のやり直しを頼んで終えた実行の、結果の表示名を返す。中止とは呼ばない。
 *
 * 結果の記録は中止のままである。人が、その回の続きを頼まないと決めて、新しい実行が文書を書き直す。
 * 人が中止した実行ではないので、画面は「中止」と呼ばない。
 *
 * @param run 実行の結果と、やり直しを頼んで終えたかの印(`requirementsRedone`、`designRedone`)。
 * @returns 表示名。やり直しを頼んで終えた実行でなければ undefined。
 */
function redoneLabelOf(
  run: Pick<Run, "result" | "requirementsRedone" | "designRedone">,
): string | undefined {
  if (run.result !== "canceled") return undefined;
  if (run.requirementsRedone) {
    return GATE_DOCUMENT_TEXTS.requirements.redoneLabel;
  }
  return run.designRedone ? GATE_DOCUMENT_TEXTS.design.redoneLabel : undefined;
}

/**
 * 実行の結果の表示名を決める。詳細の回の見出しと、作業ログの回の選択肢と、`afktory show` の実行の表に出す。
 *
 * 入力待ちで止まった実行(`isStopRun`)は、結果の記録が失敗のままでも「中断」と呼ぶ。
 * エージェントは、推測せずに質問するために止まるので、失敗と呼ぶと、質問が事故に読めてしまうため。
 * 人が要件か設計のやり直しを頼んで終えた実行は、「要件をやり直し」「設計をやり直し」と呼ぶ。
 * 人の判断を待って一時停止している実行(`isConfirmationWait`)は、「確認待ち」と呼ぶ。
 * ほかは、結果の表示名(`RUN_RESULT_LABELS`)のままにする。
 *
 * @param run 実行の結果と、一時停止の理由と、止まった入力待ちの止まり(`inputRequest`)と、やり直しを頼んで終えたかの印(`requirementsRedone`、`designRedone`)。
 * @returns 表示名。
 */
export function runResultLabelOf(
  run: Pick<
    Run,
    | "result"
    | "pauseReason"
    | "inputRequest"
    | "requirementsRedone"
    | "designRedone"
  >,
): string {
  if (isStopRun(run)) return RUN_STOP_LABEL;
  if (isConfirmationWait(run)) return STATUS_LABELS.in_review;
  return redoneLabelOf(run) ?? RUN_RESULT_LABELS[run.result];
}

/** 修正の実行(確認待ちの PR を、修正依頼で直す実行)を示す短い印。進行中の行の文と、実行を始める前の回に出す。終えた回の印は、終わり方で決まる(`revisionMarkOf`)。 */
export const REVISION_MARK = "修正";

/** 修正の実行が、依頼の中身に返した答えの種類の表示名。依頼の下の答えの見出しと、CLI の見出しに出す。 */
export const REPLY_KIND_LABELS = {
  fix: "修正",
  answer: "回答",
  decline: "見送り",
} as const satisfies Record<EntryReplyKind, string>;

/**
 * 修正の実行の印を、終わり方で決める。回の見出しと、CLI の実行の行に出す。
 *
 * コミットを足さずに成功で終えた実行は、答えの種類の名前で示す(答えだけなら「回答」、直さない中身があれば「見送り」)。
 * ほかは、進行中でも、失敗や中止でも、PR を更新した実行でも、「修正」である。
 *
 * @param run 実行の、コミットを足さずに成功で終えたときの終わり方(`noCommitEnding`)。
 */
export function revisionMarkOf(run: {
  readonly noCommitEnding: "request_answered" | "request_declined" | null;
}): string {
  switch (run.noCommitEnding) {
    case "request_answered":
      return REPLY_KIND_LABELS.answer;
    case "request_declined":
      return REPLY_KIND_LABELS.decline;
    case null:
      return REVISION_MARK;
  }
}

/** 実行を始めていない依頼の回の、結果の位置に出す文。 */
export const REVISION_QUEUED_RESULT = "修正待ち";

/**
 * 確認待ちのタスクの、修正依頼に関わる状態。
 *
 * - `queued`: 実行を始めていない依頼がある
 * - `waiting_auto_run`: 実行を始めていない依頼があるが、自動進行が切れているので、始まらない。人が頼んだ中身を持たない依頼である
 * - `waiting_resolution`: ファクトリーが並べた衝突の解消の依頼が、今は始まらない。頼む操作で、人が頼んだ依頼に替えられる(`changeRequestWaitOf`)
 * - `waiting_review`: ファクトリーが並べた、落ちた CI の修正だけの依頼が、PR のレビューとその指摘の扱いが決まるのを待っている。人の手は要らない
 * - `waiting_finding_off`: レビューの指摘だけの依頼が、設定の「指摘の自動修正」が切れているので、始まらない
 * - `waiting_finding_review_off`: レビューの指摘だけの依頼が、設定の「PR のレビュー」が切れているので、始まらない
 * - `waiting_finding_label`: レビューの指摘だけの依頼が、レビューを頼んだラベルが付いていると確かめられないので、始まらない
 * - `waiting_finding_check`: レビューの指摘だけの依頼が、ラベルの確かめが済むのを待っている。人の手は要らない
 * - `waiting_access`: リポジトリを使えないので、始まらない
 * - `waiting_usage_threshold`: 人が頼んだ中身を持たない依頼が、使用率が新しく着手しない値以上なので、下がるまで始まらない。人の手は要らない
 * - `waiting_usage_limit`: 利用の上限に達しているので、解除されるまで始まらない。人の手は要らない
 * - `waiting_repository`: 同じリポジトリで PR を書く実行が上限(`parallelWrites`)に達しているので、減るまで始まらない。同じ worktree の持ち主の実行が動いているときも、終わるまで始まらない。人の手は要らない
 * - `waiting_pull_request`: 同じ PR で別の実行(書く実行か、レビュー)が動いているか待っているので、その実行が終わるまで始まらない。人の手は要らない
 * - `waiting_docker`: VM を使う実行が上限(`parallelDockerRuns`)に達しているので、減るまで始まらない。人の手は要らない
 * - `waiting_docker_setup`: VM を使う準備が足りないので、人が準備を終えるまで始まらない
 * - `waiting_docker_login`: VM で使う Claude にログインしていないので、人がログインするまで始まらない
 * - `waiting_docker_github`: VM の道具に GitHub の認証が登録されているので、人が消すまで始まらない
 * - `waiting_hold`: 更新の準備のために、新しい作業の開始を止めているので、解けるまで始まらない。人の手は要らない
 * - `waiting_update`: 自動の更新を予約できるので、更新が終わるまで始まらない。人の手は要らない
 * - `failed`: 一番新しい実行が失敗した修正の実行
 */
export type RevisionState =
  | "queued"
  | "waiting_auto_run"
  | "waiting_resolution"
  | "waiting_review"
  | "waiting_finding_off"
  | "waiting_finding_review_off"
  | "waiting_finding_label"
  | "waiting_finding_check"
  | "waiting_access"
  | "waiting_usage_threshold"
  | "waiting_usage_limit"
  | "waiting_repository"
  | "waiting_pull_request"
  | "waiting_docker"
  | "waiting_docker_setup"
  | "waiting_docker_login"
  | "waiting_docker_github"
  | "waiting_hold"
  | "waiting_update"
  | "failed";

// 確認待ちのタスクに付け足す行で、PR の番号の後ろへ添える文。
const REVISION_ROW_TEXTS = {
  queued: REVISION_QUEUED_RESULT,
  waiting_auto_run: REVISION_QUEUED_RESULT,
  waiting_resolution: REVISION_QUEUED_RESULT,
  waiting_review: REVISION_QUEUED_RESULT,
  waiting_finding_off: REVISION_QUEUED_RESULT,
  waiting_finding_review_off: REVISION_QUEUED_RESULT,
  waiting_finding_label: REVISION_QUEUED_RESULT,
  waiting_finding_check: REVISION_QUEUED_RESULT,
  waiting_access: REVISION_QUEUED_RESULT,
  waiting_usage_threshold: REVISION_QUEUED_RESULT,
  waiting_usage_limit: REVISION_QUEUED_RESULT,
  waiting_repository: REVISION_QUEUED_RESULT,
  waiting_pull_request: REVISION_QUEUED_RESULT,
  waiting_docker: REVISION_QUEUED_RESULT,
  waiting_docker_setup: REVISION_QUEUED_RESULT,
  waiting_docker_login: REVISION_QUEUED_RESULT,
  waiting_docker_github: REVISION_QUEUED_RESULT,
  waiting_hold: REVISION_QUEUED_RESULT,
  waiting_update: REVISION_QUEUED_RESULT,
  failed: "修正できませんでした",
} as const satisfies Record<RevisionState, string>;

// 詳細の知らせの帯の文。一覧の行の文より、何が起きるかまで書く。
const REVISION_NOTICE_TEXTS = {
  queued: "実行の枠が空いたら修正を始めます",
  waiting_auto_run:
    "自動進行が無効のためまだ始めません。自動進行を有効にするか、画面から修正依頼か質問を追加すると始めます",
  waiting_resolution: "ファクトリーが並べた衝突の解消は今は始まりません",
  waiting_review:
    "PR のレビューの指摘の扱いが決まるのを待っています。決まると CI の修正を始めます",
  waiting_finding_off:
    "設定の「指摘の自動修正」が無効のためまだ始めません。有効にすると始めます",
  waiting_finding_review_off:
    "設定の「PR のレビュー」が無効のためまだ始めません。有効にすると始めます",
  waiting_finding_label:
    "レビューのラベルが今も付いているか確認できないためまだ始めません。ラベルを付け直すと、もう一度確認して始めます",
  waiting_finding_check:
    "レビューのラベルを確認しています。確認が終わると修正を始めます",
  waiting_access:
    "リポジトリを使えないためまだ始めません。使えるようになると始めます",
  waiting_usage_threshold:
    "使用率が新しく着手しない値に達しているためまだ始めません。下がると始めます",
  waiting_usage_limit:
    "利用の上限に達しているためまだ始めません。解除されると始めます",
  waiting_repository: `${START_BLOCKER_LABELS.repository_busy}。終わると修正を始めます`,
  waiting_pull_request: `${START_BLOCKER_LABELS.pull_request_busy}。終わると修正を始めます`,
  waiting_docker: `${START_BLOCKER_LABELS.docker_busy}。空くと修正を始めます`,
  waiting_docker_setup: `${START_BLOCKER_LABELS.docker_not_ready}。準備ができると修正を始めます`,
  waiting_docker_login: `${START_BLOCKER_LABELS.docker_login_missing}。ログインすると修正を始めます`,
  waiting_docker_github: `${START_BLOCKER_LABELS.docker_github_login}。消すと修正を始めます`,
  waiting_hold: "更新の準備のためまだ始めません。終わると始めます",
  waiting_update:
    "新しいバージョンへの更新を待っているためまだ始めません。更新が終わると始めます",
  failed: "修正できませんでした。PR は依頼の前のままです",
} as const satisfies Record<RevisionState, string>;

/**
 * 実行が修正の実行(確認待ちの PR を、修正依頼で直す実行)か。
 *
 * 修正の実行は、PR を作った実行への参照(`originRunId`)を持つ。
 *
 * @param run 実行。まだ決まっていないときは null か undefined。
 */
export function isRevisionRun(
  run: Pick<WorkItemRunSummary, "originRunId"> | null | undefined,
): boolean {
  return run != null && run.originRunId !== null;
}

/**
 * 修正依頼に関わる状態の、詳細の知らせの帯の文。
 *
 * @param state 確認待ちのタスクの、修正依頼に関わる状態(`revisionStateOf`)。
 */
export function revisionNoticeText(state: RevisionState): string {
  return REVISION_NOTICE_TEXTS[state];
}

/**
 * 確認待ちのタスクの、修正依頼に関わる状態を決める。
 *
 * 実行を始めていない依頼があれば、一番新しい実行の結果によらず `queued` にする。次の依頼がもう並んでいるため。
 * 中止した修正の実行は、何も出さない。利用者が自分でやめたため。
 *
 * @param item タスクの状態と、実行を始めていない依頼があるか。
 *   `changeRequestWait` は、その依頼が待っているもの(`changeRequestWaitOf`)。一覧は、この印を持たない。
 * @param run 一番新しい実行。修正の実行かは、PR を作った実行への参照で決める。
 * @returns 確認待ちでなければ、依頼も失敗もなければ undefined。
 */
export function revisionStateOf(
  item: Pick<WorkItemSummary, "status" | "changeRequestQueued"> & {
    readonly changeRequestWait?: ChangeRequestWait | undefined;
  },
  run: Pick<WorkItemRunSummary, "originRunId" | "result"> | null | undefined,
): RevisionState | undefined {
  if (item.status !== "in_review") return undefined;
  if (item.changeRequestQueued) return queuedStateOf(item.changeRequestWait);
  return isRevisionRun(run) && run?.result === "failed" ? "failed" : undefined;
}

// 並んでいる依頼の状態。始まらずに待っているもの(`changeRequestWaitOf`)があれば、待っているものを言う。
function queuedStateOf(wait: ChangeRequestWait | undefined): RevisionState {
  return wait === undefined ? "queued" : QUEUED_STATES[wait];
}

const QUEUED_STATES = {
  auto_run: "waiting_auto_run",
  resolution: "waiting_resolution",
  review: "waiting_review",
  finding_off: "waiting_finding_off",
  finding_review_off: "waiting_finding_review_off",
  finding_label: "waiting_finding_label",
  finding_label_unverified: "waiting_finding_check",
  repository_unavailable: "waiting_access",
  usage_threshold: "waiting_usage_threshold",
  usage_limited: "waiting_usage_limit",
  repository_busy: "waiting_repository",
  pull_request_busy: "waiting_pull_request",
  docker_busy: "waiting_docker",
  docker_not_ready: "waiting_docker_setup",
  docker_login_missing: "waiting_docker_login",
  docker_github_login: "waiting_docker_github",
  held: "waiting_hold",
  update_pending: "waiting_update",
} as const satisfies Record<ChangeRequestWait, RevisionState>;

/**
 * 並んでいる依頼が、始まらずに待っているものの、詳細の知らせの帯の文。画面の帯と、`afktory show` の「修正依頼」の節が、同じ文を使う。
 *
 * @param wait 待っているもの(`changeRequestWaitOf`)。
 */
export function changeRequestWaitText(wait: ChangeRequestWait): string {
  return revisionNoticeText(queuedStateOf(wait));
}

/**
 * 実行の段階を書く。直しの段階では、何回目かを添える(`直し 1/2`)。数える直しの前(整形だけの直しの間)は、回数を添えない(`直し`)。
 *
 * @param phase 今の段階。
 * @param fixCount 直しに入った回数。
 * @param fixLimit 直しの上限。ファクトリーの状態が読めていなければ undefined で、分母を出さない(`直し 1`)。
 * @param kind タスクの種別。調査なら、実装の段階を「調査」と書く。レビューなら、実装と検証の段階を「レビュー」と書く。省くと、実装の流れの名前で書く。
 * @returns 書いた文字列。
 */
export function phaseText(
  phase: RunPhase,
  fixCount: number,
  fixLimit: number | undefined,
  kind?: WorkItemKind,
): string {
  if (phase !== "fixing") {
    switch (kind) {
      case "investigation":
        return INVESTIGATION_PHASE_LABELS[phase];
      case "review":
        return REVIEW_PHASE_LABELS[phase];
      case "feature":
      case "bug":
      case "chore":
      case "setup":
      case undefined:
        return PHASE_LABELS[phase];
    }
  }
  // 数える直しの前は、回数がない。整形だけの直しは、数えない。
  if (fixCount === 0) return PHASE_LABELS.fixing;
  return fixLimit === undefined
    ? `${PHASE_LABELS.fixing} ${fixCount}`
    : `${PHASE_LABELS.fixing} ${fixCount}/${fixLimit}`;
}

/**
 * 実行が何回目かを書く(`1回目`)。画面の実行の回の見出しと、CLI の表と節が、同じ書き方を使う。
 *
 * @param attempt 同じタスクの何回目の実行か。1 から数える。
 * @returns 書いた文字列。
 */
export function attemptText(attempt: number): string {
  return `${attempt}回目`;
}

// 人が答えた後の入力待ちの文。続きの実行は、実行の枠が空くと、着手の確かめが始める。
const INPUT_QUEUED_ROW = "続きを待っています";

const INPUT_QUEUED_BAND = "実行の枠が空いたら続きを始めます";

/** 続きを止めているファクトリー全体の理由。一覧と詳細の API の `continuationWait` である。値の意味は、サーバーの `ContinuationWait` の定義にある。 */
export type ContinuationWait = NonNullable<WorkItemSummary["continuationWait"]>;

/** 続きを止めているもの。ファクトリー全体の理由か、リポジトリを使えないこと(`repository_denied`)か、VM を使う準備の不足(`docker_unprepared`)。 */
export type ContinuationHold =
  ContinuationWait | "repository_denied" | "docker_unprepared";

/** 続きを待つタスクの文を決めるのに使う欄。欄を持たない古いサーバーと、枠を待つだけのときは、待ちを言わない。 */
type ContinuationWaitField = {
  readonly continuationWait?: ContinuationWait | null | undefined;
};

/** 前のサブタスクを待つサブタスクの文を決めるのに使う欄。止めているタスクの番号。省くか空なら、どのタスクかを言わない。 */
type BlockedByField = {
  readonly blockedBy?: readonly number[] | undefined;
};

/**
 * 続きを待つタスクの、続きを止めているものを決める。
 *
 * リポジトリを使えない間と、VM を使う準備が足りない間は、枠が空いても、更新が終わっても始まらないので、ファクトリー全体の理由より先に答える。
 * 知らせの帯と一覧の行は、着手できない理由を先に言うので、これを使わない。それより後に続きのことを言う、回の下の文と CLI が使う。
 *
 * @param item 着手できない理由と、続きを止めているファクトリー全体の理由。
 * @returns 止めているもの。枠かほかの実行を待つだけなら null。
 */
export function continuationHoldOf(
  item: Pick<WorkItemSummary, "startBlocker"> & ContinuationWaitField,
): ContinuationHold | null {
  switch (item.startBlocker) {
    case "not_found":
    case "owner_outside":
    case "no_push":
    case "archived":
      return "repository_denied";
    case "docker_not_ready":
    case "docker_login_missing":
    case "docker_github_login":
      return "docker_unprepared";
    default:
      return item.continuationWait ?? null;
  }
}

/**
 * 続きを止めているものがある間の文を書く。句点は付けない。
 *
 * 答えた後の入力待ちと、「再開」か承認の後の一時停止に使う。画面の帯、一覧の行、回の下の文、CLI が、同じ文を使う。
 * リポジトリを使えないときと、VM を使う準備が足りないときは、人が直すまで始まらないので、いつ始めるかを言わない。
 *
 * @param wait 止めている理由。
 * @param subject まだ始めないもの。省くと「続き」。
 * @returns 止めている理由と、分かるときは、いつ始めるかを言う文。
 */
export function continuationWaitText(
  wait: ContinuationHold,
  subject = "続き",
): string {
  switch (wait) {
    case "held":
      return `更新の準備のため${subject}はまだ始めません。終わると始めます`;
    case "update_pending":
      return `新しいバージョンへの更新を待っているため${subject}はまだ始めません。更新が終わると始めます`;
    case "usage_limited":
      return `利用の上限に達しているため${subject}はまだ始めません。解除されると始めます`;
    case "repository_denied":
      return `リポジトリを使えないため${subject}はまだ始めません`;
    case "docker_unprepared":
      return `VM を使う準備が足りないため${subject}はまだ始めません`;
  }
}

/**
 * ファクトリーが着手できない理由の文を決める。進まない理由の文(`stallReasonText`)に使う。
 *
 * 着手待ちのタスクと、リポジトリを使えずに再開できない一時停止のタスクと、リポジトリを使えずに続けられない入力待ちのタスクに出す。
 * 続きがファクトリー全体の理由で始まらない間は、ほかの実行との重なりを言わない(`overlapYieldsToWait`)。
 *
 * @param item タスクの状態と、着手できない理由と、続きを止めている理由と、今の実行。
 * @returns 理由の文。着手待ち、一時停止、入力待ちのどれでもないか、理由がなければ undefined。
 */
function startBlockerText(
  item: Pick<WorkItemSummary, "status" | "startBlocker"> &
    Partial<Pick<WorkItemSummary, "run">> &
    BlockedByField &
    ContinuationWaitField,
): string | undefined {
  if (
    (item.status !== "todo" &&
      item.status !== "paused" &&
      item.status !== "awaiting_input") ||
    item.startBlocker === null ||
    overlapYieldsToWait(item)
  ) {
    return undefined;
  }
  const blocked =
    item.startBlocker === "predecessor_unmerged"
      ? blockedByText(item.blockedBy)
      : undefined;
  return blocked ?? START_BLOCKER_LABELS[item.startBlocker];
}

// ほかの実行との重なりより、続きを止めているファクトリー全体の理由を先に言うか。
// 更新を待つ間は、別の実行が動いていて重なりの印が付きやすく、重なりを先に言うと、更新のことが隠れるため。人が解く理由は、今までどおり先に言う。
// 要件か設計のやり直しと、モックアップの直しの帯と行は、ファクトリー全体の理由を言わないので、重なりを言う。
function overlapYieldsToWait(
  item: Pick<WorkItemSummary, "startBlocker"> &
    Partial<Pick<WorkItemSummary, "run">> &
    ContinuationWaitField,
): boolean {
  return (
    item.continuationWait != null &&
    (item.startBlocker === "repository_busy" ||
      item.startBlocker === "pull_request_busy" ||
      item.startBlocker === "docker_busy") &&
    !isRedoWait(item.run?.pauseReason)
  );
}

/**
 * 人が書き直しか直しを頼み、始まるのを待つ一時停止か。
 *
 * どれも、「再開」を押した時刻を持って待つが、人が再開を押したのではない。
 *
 * @param reason 一時停止の理由。
 */
export function isRedoWait(
  reason: PauseReason | null | undefined,
): reason is "requirements_redo" | "design_redo" | "mockup_redo" {
  return (
    reason === "requirements_redo" ||
    reason === "design_redo" ||
    reason === "mockup_redo"
  );
}

// 「再開」を押した後か、承認した後の文。続きを止めているものがある間は、枠のことを言わず、その理由を言う。
function resumeWaitingText(
  approved: boolean,
  wait: ContinuationHold | null | undefined,
): string {
  if (wait == null) {
    return approved ? APPROVED_WAITING_TEXT : "再開を待っています";
  }
  return `${approved ? APPROVED_TEXT : ""}${continuationWaitText(wait)}`;
}

// 一時停止の理由の文を決めるのに使う、実行の項目。
type PauseFields = Pick<
  WorkItemRunSummary,
  "pauseReason" | "resumesAt" | "resumeRequested" | "stopResume"
>;

/**
 * 一時停止の理由の文を決める。進まない理由の文(`stallReasonText`)に使う。
 *
 * 「再開」を押した後は、理由の代わりに、再開を待っていることを出す。
 * 人の判断を待つ一時停止(`isDecisionPauseReason`)は、人が承認すると「再開」を押した時刻が書かれるが、人が再開を押すのではない。
 * 再開とは呼ばず、承認したことと、実行の枠が空いたら続きを進めることを出す(`APPROVED_WAITING_TEXT`)。
 * どちらも、ファクトリー全体の理由で始まらない間は、枠や再開を待つ文の代わりに、その理由を言う(`continuationWaitText`)。
 * ただし、要件か設計のやり直しで足した実行(`requirements_redo`、`design_redo`)と、モックアップの直しを頼んだ実行(`mockup_redo`)は、「再開」を押した時刻を持って始まるが、人が再開を押したのではない。
 * 再開とは呼ばず、書き直しか直しを待っていることを出す。
 * 利用者が止めた一時停止は、「再開」を押すまで文を出さない。止めた本人には、言わなくても分かるため。
 * 利用の上限のときは、解除の時刻を添える(`利用の上限に達しました · 9:05 に解除`)。
 * 「…に再開します」とは書かない。再開は自動進行の設定にもよるので、解除の時刻という事実だけを書く。
 * ファクトリーが止まったことによる一時停止は、ファクトリーが自分で再開するときだけ、そのことを添える(`実行が途切れました · 自動で再開します`)。
 * 再開するかは、自動進行の設定と、自分で再開できる回数と長さの内にあるかで、サーバーが決める(`stopResume`)。
 * 自動進行が切れているときと、上限を超えたときは、利用者が再開するので、理由だけを書く。上限を超えたことは、回の下の文が伝える(`pausedRunHint`)。
 *
 * @param run 実行の一時停止の理由、解除の時刻(ISO 8601)、「再開」を押したか、ファクトリーが自分で再開するか。
 * @param now 今の時刻(エポックからのミリ秒)。解除の時刻が今日かどうかの判断に使う。
 * @param timeZone 時刻を書く時間帯(IANA の名前)。省くと、表示する場所の時間帯。
 * @param wait 続きを止めているもの。枠を待つだけなら null か、省く。
 * @returns 理由の文。一時停止の理由がないか、利用者が止めて「再開」をまだ押していなければ undefined。
 */
export function pauseText(
  run: PauseFields,
  now: number,
  timeZone?: string,
  wait?: ContinuationHold | null,
): string | undefined {
  if (run.pauseReason === null) return undefined;
  if (isRedoWait(run.pauseReason)) {
    return PAUSE_LABELS[run.pauseReason];
  }
  if (run.resumeRequested) {
    return resumeWaitingText(isDecisionPauseReason(run.pauseReason), wait);
  }
  if (run.pauseReason === "user") return undefined;
  const reason = PAUSE_LABELS[run.pauseReason];
  if (
    run.pauseReason === "factory_stopped" &&
    run.stopResume === "will_resume"
  ) {
    return `${reason} · 自動で再開します`;
  }
  return run.resumesAt === null
    ? reason
    : `${reason} · ${formatReleaseTime(new Date(run.resumesAt), new Date(now), timeZone)} に解除`;
}

/** 進行中のタスクの、段階の文と、経った時間を数え始める時刻。経った時間は、描くときに今の時刻から出す。 */
export type RunProgressNote = {
  /** 修正の実行か。そうなら、段階の前に「修正」を添える。 */
  readonly revision: boolean;
  readonly phase: string;
  /** 経った時間を数え始める時刻(エポックからのミリ秒)。始めた時刻に、一時停止していた時間を足したもの。 */
  readonly activeSinceMs: number;
};

/**
 * 進行中のタスクの、段階と経った時間を決める。詳細の見出しの上と、CLI に出す(`実装 · 12分`)。
 * 修正の実行では、段階の前に「修正」を添える(`修正 · 実装 · 12分`)。
 *
 * @param item タスクの状態と、今の実行の要約。
 * @param fixLimit 直しの上限。ファクトリーの状態が読めていなければ undefined で、直しの分母を出さない。
 * @returns 段階の文と、経った時間を数え始める時刻。進行中でないか、実行がなければ undefined。
 */
export function progressNoteOf(
  item: Pick<WorkItemSummary, "status" | "run"> & {
    readonly kind?: WorkItemKind;
  },
  fixLimit: number | undefined,
): RunProgressNote | undefined {
  const { run } = item;
  if (item.status !== "running" || run === null) return undefined;
  return {
    revision: isRevisionRun(run),
    phase: phaseText(run.phase, run.fixCount, fixLimit, item.kind),
    activeSinceMs: Date.parse(run.startedAt) + run.pausedMs,
  };
}

/**
 * 着手する前に、元の Issue が閉じられて、ファクトリーが中止にしたタスクの、理由の文。
 * 詳細の知らせの帯(`stallBandTextOf`)と、`afktory show` の「状態」の下に出す。
 */
export const ISSUE_CLOSED_CANCEL_TEXT = "Issue が閉じられたので中止しました。";

/**
 * 着手する前に、レビューの対象の PR が閉じられて、ファクトリーが中止にしたタスクの、理由の文。
 * 置き場所は `ISSUE_CLOSED_CANCEL_TEXT` と同じである。
 */
export const PR_CLOSED_CANCEL_TEXT = "PR が閉じられたので中止しました。";

/**
 * 新しいレビューのタスクが同じ PR をレビューしていて、ファクトリーが中止にしたタスクの、理由の文。
 * 置き場所は `ISSUE_CLOSED_CANCEL_TEXT` と同じである。
 */
export const PR_TAKEN_CANCEL_TEXT =
  "新しいタスクがこの PR をレビューしているので中止しました。";

/**
 * 中止のタスクの、ファクトリーが決めた理由。詳細の API が返す(`cancelReason`)。一覧の行は持たない。
 * `issue_closed` は、着手する前に、元の Issue が閉じられたこと。`pr_closed` は、着手する前に、レビューの対象の PR が閉じられたこと。`pr_taken` は、新しいタスクが同じ PR をレビューしていること。ほかの中止(利用者の中止、ファクトリーが作った PR を閉じた中止)と、中止でないタスクは、null か省く。
 */
export type CancelReasonField = {
  readonly cancelReason?:
    "issue_closed" | "pr_closed" | "pr_taken" | null | undefined;
};

/**
 * 直しをめぐる、入力待ちの帯の事実。詳細の知らせの帯だけが読む。
 *
 * - `fixLimit`: 直しの上限。ファクトリーの状態から取る。読めていなければ、省くか undefined
 * - `fixNotStarted`: 残りの金額が足りず、直しを始めずに止まったか。開いた止まりの事実から取る。省けば false
 */
export type FixStopField = {
  readonly fixLimit?: number | undefined;
  readonly fixNotStarted?: boolean | undefined;
};

// 直しの回を通る失敗の種類。止まった理由の文の後ろに、直しをめぐる文を足す。
const FIX_ROUND_KINDS: ReadonlySet<FailureKind | null> = new Set([
  "checks_failed",
  "missing_trailer",
]);

/**
 * 直しをめぐる止まりで、理由の文の後ろに足す文を決める。
 *
 * 検証が通らなかったか、コミットの署名が欠けたまま止まった実行だけが、足す。
 * - 残りの金額が足りず、直しを始めなかった止まり: 「残りの金額が足りず直しを始められませんでした」
 * - 直した回数が上限に達した止まり: 「直しの上限（2回）に達しました」。回数は、数える直しの回数である(整形だけの直しは数えない)
 *
 * 前の文を先に決める。両方に当たることはない(直しを始めるかは、上限を見た後に、金額を見るため)。
 * 上限が読めていないときは、2つ目は足さない。一覧の行と通知は、短い理由の文のままである。
 *
 * @param run 止まった実行の失敗の種類と、直した回数。
 * @param stop 直しの上限と、直しを始めなかったか。
 * @returns 理由の文に続ける文(「。」から始まる)。足さないときは空の文字列。
 */
function fixStopText(
  run: Pick<WorkItemRunSummary, "failureKind" | "fixCount">,
  stop: FixStopField,
): string {
  if (!FIX_ROUND_KINDS.has(run.failureKind)) return "";
  if (stop.fixNotStarted === true) {
    return "。残りの金額が足りず直しを始められませんでした";
  }
  if (stop.fixLimit === undefined || run.fixCount < stop.fixLimit) return "";
  return `。直しの上限（${stop.fixLimit}回）に達しました`;
}

/**
 * マージのコミットの CI を待つタスクの、人に知らせる問題。一覧の行と詳細が持つ。
 * `ci_failed` は CI の失敗、`ci_pending` は終わらないまま長さが過ぎたこと。待っている間と、待つタスクでないタスクは、null か省く。
 */
export type PostMergeProblemField = {
  readonly postMergeProblem?: PostMergeProblemText | null | undefined;
  /** リポジトリを外したので、CI を見張っていないか。詳細だけが持ち、帯の文を変える。省くと、見張っているとする。 */
  readonly postMergeUnwatched?: boolean | undefined;
};

/**
 * 入力待ちから「変更不要で完了にする」で完了にしたタスクの、理由の文。
 * 詳細の知らせの帯(`doneReasonText`)と、`afktory show` の「状態」の下に出す。
 */
export const NO_CHANGE_DONE_TEXT = "変更不要として完了にしました。";

/** MCP から「変更不要で完了にする」を呼んで完了にしたタスクの、理由の文。置き場所は `NO_CHANGE_DONE_TEXT` と同じである。 */
export const NO_CHANGE_OVER_MCP_DONE_TEXT =
  "MCP から変更不要で完了にしました。";

/**
 * MCP から結果を確認して完了にしたタスクの、理由の文。画面から確認したタスクには、理由の文を出さない。
 * 置き場所は `NO_CHANGE_DONE_TEXT` と同じである。
 */
export const CONFIRMED_OVER_MCP_DONE_TEXT =
  "MCP から結果を確認して完了にしました。";

/**
 * レビューの対象の PR がマージされて、ファクトリーが完了にしたタスクの、理由の文。
 * 置き場所は `NO_CHANGE_DONE_TEXT` と同じである。
 */
export const PR_MERGED_DONE_TEXT = "PR がマージされたので完了にしました。";

/**
 * レビューの対象の PR がマージされずに閉じられて、ファクトリーが完了にしたタスクの、理由の文。
 * 置き場所は `NO_CHANGE_DONE_TEXT` と同じである。
 */
export const PR_CLOSED_DONE_TEXT = "PR が閉じられたので完了にしました。";

/**
 * レビューが何も見つけず、GitHub に書き終えて、ファクトリーが完了にしたタスクの、理由の文。
 * 置き場所は `NO_CHANGE_DONE_TEXT` と同じである。
 */
export const REVIEW_CLEAN_DONE_TEXT = "指摘がなかったので完了にしました。";

/** 直しが軽かったので、再レビューを省いて、ファクトリーが完了にしたレビューのタスクの文。条件は、サーバーの `canSkipFixRereview` が決める。 */
export const REVIEW_NITS_FIXED_DONE_TEXT =
  "軽い直しだけだったので、直した後の再レビューを省いて完了にしました。";

/**
 * 「問題なし」の監査を、ファクトリーが完了にしたタスクの、理由の文。人が完了にしたのではないことを言う。
 * 置き場所は `NO_CHANGE_DONE_TEXT` と同じである。
 */
export const AUDIT_CLEAN_DONE_TEXT =
  "問題なしだったので、ファクトリーが完了にしました。";

/**
 * 指摘をすべて記録して、ファクトリーが完了にした監査のタスクの、理由の文。人が完了にしたのではないことと、指摘が残っていることを言う。
 * 置き場所は `NO_CHANGE_DONE_TEXT` と同じである。
 */
export const AUDIT_RECORDED_DONE_TEXT =
  "見つかった問題を記録して、ファクトリーが完了にしました。";

/**
 * 変更不要で完了にしたタスクが、元の Issue から足したものであるときに、理由の文へ添える文。Issue の扱いで、4つに言い分ける(`doneReasonText`)。
 * 人が閉じないと選んだときは、人が閉じるまで開いたままであることを伝える。
 */
export const ISSUE_LEFT_OPEN_TEXT = "元の Issue は開いたままです。";

/** 閉じる予定で、まだ済んでいないときに、理由の文へ添える文。 */
export const ISSUE_CLOSING_TEXT = "元の Issue をこれから閉じます。";

/** 閉じたときに、理由の文へ添える文。すでに閉じていたことを読んだときも、これである。 */
export const ISSUE_CLOSED_TEXT = "元の Issue も閉じました。";

/** 期限を過ぎて、閉じられなかったときに、理由の文へ添える文。人が、GitHub で閉じる。 */
export const ISSUE_NOT_CLOSED_TEXT =
  "元の Issue は閉じられませんでした。GitHub で閉じてください。";

// 元の Issue の扱いごとの、2文目。
const ISSUE_CLOSE_TEXTS = {
  keep_open: ISSUE_LEFT_OPEN_TEXT,
  pending: ISSUE_CLOSING_TEXT,
  closed: ISSUE_CLOSED_TEXT,
  failed: ISSUE_NOT_CLOSED_TEXT,
} as const satisfies Record<IssueClose, string>;

/**
 * 完了のタスクの、人の選びか、ファクトリーが決めた理由。詳細の API が返す(`doneReason`)。一覧の行は持たない。
 * `no_change_needed` は、入力待ちから、変更不要で完了にしたこと。
 * `no_change_needed_over_mcp` と `confirmed_over_mcp` は、変更不要の完了と、結果の確認を、MCP の入口から行ったこと。
 * `pr_merged` と `pr_closed` は、レビューの対象の PR がマージされたか、マージされずに閉じられて、ファクトリーが完了にしたこと。
 * `review_clean` は、レビューが何も見つけず、GitHub に書き終えて、ファクトリーが完了にしたこと。
 * `review_nits_fixed` は、直しが軽かったので、再レビューを省いて、ファクトリーが完了にしたこと。
 * `audit_clean` は、監査が「問題なし」で、確認待ちを通さずに、ファクトリーが完了にしたこと。
 * `audit_recorded` は、監査の指摘をすべて記録して、確認待ちを通さずに、ファクトリーが完了にしたこと。
 * ほかの完了(ファクトリーが作った PR のマージ、人による調査の確認)と、完了でないタスクは、null か省く。
 * `issueClose` は、変更不要で完了にしたタスクの、元の Issue の扱い。元が Issue でないタスクは、null か省く。
 */
export type DoneReasonField = {
  readonly doneReason?:
    | "no_change_needed"
    | "no_change_needed_over_mcp"
    | "confirmed_over_mcp"
    | "pr_merged"
    | "pr_closed"
    | "review_clean"
    | "review_nits_fixed"
    | "audit_clean"
    | "audit_recorded"
    | null
    | undefined;
  readonly issueClose?: IssueClose | null | undefined;
};

/** 変更不要で完了にしたタスクの、元の Issue の扱い。人が閉じないと選んだ、閉じる予定、閉じた、閉じられなかった。 */
type IssueClose = "keep_open" | "pending" | "closed" | "failed";

// 理由の文に、元の Issue の扱いを言う2文目を添える。元が Issue でなければ、添えない。
function withIssueClose(
  text: string,
  issueClose: IssueClose | null | undefined,
): string {
  return issueClose === null || issueClose === undefined
    ? text
    : `${text}${ISSUE_CLOSE_TEXTS[issueClose]}`;
}

/**
 * 完了にしたタスクの、理由の文を決める。詳細の知らせの帯と、`afktory show` の「状態」の下に出す。
 *
 * MCP の入口から変更不要で完了にしたか、結果を確認して完了にしたタスクは、MCP からであることを言う。
 * レビューの対象の PR が終わって完了にしたタスクは、PR がマージされたか、閉じられたかを言う(`PR_MERGED_DONE_TEXT`、`PR_CLOSED_DONE_TEXT`)。
 * レビューが何も見つけず、ファクトリーが完了にしたタスクは、指摘がなかったことを言う(`REVIEW_CLEAN_DONE_TEXT`)。
 * 直しが軽かったので再レビューを省いて、ファクトリーが完了にしたタスクは、そのことを言う(`REVIEW_NITS_FIXED_DONE_TEXT`)。
 * 「問題なし」の監査を、ファクトリーが完了にしたタスクは、人が完了にしたのではないことを言う(`AUDIT_CLEAN_DONE_TEXT`)。
 * 指摘をすべて記録して、ファクトリーが完了にした監査のタスクは、そのことを言う(`AUDIT_RECORDED_DONE_TEXT`)。
 * 元が GitHub の Issue なら、元の Issue の扱い(`issueClose`)を言う2文目を添える。人が閉じないと選んだときは、開いたままであること。閉じる予定のときは、これから閉じること。
 * 閉じたとき(すでに閉じていたときを含む)は、閉じたこと。期限を過ぎて閉じられなかったときは、GitHub で閉じること。
 * 進まない理由ではないので、`stallReasonText` には入れない。一覧の行と、人の出番を決める `hasStallReason` に、完了のタスクを当てないため。
 *
 * @param item タスクの状態、完了の理由、元の Issue の扱い。
 * @returns 理由の文。理由を持つ完了のタスクでなければ undefined。
 */
export function doneReasonText(
  item: Pick<WorkItemSummary, "status"> & DoneReasonField,
): string | undefined {
  if (item.status !== "done") return undefined;
  switch (item.doneReason) {
    case "pr_merged":
      return PR_MERGED_DONE_TEXT;
    case "pr_closed":
      return PR_CLOSED_DONE_TEXT;
    case "review_clean":
      return REVIEW_CLEAN_DONE_TEXT;
    case "review_nits_fixed":
      return REVIEW_NITS_FIXED_DONE_TEXT;
    case "audit_clean":
      return AUDIT_CLEAN_DONE_TEXT;
    case "audit_recorded":
      return AUDIT_RECORDED_DONE_TEXT;
    case "no_change_needed":
      return withIssueClose(NO_CHANGE_DONE_TEXT, item.issueClose);
    case "no_change_needed_over_mcp":
      return withIssueClose(NO_CHANGE_OVER_MCP_DONE_TEXT, item.issueClose);
    case "confirmed_over_mcp":
      return CONFIRMED_OVER_MCP_DONE_TEXT;
    case null:
    case undefined:
      return undefined;
  }
}

/** MCP の入口が、マージの後に残った元の Issue を閉じると選んだことの文。置き場所は `doneReasonText` と同じである。 */
export const ISSUE_CLOSE_OVER_MCP_TEXT =
  "MCP から元の Issue を閉じるよう依頼しました。";

// MCP の入口が、マージの後に残った元の Issue を開いたまま残すと選んだことの文。
const ISSUE_KEPT_OVER_MCP_TEXT =
  "MCP から元の Issue を開いたまま残すと決めました。";

const ISSUE_DECIDED_TEXTS = {
  close: ISSUE_CLOSE_OVER_MCP_TEXT,
  keep: ISSUE_KEPT_OVER_MCP_TEXT,
} as const satisfies Record<IssueDecision, string>;

/** マージの後に残った元の Issue について、MCP の入口が選んだこと。選んでいないタスクは、null か省く。詳細の API が返す。 */
export type IssueDecidedField = {
  readonly issueDecidedOverMcp?: IssueDecision | null | undefined;
};

type IssueDecision = "close" | "keep";

/**
 * MCP の入口が、残った元の Issue の扱いを選んだ、完了のタスクの文を決める。置き場所は `doneReasonText` と同じである。
 *
 * 完了の理由の文があるタスクには、出さない。
 *
 * @param item タスクの状態、完了の理由、MCP の入口が選んだこと。
 * @returns 文。出すものがなければ undefined。
 */
export function issueDecidedText(
  item: Pick<WorkItemSummary, "status"> & DoneReasonField & IssueDecidedField,
): string | undefined {
  const { issueDecidedOverMcp: decided } = item;
  if (item.status !== "done" || decided === null || decided === undefined) {
    return undefined;
  }
  return doneReasonText(item) === undefined
    ? ISSUE_DECIDED_TEXTS[decided]
    : undefined;
}

/**
 * 指摘への返信を受けて、レビューのタスクが、再レビューを待っているときの文。
 * 置き場所は `doneReasonText` と同じである。
 */
export const REREVIEW_REPLY_PENDING_TEXT =
  "指摘への返信を受けてもう一度レビューします。";

/**
 * ラベルが付け直されて、レビューのタスクが、再レビューを待っているときの文。
 * 置き場所は `doneReasonText` と同じである。
 */
export const REREVIEW_RELABEL_PENDING_TEXT =
  "ラベルが付け直されたのでもう一度レビューします。";

/**
 * 渡した指摘を直す修正が push されて、レビューのタスクが、再レビューを待っているときの文。
 * 置き場所は `doneReasonText` と同じである。
 */
export const REREVIEW_FIX_PENDING_TEXT =
  "指摘を直す修正が push されたのでもう一度レビューします。";

/**
 * 着手待ちのレビューのタスクが、再レビューを待っているときの、きっかけ。詳細の API が返す(`rereviewPending`)。一覧の行は持たない。
 * `reply` は指摘への返信、`relabel` はラベルの付け直し、`fix` は指摘を直す修正の push。待っていないタスクは、null か省く。
 */
export type RereviewPendingField = {
  readonly rereviewPending?: "reply" | "relabel" | "fix" | null | undefined;
  /** 確認待ちのタスクに、実行の間に受けたラベルの付け直しが残り、投稿が片づくのを待っているか。 */
  readonly relabelKept?: boolean | undefined;
  /** 確認待ちのレビューのタスクが、指摘の修正かその後の再レビューを待っているときの、待っているもの。 */
  readonly findingFixWait?: FindingFixWait | null | undefined;
};

// 確認待ちのレビューのタスクが、指摘の修正かその後の再レビューを待っているときの、タスクに付け足す行の文。人の出番でないことと、何を待っているかを、短く言う。
const FINDING_FIX_WAIT_ROW_TEXTS = {
  handoff_pending: "指摘を修正に渡すのを待っています",
  fix_queued: "指摘の修正を待っています",
  fix_update_hold: "指摘の修正を待っています",
  fix_update_pending: "指摘の修正を待っています",
  fix_usage_threshold: USAGE_THRESHOLD_WAIT_TEXT,
  fix_usage_limit: USAGE_LIMIT_REACHED_TEXT,
  fix_running: "指摘を直しています",
  rereview_pending: "再レビューを待っています",
} as const satisfies Record<FindingFixWait, string>;

function originFixWaitText(origin: number): string {
  return `${workItemRef(origin)} の修正を待っています`;
}

// 待っている相手の元のタスクが分かるときの、同じ行の文。相手の番号を入れて、どのタスクを待っているかを言う。
// 使用率と利用の上限の待ちは、ファクトリー全体の待ちなので、相手を言わない。再レビューの待ちは、レビューのタスク自身の待ちなので、相手を言わない。
// 更新の待ちは短いので、行の文は替えず、枠の待ちと同じにする。更新を待つことは、詳細の知らせの帯が言う。
const FINDING_FIX_WAIT_ORIGIN_ROW_TEXTS = {
  handoff_pending: (origin) =>
    `指摘を ${workItemRef(origin)} の修正に渡すのを待っています`,
  fix_queued: originFixWaitText,
  fix_update_hold: originFixWaitText,
  fix_update_pending: originFixWaitText,
  fix_running: (origin) => `${workItemRef(origin)} で指摘を直しています`,
} as const satisfies Partial<
  Record<FindingFixWait, (origin: number) => string>
>;

// 相手の番号を入れる待ちか。待ちの名前は、表のキーだけに書く。
function isOriginRowWait(
  wait: FindingFixWait,
): wait is keyof typeof FINDING_FIX_WAIT_ORIGIN_ROW_TEXTS {
  return Object.hasOwn(FINDING_FIX_WAIT_ORIGIN_ROW_TEXTS, wait);
}

// 指摘の修正かその後の再レビューを待つ行の文。相手が分かり、相手を言う待ちなら、相手の番号を入れる。
function findingFixWaitRowText(
  wait: FindingFixWait,
  origin: { readonly number: number } | null | undefined,
): string {
  if (origin != null && isOriginRowWait(wait)) {
    return FINDING_FIX_WAIT_ORIGIN_ROW_TEXTS[wait](origin.number);
  }
  return FINDING_FIX_WAIT_ROW_TEXTS[wait];
}

function reviewWaitText(review: number): string {
  return `${workItemRef(review)} のレビューを待っています`;
}

function handoffWaitText(review: number): string {
  return `${workItemRef(review)} の指摘を修正に渡すのを待っています`;
}

function rereviewWaitText(review: number): string {
  return `${workItemRef(review)} の再レビューを待っています`;
}

// PR の確認待ちのタスクが、ファクトリーが進めるのを待っているときの、PR の番号の後ろに添える文。
// 修正依頼を待つときの文は、並んでいる依頼の文(`REVISION_ROW_TEXTS`)で、CI の失敗の扱いを待つときの文は `CI_REPAIRING_ROW_TEXT` である(`factoryWaitRowText`)。
// レビューのタスクの行と言い回しをそろえ、番号は、レビューのタスクのものを言う。
// 指摘の修正の段階は、このタスク自身の修正なので、番号を言わない。
const REVIEW_WAIT_ROW_TEXTS = {
  reviewing: (review) => `${workItemRef(review)} でレビューしています`,
  review_queued: reviewWaitText,
  handoff_pending: handoffWaitText,
  fix_queued: () => FINDING_FIX_WAIT_ROW_TEXTS.fix_queued,
  fix_update_hold: () => FINDING_FIX_WAIT_ROW_TEXTS.fix_update_hold,
  fix_update_pending: () => FINDING_FIX_WAIT_ROW_TEXTS.fix_update_pending,
  fix_usage_threshold: () => FINDING_FIX_WAIT_ROW_TEXTS.fix_usage_threshold,
  fix_usage_limit: () => FINDING_FIX_WAIT_ROW_TEXTS.fix_usage_limit,
  fix_running: () => FINDING_FIX_WAIT_ROW_TEXTS.fix_running,
  rereview_pending: rereviewWaitText,
  rereview_undecided: rereviewWaitText,
  handoff_undecided: handoffWaitText,
  review_blocked: reviewWaitText,
  review_paused: (review) =>
    `${workItemRef(review)} のレビューの再開を待っています`,
  review_awaiting_input: (review) =>
    `${workItemRef(review)} のレビューの続きを待っています`,
  review_post_pending: (review) =>
    `${workItemRef(review)} のレビューの投稿を待っています`,
} as const satisfies Record<
  Exclude<FactoryWait["reason"], "change_request_queued" | "ci_repairing">,
  (review: number) => string
>;

function factoryWaitRowText(wait: FactoryWait): string {
  if (wait.reason === "ci_repairing") return CI_REPAIRING_ROW_TEXT;
  return wait.reviewNumber === null
    ? REVISION_ROW_TEXTS.queued
    : REVIEW_WAIT_ROW_TEXTS[wait.reason](wait.reviewNumber);
}

// 指摘の修正が始まるのを待っているか、動いている理由。並んでいる依頼は、その修正である。
function isFindingFixReason(reason: FactoryWait["reason"]): boolean {
  return (
    reason === "fix_queued" ||
    reason === "fix_update_hold" ||
    reason === "fix_update_pending" ||
    reason === "fix_usage_threshold" ||
    reason === "fix_usage_limit" ||
    reason === "fix_running"
  );
}

// 同じ待ちの、詳細の知らせの帯の文。再レビューを待つ文は、着手待ちのレビューと同じ文である(`REREVIEW_FIX_PENDING_TEXT`)。
const FINDING_FIX_WAIT_NOTICE_TEXTS = {
  handoff_pending: "指摘を元のタスクの修正に渡すのを待っています。",
  fix_queued: "指摘を直す修正を、実行の枠が空いたら始めます。",
  fix_update_hold:
    "更新の準備のため指摘を直す修正はまだ始めません。終わると始めます。",
  fix_update_pending:
    "新しいバージョンへの更新を待っているため指摘を直す修正はまだ始めません。更新が終わると始めます。",
  fix_usage_threshold: `${USAGE_THRESHOLD_WAIT_TEXT}。指摘を直す修正は、そのあとで始めます。`,
  fix_usage_limit: `${USAGE_LIMIT_REACHED_TEXT}。指摘を直す修正は、解けたら始めます。`,
  fix_running: "指摘を直す修正を実行しています。",
  rereview_pending: REREVIEW_FIX_PENDING_TEXT,
} as const satisfies Record<FindingFixWait, string>;

/**
 * 確認待ちのレビューのタスクに、実行の間に受けたラベルの付け直しが残っているときの文。
 * レビューの投稿が片づいたら、再レビューを始めることを言う。置き場所は `doneReasonText` と同じである。
 */
export const REREVIEW_KEPT_TEXT =
  "ラベルが付け直されました。レビューの投稿が終わったら、もう一度レビューします。";

/**
 * 着手待ちのレビューのタスクが、再レビューを待っていることを伝える文を決める。詳細の知らせの帯と、`afktory show` の「状態」の下に出す。
 *
 * 進まない理由ではないので、`stallReasonText` には入れない。待ち始めたタスクは、実行の枠が空けば、ひとりでに始まる。
 * 着手できない理由(`startBlocker`)があるときは、その理由を先に出すので、この文は出さない。
 * 確認待ちのタスクは、指摘の修正かその後の再レビューを待っているときは、その文を出す。待っていなくて、付け直しが残っていて、投稿が片づくのを待っているときは、その文を出す(`REREVIEW_KEPT_TEXT`)。
 *
 * @param item タスクの状態、再レビューを待っているきっかけ、付け直しが残っているか、指摘の修正を待っているか、着手できない理由。
 * @returns 文。着手待ちと確認待ちのどちらでもないとき、再レビューを待っていないとき、着手できないときは undefined。
 */
export function rereviewPendingText(
  item: Pick<WorkItemSummary, "status" | "startBlocker"> & RereviewPendingField,
): string | undefined {
  if (item.status === "reported") {
    if (item.findingFixWait != null) {
      return FINDING_FIX_WAIT_NOTICE_TEXTS[item.findingFixWait];
    }
    return item.relabelKept === true ? REREVIEW_KEPT_TEXT : undefined;
  }
  if (item.status !== "todo" || startBlockerText(item) !== undefined) {
    return undefined;
  }
  switch (item.rereviewPending) {
    case "reply":
      return REREVIEW_REPLY_PENDING_TEXT;
    case "relabel":
      return REREVIEW_RELABEL_PENDING_TEXT;
    case "fix":
      return REREVIEW_FIX_PENDING_TEXT;
    case null:
    case undefined:
      return undefined;
  }
}

// 入力待ちのタスクの文が、何を言うか。リポジトリを使えない理由が先、次に、答えた後の続きの待ち、次に、止まった実行の理由。
// 文を決める関数(`stallReasonText`)と、帯が止まった理由を言うかの答え(`bandShowsStopReason`)が、同じ決め方を使う。
function awaitingInputPart(
  item: Pick<
    WorkItemSummary,
    "status" | "run" | "startBlocker" | "inputState"
  > &
    ContinuationWaitField,
): "blocked" | "queued" | "reason" | "none" {
  if (startBlockerText(item) !== undefined) return "blocked";
  if (item.inputState === "queued") return "queued";
  return item.run === null || item.run.failureKind === null ? "none" : "reason";
}

/**
 * 詳細の知らせの帯が、入力待ちの止まった理由を言っているか。
 *
 * リポジトリを使えない理由と、人が答えた後の続きの待ちが、帯を占めているときは、言っていない。
 * 失敗の詳細にある、ファクトリーの最初の文(`failureOutput`)を省いてよいかの決めに使う。帯が言うときだけ、同じことを詳細で重ねない。
 *
 * @param item タスクの状態、今の実行の要約、着手できない理由、入力待ちの止まりの状態。
 * @returns 入力待ちで、帯が止まった理由(と、直しをめぐる文)を言っていれば true。
 */
export function bandShowsStopReason(
  item: Pick<
    WorkItemSummary,
    "status" | "run" | "startBlocker" | "inputState"
  > &
    ContinuationWaitField,
): boolean {
  return (
    item.status === "awaiting_input" && awaitingInputPart(item) === "reason"
  );
}

/**
 * 人が答えた後の入力待ちの文を書く。句点は付けない。
 *
 * 続きを止めているものがある間は、どの場所でも、その理由を言う。
 * 画面の帯は、文末の句点を付けずに書く。`afktory show` は、1行の文として出すので、呼ぶ側が句点を足す。
 *
 * @param wait 続きを止めているもの。枠を待つだけなら null か undefined。
 * @param surface 文を出す場所。`afktory show` の「入力」の節は、詳細の帯と同じ文を使う。
 */
export function inputQueuedText(
  wait: ContinuationHold | null | undefined,
  surface: "row" | "band",
): string {
  if (wait != null) return continuationWaitText(wait);
  return surface === "band" ? INPUT_QUEUED_BAND : INPUT_QUEUED_ROW;
}

/**
 * タスクが進まない理由の文を決める。一覧の行の題の下と、詳細の知らせの帯に出す。
 *
 * 失敗は失敗の理由、入力待ちは止まった実行の失敗の種類、着手待ちは着手できない理由、一時停止は一時停止の理由である。
 * 中止は、ファクトリーが決めた理由があるときだけ、その文である(`ISSUE_CLOSED_CANCEL_TEXT`)。利用者が中止したタスクは、本人が分かっているので、文を持たない。
 * 入力待ちは、人が答えた後は、続きの枠を待っていることを言う。一覧の行は「続きを待っています」、詳細の帯は「実行の枠が空いたら続きを始めます」と書く(`surface`)。
 * 答えた後の入力待ちと、「再開」か承認の後の一時停止は、ファクトリー全体の理由で始まらない間、どちらの場所でも、その理由を言う(`continuationWaitText`)。ほかの実行との重なりより先に言う。
 * 入力待ちの帯だけは、直しの上限に達していれば、そのことを理由の文に続ける(`fixStopText`)。一覧の行と通知は、短いままである。
 * 一時停止と入力待ちでも、リポジトリを使えずに再開か続きができなければ、その理由を先に出す。それぞれの理由より、進まない理由として強いため。
 * 利用者が止めた一時停止は、「再開」を押すまで理由を出さない(`pauseText`)。
 *
 * @param item タスクの状態、今の実行の要約、着手できない理由、入力待ちの止まりの状態、直しの上限(帯だけが読む)。
 * @param now 今の時刻(エポックからのミリ秒)。一時停止の解除の時刻を書くのに使う。
 * @param timeZone 時刻を書く時間帯(IANA の名前)。省くと、表示する場所の時間帯。
 * @param surface 文を出す場所。入力待ちの文だけが、場所で変わる。省くと、一覧の行。
 * @returns 理由の文。失敗、入力待ち、一時停止、着手待ち、ファクトリーが中止にした中止のほかの状態と、理由が揃わないときは undefined。
 */
export function stallReasonText(
  item: Pick<
    WorkItemSummary,
    "status" | "run" | "startBlocker" | "inputState"
  > &
    CancelReasonField &
    PostMergeProblemField &
    BlockedByField &
    ChildrenProgressField &
    FixStopField &
    ContinuationWaitField,
  now: number,
  timeZone?: string,
  surface: "row" | "band" = "row",
): string | undefined {
  const { run } = item;
  switch (item.status) {
    case "failed":
      return failedRunText(run, surface);
    case "awaiting_input": {
      const part = awaitingInputPart(item);
      if (part === "blocked") return startBlockerText(item);
      if (part === "queued") {
        return inputQueuedText(item.continuationWait, surface);
      }
      return failedRunText(run, surface, item);
    }
    case "paused": {
      const blocked = startBlockerText(item);
      if (blocked !== undefined) return blocked;
      return run === null
        ? undefined
        : pauseText(run, now, timeZone, item.continuationWait);
    }
    case "todo":
      return startBlockerText(item);
    case "canceled":
      switch (item.cancelReason) {
        case "issue_closed":
          return ISSUE_CLOSED_CANCEL_TEXT;
        case "pr_closed":
          return PR_CLOSED_CANCEL_TEXT;
        case "pr_taken":
          return PR_TAKEN_CANCEL_TEXT;
        case null:
        case undefined:
          return undefined;
      }
    // マージのコミットの CI が失敗したか、終わらないときは、人が決める。帯には、人がすることまで書く。待っている間は、進まない理由ではない。
    case "merge_checking":
      return item.postMergeProblem == null
        ? undefined
        : postMergeBandText(item.postMergeProblem, item.postMergeUnwatched);
    // 失敗か中止のサブタスクか、ごみ箱のサブタスクがあるときは、人が決める。サブタスクが進んでいる間は、進まない理由ではない。
    case "awaiting_children":
      return item.childrenProgress == null
        ? undefined
        : childrenHoldText(item.childrenProgress);
    case "running":
    case "in_review":
    case "reported":
    case "done":
    case "on_hold":
      return undefined;
  }
}

/**
 * 詳細の知らせの帯に出す文を決める。
 *
 * 進まない理由の文(`stallReasonText`)を先に出し、なければ、確認待ちの修正依頼に関わる文(`revisionNoticeText`)を出す。
 * 帯を出すかの決め(`hasStallReason`)と、帯の文を、この関数1つにそろえるため。
 *
 * @param item タスクの状態、今の実行の要約、着手できない理由、実行を始めていない依頼があるか。
 * @param now 今の時刻(エポックからのミリ秒)。一時停止の解除の時刻を書くのに使う。
 * @param timeZone 時刻を書く時間帯(IANA の名前)。省くと、表示する場所の時間帯。
 * @returns 帯の文。帯を出さないときは undefined。
 */
export function stallBandTextOf(
  item: Pick<
    WorkItemSummary,
    "status" | "run" | "startBlocker" | "changeRequestQueued" | "inputState"
  > &
    CancelReasonField &
    PostMergeProblemField &
    BlockedByField &
    ChildrenProgressField &
    FixStopField &
    ContinuationWaitField & {
      readonly changeRequestWait?: ChangeRequestWait | undefined;
    },
  now: number,
  timeZone?: string,
): string | undefined {
  const reason = stallReasonText(item, now, timeZone, "band");
  if (reason !== undefined) return reason;
  const state = revisionStateOf(item, item.run);
  return state === undefined ? undefined : revisionNoticeText(state);
}

/**
 * タスクが進まない理由(`stallReasonText`)を持つか。人が手を付けないと進まないタスクかを決める。
 *
 * 確認待ちで、修正依頼が並んでいるか、一番新しい修正の実行が失敗しているときも持つ(`stallBandTextOf`)。
 * 確認待ちで、PR が既定のブランチと衝突しているときも持つ。知らせは帯ではなく、「状況」のタブの知らせの枠にある(`pullRequestConflictNotice`)。
 * 一覧の行は、持つタスクを詳細の「状況」のタブへ向ける。進まない理由の文、設定のファイルの誤りの並び、「承認して進める」、失敗の出力、衝突の知らせは、「状況」のタブにだけあるため。
 * 時刻は理由の文の書き方にしか効かないので、ここでは使わない。
 *
 * @param item タスクの状態、今の実行の要約、着手できない理由、実行を始めていない依頼があるか、PR が衝突しているか。
 * @returns 失敗、入力待ち、一時停止、始められない着手待ちのどれかで、理由が揃っていれば true。確認待ちで、修正依頼に関わる状態があるときと、PR が衝突しているときも true。
 */
export function hasStallReason(
  item: Pick<
    WorkItemSummary,
    | "status"
    | "run"
    | "startBlocker"
    | "changeRequestQueued"
    | "pullRequestConflicting"
    | "inputState"
  > &
    PostMergeProblemField,
): boolean {
  return (
    stallBandTextOf(item, 0) !== undefined ||
    (item.status === "in_review" && item.pullRequestConflicting)
  );
}

/**
 * 調査の結果が出たことを伝える文。CLI の付け足す行と、人の出番の通知の題が、同じ文を使う。
 * 結果そのものは、エージェントが書いた文なので、一覧にも通知にも出さない。
 */
export const INVESTIGATION_REPORTED_TEXT = "調査の結果が出ました";

/**
 * レビューの結果が出たことを伝える文。CLI の付け足す行と、人の出番の通知の題が、同じ文を使う。
 * 結果そのものは、エージェントが書いた文なので、一覧にも通知にも出さない。
 */
export const REVIEW_REPORTED_TEXT = "レビューの結果が出ました";

/** 調査報告の確信度の段の表示名。 */
const CONFIDENCE_LEVEL_LABELS = {
  high: "高",
  medium: "中",
  low: "低",
} as const satisfies Record<ReportConfidence, string>;

/**
 * 調査報告の確信度を、結論の下に出す印の文にする。例: 「確信度: 中」。
 * 画面の調査結果のタブと、`afktory show` が、同じ文を使う。段の色分けはしない。段は、文字で伝える。
 *
 * @param level 確信度の段。
 */
export function confidenceLabelText(level: ReportConfidence): string {
  return `確信度: ${CONFIDENCE_LEVEL_LABELS[level]}`;
}

/**
 * 調査報告の一部を、長さか件数の上限で省いたときに、報告の最後に添える文。
 * 画面の調査結果のタブと、`afktory show` が、同じ文を使う。
 */
export const REPORT_TRUNCATED_TEXT = "長いため一部を省いています。";

/**
 * 調査報告が保存されているのに、読み戻せなかったときに出す文。
 * 画面の調査結果のタブと、`afktory show` が、同じ文を使う。「まだありません」とは別の状態なので、別の文にする。
 */
export const REPORT_UNREADABLE_TEXT = "調査結果を読み込めませんでした。";

/**
 * 一覧の行の、タイトルの下に付け足すもの。
 *
 * - `progress`: 進行中の段階と、経った時間を数え始める時刻(`progressNoteOf`)
 * - `pull_request`: 確認待ちのタスクの PR の名前と URL。人の番の PR で、注意が必要な変更を含めば、その文(`caution`)を持つ。修正依頼に関わる状態(`revisionStateOf`)か、PR の衝突があれば、PR の後ろに添える文(`after`)
 * - `text`: 進まない理由の文(`stallReasonText`)。利用者が止めた一時停止では、止まった段階と、それまでに動いていた時間。確認待ちの調査では、結果が出たこと(`INVESTIGATION_REPORTED_TEXT`)。元の Issue が変わったことだけを言うときも、この形である
 *
 * `text` は、`starts` を持つことがある。進まない理由と並べて言う、これから来る開始日時の文(`startAfterText`)である。
 * どの形も、`trailing` を持つことがある。元の Issue が変わったことを、ほかの文の後ろに「 · 」で続けるための文である。
 */
export type RowNote = (
  | ({ readonly kind: "progress" } & RunProgressNote)
  | {
      readonly kind: "pull_request";
      readonly text: string;
      readonly url: string;
      /** PR の番号のすぐ後ろに添える、注意が必要な変更を含むことの文。あるときだけ持つ。 */
      readonly caution?: string;
      readonly after?: string;
    }
  | { readonly kind: "text"; readonly text: string; readonly starts?: string }
) & { readonly trailing?: string };

/**
 * 一覧の行の、タイトルの下に付け足すものを決める。
 *
 * 元の Issue が変わったタスク(`issueChanged`)には、状態によらず、その文(`ISSUE_CHANGED_ROW_TEXT`)を最後に続ける。
 * ほかに付け足す文がなければ、その文だけを付け足す。ほかの文は、1つだけ出す決まりだが、この文は並べて出す。
 * タスクの状態とは別の事実で、ほかの文を隠さず、ほかの文にも隠されないため。
 * 確認待ちの PR のタスクは、人の番(`factoryWait` がない)で、注意が必要な変更を含むときだけ、PR の番号のすぐ後ろに「注意が必要な変更あり」を添える。
 * これも状態とは別の事実なので、ほかの文と並べて出す。低と中と記録なしは、いつもの状態なので言わない。
 * マージのコミットの CI を待つタスクは、PR の番号(GitHub で CI を確かめに行ける近道)を出し、その後ろに、人に知らせる問題(`postMergeProblem`)の文か、なければ CI を待っていることの文を添える。
 * サブタスクの完了待ちの親は、サブタスクの進み具合(`childrenProgress`)を出す。失敗か中止のサブタスクか、ごみ箱のサブタスクがあれば、そのことも言う。
 * 着手待ちと保留のタスクは、これから来る開始日時(`startAfterText`)を出す。日時を待つだけのタスク(`scheduled`)には、待っていることの文を重ねない。
 *
 * @param item 行のタスク。実行を始めていない修正依頼があるかと、PR が衝突しているかは、確認待ちの行の文に使う。
 *   `issueChanged` は、元の Issue に、確認済みにしていない変化があるか。省くと、変化はないとする。
 *   `postMergeProblem` は、マージの後の問題を、確認済みにしていないか。省くと、ないとする。
 *   `blockedBy` は、前のサブタスクを待つサブタスクを、今止めているタスクの番号。省くか空なら、どのタスクかを言わない。
 *   `findingFixOrigin` は、指摘を渡すのを待つか、修正を待っているレビューの、待っている相手の元のタスク。省くか null なら、相手を言わない。
 *   `factoryWait` は、PR の確認待ちのタスクが、ファクトリーが進めるのを待っているときの、待っているものとレビューの番号。
 *   `cautioned` は、PR の確認待ちのタスクの、今の PR は、注意が必要な変更を含むか。省くと、偽とする。
 *   `pullRequestCiFailed` は、PR の確認待ちのタスクの PR の CI が落ちていて、人が動く番か。省くと、偽とする。
 *   `startAfter` は、開始日時(ISO 8601)。省くか null なら、待たない。
 * @param fixLimit 直しの上限。ファクトリーの状態が読めていなければ undefined。
 * @param now 今の時刻(エポックからのミリ秒)。一時停止の解除の時刻を書くのに使う。
 * @param timeZone 時刻を書く時間帯(IANA の名前)。省くと、表示する場所の時間帯。
 * @returns 付け足すもの。付け足さない状態と、付け足す材料が揃わないときは undefined。
 */
export function rowNoteOf(
  item: Pick<
    WorkItemSummary,
    | "status"
    | "run"
    | "startBlocker"
    | "changeRequestQueued"
    | "pullRequestConflicting"
    | "inputState"
  > &
    CancelReasonField &
    PostMergeProblemField &
    BlockedByField &
    ChildrenProgressField &
    ContinuationWaitField & {
      readonly kind?: WorkItemKind;
      readonly findingFixWait?: FindingFixWait | null | undefined;
      readonly findingFixOrigin?:
        { readonly number: number } | null | undefined;
      readonly factoryWait?: FactoryWait | null | undefined;
      readonly cautioned?: boolean | undefined;
      readonly pullRequestCiFailed?: boolean | undefined;
      readonly issueChanged?: boolean | undefined;
      readonly startAfter?: string | null | undefined;
    },
  fixLimit: number | undefined,
  now: number,
  timeZone?: string,
): RowNote | undefined {
  const note = withStarts(
    stateRowNoteOf(
      // 開始日時を持つタスクの `scheduled` は、日時が言う。日時が過ぎた後は、読み直すまで古い印が残るので、待っているとは言わない。
      item.startBlocker === "scheduled" && item.startAfter != null
        ? { ...item, startBlocker: null }
        : item,
      fixLimit,
      now,
      timeZone,
    ),
    startAfterText(item, now, timeZone),
  );
  if (item.issueChanged !== true) return note;
  return note === undefined
    ? { kind: "text", text: ISSUE_CHANGED_ROW_TEXT }
    : { ...note, trailing: ISSUE_CHANGED_ROW_TEXT };
}

// 状態から決めた文に、これから来る開始日時の文を添える。ほかの文がなければ、日時だけを出す。
// 開始日時が効く状態(着手待ちと保留)の文は、いつも `text` の形である。
function withStarts(
  note: RowNote | undefined,
  starts: string | undefined,
): RowNote | undefined {
  if (starts === undefined) return note;
  return note?.kind === "text"
    ? { ...note, starts }
    : { kind: "text", text: starts };
}

// タスクの状態から決める、タイトルの下に付け足すもの。元の Issue の変化と、マージの後の問題は含めない(`rowNoteOf`)。
function stateRowNoteOf(
  item: Pick<
    WorkItemSummary,
    | "status"
    | "run"
    | "startBlocker"
    | "changeRequestQueued"
    | "pullRequestConflicting"
    | "inputState"
  > &
    CancelReasonField &
    PostMergeProblemField &
    BlockedByField &
    ChildrenProgressField &
    ContinuationWaitField & {
      readonly kind?: WorkItemKind;
      readonly findingFixWait?: FindingFixWait | null | undefined;
      readonly findingFixOrigin?:
        { readonly number: number } | null | undefined;
      readonly factoryWait?: FactoryWait | null | undefined;
      readonly cautioned?: boolean | undefined;
      readonly pullRequestCiFailed?: boolean | undefined;
    },
  fixLimit: number | undefined,
  now: number,
  timeZone?: string,
): RowNote | undefined {
  // サブタスクの完了待ちの親の行には、サブタスクの進み具合を出す。失敗か中止のサブタスクか、ごみ箱のサブタスクがあれば、そのことも言う。
  if (item.status === "awaiting_children") {
    return item.childrenProgress == null
      ? undefined
      : { kind: "text", text: childrenProgressText(item.childrenProgress) };
  }
  if (item.status === "running") {
    const progress = progressNoteOf(item, fixLimit);
    return progress === undefined
      ? undefined
      : { kind: "progress", ...progress };
  }
  const { run } = item;
  // 確認待ちの行にだけ、PR を付ける。戻ったときの出番が PR の確認なので、詳細を開かずに GitHub へ行ける近道にするため。
  // 完了と中止の行には付けない。
  // 修正依頼に関わる状態と、PR の衝突と、CI の失敗は、PR の番号の後ろに添える(`rowAfterTextOf`)。PR の番号は、これまでどおりリンクのままにする。
  if (item.status === "in_review") {
    if (run === null || run.prNumber === null || run.prUrl === null) {
      return undefined;
    }
    const after = rowAfterTextOf(item, run);
    return {
      kind: "pull_request",
      text: `PR #${run.prNumber}`,
      url: run.prUrl,
      // 人が PR を見る番のときだけ言う。
      ...(item.cautioned === true && item.factoryWait == null
        ? { caution: CAUTIONED_ROW_TEXT }
        : {}),
      ...(after === undefined ? {} : { after }),
    };
  }
  if (item.status === "merge_checking") {
    return mergeCheckingNoteOf(run, item.postMergeProblem);
  }
  // 調査とレビューの確認待ちの行にも、人の出番の理由を付ける。PR の確認待ちの行と同じ形にするため。結果は、詳細の結果のタブで読む。
  if (item.status === "reported") {
    // 指摘の修正かその後の再レビューを待つ間は、人の出番ではない。待っているものと、分かれば待っている相手のタスクを言う。
    if (item.findingFixWait != null) {
      return {
        kind: "text",
        text: findingFixWaitRowText(item.findingFixWait, item.findingFixOrigin),
      };
    }
    return {
      kind: "text",
      text:
        item.kind === "review"
          ? REVIEW_REPORTED_TEXT
          : INVESTIGATION_REPORTED_TEXT,
    };
  }
  const text =
    stallReasonText(item, now, timeZone) ?? userPauseText(item, fixLimit);
  return text === undefined ? undefined : { kind: "text", text };
}

// マージのコミットの CI を待つ行に付け足すもの。
// PR も付ける。CI が失敗したか終わらないときに、GitHub へ行ける近道になる。待っている間も、同じ形にする。
// 問題がないタスクでも、PR があるかによらず、待っているものを言う。
function mergeCheckingNoteOf(
  run: WorkItemRunSummary | null,
  problem: PostMergeProblemText | null | undefined,
): RowNote | undefined {
  if (run === null || run.prNumber === null || run.prUrl === null) {
    return problem == null
      ? { kind: "text", text: POST_MERGE_WAITING_TEXT }
      : undefined;
  }
  return {
    kind: "pull_request",
    text: `PR #${run.prNumber}`,
    url: run.prUrl,
    after: problem == null ? POST_MERGE_WAITING_TEXT : postMergeTitle(problem),
  };
}

// 注意が必要な変更を含む PR の、確認待ちの行に添える文。種類は、詳細の「状況」のタブの、PR を作った回が言う。
const CAUTIONED_ROW_TEXT = `${CAUTION_LABEL}あり`;

// 衝突と CI の失敗より先に、行に出す、修正依頼の状態。
const ROW_FIRST_STATES: readonly RevisionState[] = [
  "queued",
  "waiting_auto_run",
  "waiting_resolution",
  "waiting_review",
  "waiting_finding_off",
  "waiting_finding_review_off",
  "waiting_finding_label",
  "waiting_repository",
  "waiting_pull_request",
];

// 確認待ちの行の、PR の番号の後ろに添える文。1つだけ出す。
// ファクトリーが進めるのを待つタスクは、待っているものを言う。ただし、依頼が並んでいて、指摘の修正を待つのでなければ、「修正待ち」を出す。
// 人が動かす衝突があるタスクは、サーバーが待っているとしない(人が頼んだ依頼が始まるときを除く)ので、次の順に決まる。
// 待っていないときの優先は、次の順である。
// 1. 修正待ち。並んでいる依頼は、これから起きることで、PR の先頭を動かす。衝突は、その後に決まり直す
// 2. 衝突している。マージを止める事実なので、前の修正の失敗より先に出す
// 3. CI が落ちている。これもマージを止める事実である。衝突している間は、直しても先頭がまた動くので、衝突の後に置く
// 4. 修正できませんでした
// 中止した修正の実行は、何も添えない(`revisionStateOf`)。
function rowAfterTextOf(
  item: Pick<
    WorkItemSummary,
    "status" | "changeRequestQueued" | "pullRequestConflicting"
  > & {
    readonly factoryWait?: FactoryWait | null | undefined;
    readonly pullRequestCiFailed?: boolean | undefined;
  },
  run: Pick<WorkItemRunSummary, "originRunId" | "result">,
): string | undefined {
  const state = revisionStateOf(item, run);
  const waiting = item.factoryWait;
  if (
    waiting != null &&
    (state === undefined ||
      state === "failed" ||
      isFindingFixReason(waiting.reason))
  ) {
    return factoryWaitRowText(waiting);
  }
  if (state !== undefined && ROW_FIRST_STATES.includes(state)) {
    return REVISION_ROW_TEXTS[state];
  }
  return (
    mergeBlockRowTextOf(item) ??
    (state === undefined ? undefined : REVISION_ROW_TEXTS[state])
  );
}

// マージを止める事実の文。なければ undefined。
function mergeBlockRowTextOf(
  item: Pick<WorkItemSummary, "pullRequestConflicting"> & {
    readonly pullRequestCiFailed?: boolean | undefined;
  },
): string | undefined {
  if (item.pullRequestConflicting) return PULL_REQUEST_CONFLICT_ROW_TEXT;
  return item.pullRequestCiFailed === true ? CI_FAILED_ROW_TEXT : undefined;
}

// 利用者が止めた一時停止の行に付け足す、止まった段階と、それまでに動いていた時間(`実装 · 8分`)。
// 進行中の行と同じ形にし、時間は止まったときのまま動かさない。どこまで進んだかを、開かずに見られるようにするため。
// 一時停止の区切りの見出しが状態を伝えるので、止めたことは書かない。
function userPauseText(
  item: Pick<WorkItemSummary, "status" | "run"> & {
    readonly kind?: WorkItemKind;
  },
  fixLimit: number | undefined,
): string | undefined {
  const { run } = item;
  if (
    item.status !== "paused" ||
    run === null ||
    run.pauseReason !== "user" ||
    run.resumeRequested
  ) {
    return undefined;
  }
  return `${phaseText(run.phase, run.fixCount, fixLimit, item.kind)} · ${formatMinutes(run.activeMs)}`;
}
