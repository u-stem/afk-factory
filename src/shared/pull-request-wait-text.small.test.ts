import { describe, expect, test } from "bun:test";

import {
  combinations,
  expectForEvery,
} from "@tools/test-support/property.test-support";

import {
  type PullRequestWaitCause,
  waitStopOf,
} from "@/server/domain/pull-request-wait";
import type { PullRequestWait } from "@/shared/api-types";
import { pullRequestWaitText } from "@/shared/pull-request-wait-text";
import {
  changeRequestWaitText,
  START_BLOCKER_LABELS,
} from "@/shared/run-labels";
import { flawOf } from "@/shared/text-flaw.test-support";

type Cause = PullRequestWait["cause"];

describe("pullRequestWaitText", () => {
  test("tells that a failed CI waits for a person", () => {
    expect(pullRequestWaitText({ reason: "ci_failed", cause: null })).toBe(
      "CI: 失敗しています。人が操作するまで進みません",
    );
  });

  test.each<[PullRequestWait["reason"], Cause, string]>([
    [
      "review_blocked",
      "auto_run_off",
      "自動進行が無効のため進みません。有効にすると進みます",
    ],
    ["review_paused", "paused_by_person", "人が一時停止にしました"],
    [
      "review_paused",
      "resume_needed",
      "一時停止しています。「再開」を押すまで続きません",
    ],
    ["review_awaiting_input", "answer_needed", "質問への答えを待っています"],
    ["review_blocked", "no_push", START_BLOCKER_LABELS.no_push],
    ["review_paused", "archived", START_BLOCKER_LABELS.archived],
    [
      "review_blocked",
      "extension_denied",
      START_BLOCKER_LABELS.extension_denied,
    ],
    [
      "review_blocked",
      "extension_invalid",
      START_BLOCKER_LABELS.extension_invalid,
    ],
  ])("tells what stops the review: %s, %s", (reason, cause, text) => {
    expect(pullRequestWaitText({ reason, cause })).toBe(
      `PR のレビュー: ${text}`,
    );
  });

  test.each([
    ["repository_unavailable", "repository_unavailable"],
    ["finding_off", "finding_off"],
    ["finding_review_off", "finding_review_off"],
    ["finding_label_gone", "finding_label"],
    ["auto_run_off", "auto_run"],
  ] as const)(
    "tells what stops the change request like the band of the detail: %s",
    (cause, wait) => {
      expect(
        pullRequestWaitText({ reason: "change_request_blocked", cause }),
      ).toBe(`修正依頼: ${changeRequestWaitText(wait)}`);
    },
  );

  // 着手できない理由の多くは、修正依頼を止めない。レビューも、修正依頼だけを止めるものでは止まらない。
  test.each<[PullRequestWait["reason"], Cause, string]>([
    ["review_blocked", null, "PR のレビュー"],
    ["review_blocked", "finding_off", "PR のレビュー"],
    ["change_request_blocked", null, "修正依頼"],
    ["change_request_blocked", "no_push", "修正依頼"],
  ])(
    "tells only that a person must move without a text for the cause: %s, %s",
    (reason, cause, subject) => {
      expect(pullRequestWaitText({ reason, cause })).toBe(
        `${subject}: 人が操作するまで進みません`,
      );
    },
  );

  // 型にない値を渡すため、応答の JSON から読む。
  test.each([
    ['{"reason":"new_reason","cause":"no_push"}', "人が操作するまで進みません"],
    [
      '{"reason":"review_blocked","cause":"new_cause"}',
      "PR のレビュー: 人が操作するまで進みません",
    ],
    [
      '{"reason":"change_request_blocked","cause":"new_cause"}',
      "修正依頼: 人が操作するまで進みません",
    ],
  ])("has a text for a value of a newer server: %s", (body, text) => {
    expect(pullRequestWaitText(JSON.parse(body))).toBe(text);
  });
});

// サーバーが、レビューを止めているものとして答えうるもの(`pull-request-waits.ts` の `reviewCausesOf`)。
// 着手できない理由は、どれも答えうる。
const REVIEW_STOPS: readonly PullRequestWaitCause[] = [
  ...Object.keys(START_BLOCKER_LABELS).filter(isStartBlocker),
  "auto_run_off",
  "usage_limited",
  "usage_threshold",
  "held",
  "update_pending",
  "paused_by_person",
  "resume_needed",
  "answer_needed",
];

// サーバーが、修正依頼を止めているものとして答えうるもの(同じファイルの `requestWaitOf`)。
const REQUEST_STOPS: readonly PullRequestWaitCause[] = [
  "repository_unavailable",
  "finding_off",
  "finding_review_off",
  "finding_label_gone",
  "finding_label_unverified",
  "auto_run_off",
  "usage_limited",
  "usage_threshold",
  "held",
  "update_pending",
  "review_undecided",
  "repository_busy",
  "pull_request_busy",
  "docker_busy",
  "docker_not_ready",
  "docker_login_missing",
  "docker_github_login",
];

function isStartBlocker(
  value: string,
): value is keyof typeof START_BLOCKER_LABELS {
  return Object.hasOwn(START_BLOCKER_LABELS, value);
}

describe("the text of every stop that a person has to clear", () => {
  const STOPS = [
    ...combinations({
      reason: ["review_blocked", "review_paused", "review_awaiting_input"],
      cause: REVIEW_STOPS,
    }),
    ...combinations({
      reason: ["change_request_blocked"],
      cause: REQUEST_STOPS,
    }),
  ].filter(({ cause }) => waitStopOf([cause])?.actor === "person");

  // 誰が動くかの表はサーバーに、文の表は画面にある。片方だけを変えると、人の番なのに、何をすればよいかを言わない文になる。
  test("says what stops it, and not only that a person has to act", () => {
    expectForEvery(STOPS, (stop) => {
      const text = pullRequestWaitText(stop);
      return (
        flawOf(text) ??
        (text.endsWith("人が操作するまで進みません") ? text : undefined)
      );
    });
  });
});
