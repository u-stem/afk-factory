import type { Factory } from "@/shared/api-types";
import {
  PREPARATION_FAILED_TEXT,
  PREPARATION_TITLE,
} from "@/shared/preparation-text";
import { DECISION_PAUSE_TEXTS, FAILURE_TEXTS } from "@/shared/run-failure-text";
import {
  REVIEW_BACKLOG_CONSEQUENCE,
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
 * 並びは、サーバーが集める順(着手、確認待ち、設定の案、判断、失敗)である。
 */
export const ATTENTION_CONDITIONS = {
  start_blocked:
    "着手が止まって、人が直す必要があるとき（claude や gh のログイン、gitleaks など）",
  review_backlog: "確認待ちが上限に達して、着手を控えているとき",
  draft_awaiting_approval:
    "設定の案が、承認を待っているとき（確かめから戻ったときを含む）",
  draft_failed: "設定の案を作れなかったとき",
  decision_needed:
    "CI の設定やワークフローの変更、初期設定の案で、人の判断を待っているとき",
  repeated_failure: "同じ理由の失敗が続いたとき",
} as const satisfies Record<AttentionEntry["kind"], string>;

/** 人の出番の文。題には、何が起きたか、何をしてほしいかを、本文には、何が止まっているかを出す。 */
export type AttentionText = {
  readonly title: string;
  readonly body: string;
};

const REPEATED_FAILURE_TITLE = "同じ理由の失敗が続いています";

// 設定の案が人の出番のとき、止まっているものを添える。案が決まるまで、そのリポジトリの作業項目は着手されない。
const DRAFT_AWAITING_APPROVAL_CONSEQUENCE =
  "確かめるまで、このリポジトリの作業項目は着手されません";
const DRAFT_FAILED_CONSEQUENCE =
  "作り直すまで、このリポジトリの作業項目は着手されません";

/**
 * 人の出番の1件を、題と本文の文にする。ブラウザの通知と、`afkctl status` が使う。
 *
 * 文は、ファクトリーの知らせと、一覧の行が使うものと同じ(`START_BLOCKED_TEXTS`、`DECISION_PAUSE_TEXTS`、`FAILURE_TEXTS`、設定の案の文 `PREPARATION_TITLE` と `PREPARATION_FAILED_TEXT`)。
 * 設定の案の題は、リポジトリの名前を前に付ける。どのリポジトリの案か、ファクトリーの知らせ(1行)と通知だけで分かるようにするため。
 * 失敗の繰り返しの本文は、失敗の文だけにする。2つの失敗は別の項目のものでもあり、項目の名前を出すと、その項目が2回失敗したと読めるため。
 *
 * @param entry 人の出番の1件。
 * @returns 題と本文。
 */
export function attentionText(entry: AttentionEntry): AttentionText {
  switch (entry.kind) {
    case "start_blocked":
      return {
        title: START_BLOCKED_TEXTS[entry.reason],
        body: START_BLOCKED_CONSEQUENCE,
      };
    case "review_backlog":
      return {
        title: reviewBacklogText(entry.inReviewCount),
        body: REVIEW_BACKLOG_CONSEQUENCE,
      };
    case "draft_awaiting_approval":
      return {
        title: `${entry.repository} の${PREPARATION_TITLE}`,
        body: DRAFT_AWAITING_APPROVAL_CONSEQUENCE,
      };
    case "draft_failed":
      return {
        title: `${entry.repository} の${PREPARATION_FAILED_TEXT}`,
        body: DRAFT_FAILED_CONSEQUENCE,
      };
    case "decision_needed":
      return { title: DECISION_PAUSE_TEXTS[entry.reason], body: entry.title };
    case "repeated_failure":
      return {
        title: REPEATED_FAILURE_TITLE,
        body: FAILURE_TEXTS[entry.failureKind],
      };
  }
}
