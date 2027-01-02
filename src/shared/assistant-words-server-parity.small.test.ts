import { describe, expect, test } from "bun:test";

import {
  attentionWords,
  CONTINUATION_DENIED_WORDS,
  CONTINUATION_UNPREPARED_WORDS,
  CONTINUATION_WAIT_WORDS,
  FAILURE_WORDS,
  IDLE_WORDS,
  KIND_WORDS,
  PAUSE_WORDS,
  PHASE_WORDS,
  START_BLOCKER_WORDS,
  STATUS_WORDS,
  usageWindowWords,
} from "@/server/application/assistant-words";
import type { Attention } from "@/server/application/attention";
import { SCHEDULED_CHECK_BLOCKS } from "@/server/domain/scheduled-check-round";
import { attentionText } from "@/shared/attention-text";
import { IDLE_REASONS } from "@/shared/idle-reasons.test-support";
import {
  HOLD_TEXT,
  idleStatus,
  type IdleStatusSource,
} from "@/shared/idle-status";
import { ISSUE_CHANGED_ROW_TEXT } from "@/shared/issue-change-text";
import {
  continuationWaitText,
  FAILURE_LABELS,
  pauseText,
  PHASE_LABELS,
  START_BLOCKER_LABELS,
} from "@/shared/run-labels";
import {
  isLoginReason,
  START_BLOCKED_TEXTS,
} from "@/shared/start-blocked-text";
import { usageWindowLabel } from "@/shared/usage-window-label";
import { KIND_LABELS, STATUS_LABELS } from "@/shared/work-item-labels";

// サーバーは `shared` を import できないので、アシスタントに状況を伝える呼び名は、画面の文の写しである。
// 答えの言葉が画面と食い違わないことを、ここで確かめる(テストはどの層も import できる)。

const NOW = new Date("2026-12-23T09:00:00.000Z");

describe("the words that tell the assistant the state", () => {
  test("name the kinds as the screen does", () => {
    expect(KIND_WORDS).toEqual(KIND_LABELS);
  });

  test("name the statuses as the screen does", () => {
    expect(STATUS_WORDS).toEqual(STATUS_LABELS);
  });

  test("name why an item cannot start as the screen does", () => {
    expect(START_BLOCKER_WORDS).toEqual(START_BLOCKER_LABELS);
  });

  test("name the failures as the screen does", () => {
    expect(FAILURE_WORDS).toEqual(FAILURE_LABELS);
  });

  test("name the phases as the screen does", () => {
    expect(PHASE_WORDS).toEqual(PHASE_LABELS);
  });

  test("name why a run is paused as the screen does", () => {
    const shown = Object.fromEntries(
      (
        [
          "factory_stopped",
          "usage_limit",
          "ci_files_changed",
          "requirements_review",
          "requirements_redo",
          "design_review",
          "design_redo",
          "mockup_redo",
        ] as const
      ).map((pauseReason) => [
        pauseReason,
        pauseText(
          {
            pauseReason,
            resumesAt: null,
            resumeRequested: false,
            stopResume: "none",
          },
          NOW.getTime(),
        ),
      ]),
    );

    expect(PAUSE_WORDS).toMatchObject(shown);
  });

  test("name why a continuation does not start as the screen does", () => {
    expect(CONTINUATION_WAIT_WORDS).toEqual({
      held: continuationWaitText("held"),
      update_pending: continuationWaitText("update_pending"),
      usage_limited: continuationWaitText("usage_limited"),
    });
    expect(CONTINUATION_DENIED_WORDS).toBe(
      continuationWaitText("repository_denied"),
    );
    expect(CONTINUATION_UNPREPARED_WORDS).toBe(
      continuationWaitText("docker_unprepared"),
    );
  });

  test.each([
    "five_hour",
    "seven_day",
    "seven_day_opus",
    "seven_day_",
    "codex_five_hour",
    "codex_seven_day",
    "codex_15_minutes",
    "other",
  ])("name the usage windows as the screen does (%s)", (key) => {
    expect(usageWindowWords(key)).toBe(usageWindowLabel(key));
  });
});

