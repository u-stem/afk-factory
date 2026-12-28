import type { Factory } from "@/shared/api-types";
import { ciFailedAttentionTitle } from "@/shared/ci-repair-text";
import { formatDateTime } from "@/shared/date-format";
import { issueChangeTitle } from "@/shared/issue-change-text";
import { FAILURE_TEXT } from "@/shared/metrics-text";
import { postMergeTitle } from "@/shared/post-merge-text";
import { PULL_REQUEST_CONFLICT_TITLE } from "@/shared/pull-request-conflict-text";
import {
  DECISION_PAUSE_TEXTS,
  FAILURE_TEXTS,
  STOP_GAVE_UP_TEXT,
} from "@/shared/run-failure-text";
import {
  INVESTIGATION_REPORTED_TEXT,
  REVIEW_REPORTED_TEXT,
} from "@/shared/run-labels";
import {
  reviewBacklogConsequence,
  reviewBacklogText,
  START_BLOCKED_CONSEQUENCE,
  START_BLOCKED_TEXTS,
} from "@/shared/start-blocked-text";

/**
 * 状態の API の `attention` の1件。人の出番を表す。
 *
 * 型は、API の応答(`Factory`)から導く。サーバーの `Attention`(`src/server/application/attention.ts`)が変わると、
 * ここを使う関数が型検査で落ちる。
 */
export type AttentionEntry = Factory["attention"][number];

/**
 * 人の出番の種類ごとに、通知する場面を説明する文。設定の画面の通知のページが並べる。
 *
 * 種類の一覧から導いた型(`AttentionEntry["kind"]`)で受けるので、サーバーが人の出番の種類を足すと、ここに文を足すまで型検査が通らない。
 * 並びは、サーバーが集める順(着手、確認待ち、判断、入力待ち、失敗、修正依頼の失敗、修正依頼への答え、修正依頼の見送り、コメントの受け取りの停止、返信の停止、PR の衝突、調査の結果、止まった定期の確認、スマホの登録、内部エラーの急増、マージの後の問題、元の Issue の変化)である。
 */
export const ATTENTION_CONDITIONS = {
  start_blocked:
    "着手が止まって人が直す必要があるとき（claude や gh のログイン、betterleaks など）",
  review_backlog:
    "PR の確認待ちと入力待ちと、要件と設計の確認待ちが上限に達して着手を控えているとき",
  decision_needed:
    "ワークフローの変更か、要件や設計の確認で人の承認を待っているときと、途切れた実行を自動では再開しなかったとき",
  input_needed: "作業が行き詰まって入力待ちになったとき",
  repeated_failure: "直近2回の実行が同じ理由で失敗したか止まったとき",
  change_request_failed: "修正依頼に対応できなかったとき",
  change_request_answered: "修正依頼にコミットを足さずに答えたとき",
  change_request_declined: "修正依頼の、直さないと決めたものがあるとき",
  comment_intake_paused:
    "人の依頼を挟まない実行が続いて、コメントの受け取りと、衝突と落ちた CI の自動の修正を止めたとき",
  reply_held: "GitHub への返信を止めたとき",
  pull_request_conflicting: "確認待ちの PR が既定のブランチと衝突しているとき",
  pull_request_ci_failed:
    "確認待ちの PR の CI が落ちて、ファクトリーが先に進めないとき",
  investigation_reported: "調査の結果が出て確認待ちになったとき",
  review_reported: "レビューの結果が出て確認待ちになったとき",
  scheduled_check_stopped:
    "定期の確認が、コマンドが変わったか設定のファイルの形が正しくないために流れないときと、動かせなかったときと、確かめられない回が続いたとき",
  phone_registered: "スマホを登録したとき",
  internal_error_surge:
    "ファクトリーの中で起きたエラーが、ふだんより急に増えたとき",
  post_merge_problem:
    "マージした PR で、マージの後の CI が失敗したか、3時間たっても終わらないとき",
  issue_changed:
    "足したタスクの元の Issue で、本文が編集されたか、新しいコメントが付いたとき",
} as const satisfies Record<AttentionEntry["kind"], string>;

/** 人の出番の文。題には、何が起きたか、何をしてほしいかを、本文には、何が止まっているか、どのタスクか、いつから起きているかを出す。 */
export type AttentionText = {
  readonly title: string;
  readonly body: string;
};

