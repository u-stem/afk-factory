import { CI_PAUSE_TEXTS, FAILURE_TEXTS } from "@/shared/run-failure-text";
import {
  START_BLOCKED_CONSEQUENCE,
  START_BLOCKED_TEXTS,
  type StartBlockedReason,
} from "@/shared/start-blocked-text";

/**
 * 状態の API の `attention` の1件。人の出番を表す。
 *
 * 形は、サーバーの `Attention`(`src/server/application/attention.ts`)と同じ。
 * `shared/` は、サーバーの型を `shared/api-types.ts` からだけ読むので、ここでは同じ形を持つ。
 * 揃っていることは、`attention` を渡す呼び出しで型が検査する。
 */
export type AttentionEntry =
  | {
      readonly key: string;
      readonly kind: "start_blocked";
      readonly reason: StartBlockedReason;
    }
  | { readonly key: string; readonly kind: "review_backlog" }
  | {
      readonly key: string;
      readonly kind: "decision_needed";
      readonly reason: keyof typeof CI_PAUSE_TEXTS;
      readonly workItemId: string;
      readonly title: string;
      readonly productId: string | null;
    }
  | {
      readonly key: string;
      readonly kind: "repeated_failure";
      readonly failureKind: keyof typeof FAILURE_TEXTS;
      readonly workItemId: string;
      readonly title: string;
    };

/** 人の出番の文。題には、何が起きたか、何をしてほしいかを、本文には、何が止まっているかを出す。 */
export type AttentionText = {
  readonly title: string;
  readonly body: string;
};

const REVIEW_BACKLOG_TITLE = "確認待ちが上限に達しました";
const REVIEW_BACKLOG_BODY = "PR を確認すると、次の項目に着手します";
const REPEATED_FAILURE_TITLE = "同じ理由の失敗が続いています";

/**
 * 人の出番の1件を、題と本文の文にする。ブラウザの通知と、`afkctl status` が使う。
 *
 * 文は、ファクトリーの知らせと、一覧の行が使うものと同じ(`START_BLOCKED_TEXTS`、`CI_PAUSE_TEXTS`、`FAILURE_TEXTS`)。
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
      return { title: REVIEW_BACKLOG_TITLE, body: REVIEW_BACKLOG_BODY };
    case "decision_needed":
      return { title: CI_PAUSE_TEXTS[entry.reason], body: entry.title };
    case "repeated_failure":
      return {
        title: REPEATED_FAILURE_TITLE,
        body: FAILURE_TEXTS[entry.failureKind],
      };
  }
}