const FACTORY: IdleStatusSource = {
  idleReason: null,
  inReviewCount: 3,
  awaitingInputCount: 0,
  gateReviewCount: 0,
  usageLimitEndsAt: null,
  update: { kind: "checking" },
  settings: { autoRun: true },
  usage: null,
  usageBlockingWindow: null,
};

// 画面が別の形で見せるので、写しでない理由。
const OWN_WORDS = new Set([
  "auto_run_off",
  "busy",
  "nothing_to_start",
  "update_pending",
  "review_backlog",
]);

function shownIdleText(
  reason: (typeof IDLE_REASONS)[number],
): string | undefined {
  if (reason === "held") return HOLD_TEXT;
  if (isLoginReason(reason)) return START_BLOCKED_TEXTS[reason];
  return idleStatus({ ...FACTORY, idleReason: reason }, NOW)?.text;
}

describe("the words for why no work starts", () => {
  test.each(IDLE_REASONS.filter((reason) => !OWN_WORDS.has(reason)))(
    "are the ones that the screen shows (%s)",
    (reason) => {
      expect(IDLE_WORDS[reason]).toBe(shownIdleText(reason) ?? "");
    },
  );
});

const ITEM = {
  key: "k",
  workItemId: "item-9",
  title: "検索",
  workItemNumber: 9,
} as const;

const STOPPED_CHECK = {
  key: "k",
  productId: "p",
  repository: "acme/web",
  name: "audit",
} as const;

const ENTRIES: readonly Attention[] = [
  { key: "k", kind: "start_blocked", reason: "gh_missing" },
  { ...ITEM, kind: "decision_needed", reason: "ci_files_changed" },
  { ...ITEM, kind: "decision_needed", reason: "factory_stopped" },
  { ...ITEM, kind: "input_needed" },
  {
    ...ITEM,
    kind: "repeated_failure",
    failureKind: "checks_failed",
    stopped: false,
  },
  {
    ...ITEM,
    kind: "repeated_failure",
    failureKind: "checks_failed",
    stopped: true,
  },
  { ...ITEM, kind: "change_request_failed", failureKind: "checks_failed" },
  { ...ITEM, kind: "change_request_answered" },
  { ...ITEM, kind: "change_request_declined" },
  { ...ITEM, kind: "comment_intake_paused" },
  { ...ITEM, kind: "investigation_reported" },
  { ...ITEM, kind: "review_reported" },
  { ...ITEM, kind: "reply_held" },
  { ...ITEM, kind: "pull_request_conflicting" },
  {
    ...ITEM,
    kind: "pull_request_ci_failed",
    cause: null,
    reason: null,
  },
  ...SCHEDULED_CHECK_BLOCKS.map((reason): Attention => ({
    ...STOPPED_CHECK,
    kind: "scheduled_check_stopped",
    reason,
  })),
  {
    key: "k",
    kind: "internal_error_surge",
    startedAt: "2026-12-24T06:04:00.000Z",
  },
  { ...ITEM, kind: "post_merge_problem", problem: "ci_failed" },
  { ...ITEM, kind: "post_merge_problem", problem: "ci_pending" },
];

describe("the words for what waits for a person", () => {
  test.each(ENTRIES.map((entry) => [entry.kind, entry] as const))(
    "are the title of the notification (%s)",
    (_kind, entry) => {
      expect(attentionWords(entry)).toBe(attentionText(entry).title);
    },
  );

  test("are the ones of the row for a changed Issue", () => {
    expect(
      attentionWords({
        ...ITEM,
        kind: "issue_changed",
        bodyEdited: true,
        newComments: 2,
      }),
    ).toBe(ISSUE_CHANGED_ROW_TEXT);
  });

  test("name the backlog without the counts", () => {
    expect(
      attentionWords({
        key: "k",
        kind: "review_backlog",
        inReviewCount: 3,
        awaitingInputCount: 0,
        gateReviewCount: 0,
      }),
    ).toBe(IDLE_WORDS.review_backlog);
  });
});