/** 入力待ちの人の出番の題。離席の要約の、答え待ちの行が、同じ文を使う。 */
export const INPUT_NEEDED_TITLE = "作業が止まり入力を待っています";

/** 内部エラーの急増の題。統計の「失敗」のタブの知らせも、同じ文を使う。 */
export const INTERNAL_ERROR_SURGE_TITLE = "内部エラーが急に増えています";

/**
 * 内部エラーの急増が、いつ始まったかの文を作る。通知の本文と、統計の「失敗」のタブの知らせが、同じ文を使う。
 *
 * @param startedAt 急増と決めた時刻(ISO 8601)。
 * @param now 今の時刻。今年かを決めるのに使う。
 * @param timeZone 時刻を書く時間帯(IANA の名前)。省くと、表示する場所の時間帯。
 * @returns 文。
 */
export function internalErrorSurgeSinceText(
  startedAt: string,
  now: Date,
  timeZone?: string,
): string {
  return `${formatDateTime(new Date(startedAt), now, timeZone)} から増えています。`;
}

const REPEATED_FAILURE_TITLE = "直近2回の実行が同じ理由で失敗しました";

// 比べた2回が、どちらも入力待ちで止まった実行のときの題。止まりを、失敗とは呼ばない(`isStopRun`)。
const REPEATED_STOP_TITLE = "直近2回の実行が同じ理由で止まりました";

const SCHEDULED_CHECK_STOPPED_TITLES = {
  command_changed: "定期の確認のコマンドが変わったので、認めるまで流れません",
  config_invalid: "設定のファイルの形が正しくないので、定期の確認が流れません",
  cannot_run: "定期の確認を動かせませんでした",
  unverified: "定期の確認が、つながらないなどで確かめられていません",
} as const satisfies Record<
  Extract<AttentionEntry, { kind: "scheduled_check_stopped" }>["reason"],
  string
>;

// 題が種類だけで決まり、本文がタスクの名前になる人の出番の題。
const FIXED_TITLES = {
  input_needed: INPUT_NEEDED_TITLE,
  change_request_failed: "修正依頼に対応できませんでした",
  change_request_answered: "修正依頼に答えました",
  change_request_declined: "修正依頼を見送りました",
  comment_intake_paused:
    "コメントの受け取りと、衝突と落ちた CI の自動の修正を止めました",
  reply_held: "GitHub への返信を止めました",
  pull_request_conflicting: PULL_REQUEST_CONFLICT_TITLE,
  investigation_reported: INVESTIGATION_REPORTED_TEXT,
  review_reported: REVIEW_REPORTED_TEXT,
} as const satisfies Partial<Record<AttentionEntry["kind"], string>>;

function hasFixedTitle(
  entry: AttentionEntry,
): entry is Extract<
  AttentionEntry,
  { readonly kind: keyof typeof FIXED_TITLES }
> {
  return Object.hasOwn(FIXED_TITLES, entry.kind);
}

/**
 * 人の出番の1件を、題と本文の文にする。ブラウザの通知と、`afkctl status` が使う。
 *
 * 文は、ファクトリーの知らせと、一覧の行が使うものと同じ(`START_BLOCKED_TEXTS`、`DECISION_PAUSE_TEXTS`、`FAILURE_TEXTS`)。
 * 入力待ちの本文は、タスクの名前にする。止まったのが、そのタスクであるため。エージェントの最後の文は、通知に出さない。
 * 失敗の繰り返しの題は、比べた2回がどちらも入力待ちで止まった実行(`stopped`)なら「止まりました」、そうでなければ「失敗しました」にする。
 * 失敗の繰り返しの本文は、失敗の文だけにする。2つの失敗は別のタスクのものでもあり、タスクの名前を出すと、そのタスクが2回失敗したと読めるため。
 * 修正依頼に対応できなかったときと、答えたときと、見送ったときの本文は、タスクの名前にする。その実行が、そのタスクのものであるため。
 * コメントの受け取りと、衝突と落ちた CI の自動の修正を止めたときの本文も、タスクの名前にする。止めたのが、そのタスクの PR であるため。
 * GitHub への返信を止めたときの本文も、タスクの名前にする。返信が、そのタスクの PR へのものであるため。
 * PR が衝突しているときの本文も、タスクの名前にする。衝突しているのが、そのタスクの PR であるため。題は、詳細の知らせと同じ文にする。
 * PR の CI が落ちているときの本文も、タスクの名前にする。題には、自動では直さない理由を足す(`ciFailedAttentionTitle`)。CI のログの文は、通知に出さない。
 * 調査の結果が出たときの本文も、タスクの名前にする。結果の文は、エージェントが書いたものなので、通知に出さない。
 * 元の Issue が変わったときの本文も、タスクの名前にする。題は、詳細の知らせと同じ文にする(`issueChangeTitle`)。変わった中身は、通知に出さない。
 * マージの後の問題の本文も、タスクの名前にする。題は、起きた問題を言う(`postMergeTitle`)。コミットのメッセージは、通知に出さない。
 * 定期の確認が流れないか、結果が出ないときの本文は、登録の名前とリポジトリにする。コマンドと頼みは、通知に出さない。
 *
 * 内部エラーの急増の本文は、始まった時刻と、内訳を見る場所だけにする。件数と、場所と種類は、通知に出さない。
 *
 * @param entry 人の出番の1件。
 * @param now 今の時刻。本文に書く日時が、今年かを決めるのに使う。省くと、呼んだときの時刻。
 * @param timeZone 時刻を書く時間帯(IANA の名前)。省くと、表示する場所の時間帯。
 * @returns 題と本文。
 */
export function attentionText(
  entry: AttentionEntry,
  now: Date = new Date(),
  timeZone?: string,
): AttentionText {
  if (hasFixedTitle(entry)) {
    return { title: FIXED_TITLES[entry.kind], body: entry.title };
  }
  switch (entry.kind) {
    case "start_blocked":
      return {
        title: START_BLOCKED_TEXTS[entry.reason],
        body: START_BLOCKED_CONSEQUENCE,
      };
    case "review_backlog":
      return {
        title: reviewBacklogText(
          entry.inReviewCount,
          entry.awaitingInputCount,
          entry.gateReviewCount,
        ),
        body: reviewBacklogConsequence(
          entry.inReviewCount,
          entry.awaitingInputCount,
          entry.gateReviewCount,
        ),
      };
    case "decision_needed":
      return {
        title:
          entry.reason === "factory_stopped"
            ? STOP_GAVE_UP_TEXT
            : DECISION_PAUSE_TEXTS[entry.reason],
        body: entry.title,
      };
    case "repeated_failure":
      return {
        title: entry.stopped ? REPEATED_STOP_TITLE : REPEATED_FAILURE_TITLE,
        body: FAILURE_TEXTS[entry.failureKind],
      };
    case "pull_request_ci_failed":
      return { title: ciFailedAttentionTitle(entry), body: entry.title };
    case "issue_changed":
      return { title: issueChangeTitle(entry), body: entry.title };
    case "post_merge_problem":
      return { title: postMergeTitle(entry.problem), body: entry.title };
    case "scheduled_check_stopped":
      return {
        title: SCHEDULED_CHECK_STOPPED_TITLES[entry.reason],
        body: `${entry.name}（${entry.repository}）`,
      };
    case "phone_registered":
      return {
        title: `スマホ「${entry.name}」を登録しました`,
        body: "心当たりがなければ、設定の「スマホ」で外してください。",
      };
    case "internal_error_surge":
      return {
        title: INTERNAL_ERROR_SURGE_TITLE,
        body: `${internalErrorSurgeSinceText(entry.startedAt, now, timeZone)}統計の「${FAILURE_TEXT.title}」で内訳を見られます。`,
      };
  }
}

/**
 * 人の出番が指すタスクの、番号とタイトル。`afkctl status` と `afkctl wait` が、出番の行に番号を添えるかを、これで決める。
 *
 * 失敗の繰り返しは、比べた2回が別のタスクのものでもあるので、タスクを指さないとみなす。
 * 番号を持たない古いサーバーの応答も、タスクを指さないとみなす。
 *
 * @param entry 人の出番の1件。
 * @returns タスクの番号とタイトル。タスクを指さない出番なら undefined。
 */
export function attentionItem(
  entry: AttentionEntry,
): { readonly number: number; readonly title: string } | undefined {
  if (!("workItemNumber" in entry)) return undefined;
  if (entry.kind === "repeated_failure") return undefined;
  return { number: entry.workItemNumber, title: entry.title };
}
