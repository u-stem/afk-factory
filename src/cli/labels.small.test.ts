import { describe, expect, test } from "bun:test";

import {
  attentionText,
  FAILURE_TEXTS,
  IDLE_TEXTS,
  KIND_LABELS,
  PAUSE_TEXTS,
  PHASE_LABELS,
  RUN_RESULT_LABELS,
  SECTION_ORDER,
  SOURCE_LABELS,
  START_BLOCKER_LABELS,
  STATUS_LABELS,
} from "@/cli/labels";
import {
  FAILURE_LABELS,
  PHASE_LABELS as CLIENT_PHASE_LABELS,
  RUN_RESULT_LABELS as CLIENT_RUN_RESULT_LABELS,
  stallReasonText,
} from "@/client/features/work-items/lib/run-labels";
import { sourceLabel } from "@/client/features/work-items/lib/source-label";
import {
  KIND_LABELS as CLIENT_KIND_LABELS,
  STATUS_LABELS as CLIENT_STATUS_LABELS,
} from "@/client/features/work-items/lib/work-item-labels";
import { SECTION_ORDER as CLIENT_SECTION_ORDER } from "@/client/features/work-items/lib/work-item-sections";
import {
  GH_QUERY_FAILURE_TEXTS,
  GH_TOKEN_REJECTED_TEXT,
} from "@/client/lib/gh-failure-text";
import {
  type AttentionEntry,
  notificationContent,
} from "@/client/lib/notification-content";
import { CI_PAUSE_TEXTS } from "@/client/lib/run-failure-text";
import { START_BLOCKED_TEXTS } from "@/client/lib/start-blocked-text";

function isBlocker(key: string): key is keyof typeof START_BLOCKER_LABELS {
  return Object.hasOwn(START_BLOCKER_LABELS, key);
}

// 画面の言葉と食い違わないことを確かめる。
describe("the words of the CLI", () => {
  test("name the kinds as the screen does", () => {
    expect(KIND_LABELS).toEqual(CLIENT_KIND_LABELS);
  });

  test("name the statuses as the screen does", () => {
    expect(STATUS_LABELS).toEqual(CLIENT_STATUS_LABELS);
  });

  test("order the sections as the screen does", () => {
    expect(SECTION_ORDER).toEqual(CLIENT_SECTION_ORDER);
  });

  test("name the run phases as the screen does", () => {
    expect(PHASE_LABELS).toEqual(CLIENT_PHASE_LABELS);
  });

  test("name the run results as the screen does", () => {
    expect(RUN_RESULT_LABELS).toEqual(CLIENT_RUN_RESULT_LABELS);
  });

  test("give the failure reasons as the screen does", () => {
    expect(FAILURE_TEXTS).toEqual(FAILURE_LABELS);
  });

  test("give the pause reasons as the screen does", () => {
    expect(PAUSE_TEXTS).toMatchObject(CI_PAUSE_TEXTS);
  });

  test("name the entries as the detail screen does", () => {
    expect([sourceLabel("mcp"), sourceLabel("cli")]).toEqual([
      SOURCE_LABELS.mcp,
      SOURCE_LABELS.cli,
    ]);
  });

  test("give the idle reasons as the screen does", () => {
    expect(IDLE_TEXTS).toEqual({
      gh_not_logged_in: START_BLOCKED_TEXTS.gh_not_logged_in,
      leak_scanner_missing: START_BLOCKED_TEXTS.leak_scanner_missing,
      ...GH_QUERY_FAILURE_TEXTS,
      gh_token_rejected: GH_TOKEN_REJECTED_TEXT,
    });
  });

  test.each(Object.keys(START_BLOCKER_LABELS).filter(isBlocker))(
    "give the start blocker the sentence of the list row (%s)",
    (blocker) => {
      expect(
        stallReasonText(
          { status: "todo", run: null, startBlocker: blocker },
          0,
        ),
      ).toBe(START_BLOCKER_LABELS[blocker]);
    },
  );

  test.each(["factory_stopped", "usage_limit"] as const)(
    "give the pause reason the sentence of the list row (%s)",
    (reason) => {
      const run = {
        phase: "implementing",
        fixCount: 0,
        result: "paused",
        failureKind: null,
        startedAt: "2026-12-04T01:00:00.000Z",
        prNumber: null,
        prUrl: null,
        pauseReason: reason,
        resumeRequested: false,
        activeMs: 0,
        pausedMs: 0,
        resumesAt: null,
      } as const;

      expect(
        stallReasonText({ status: "paused", run, startBlocker: null }, 0),
      ).toBe(PAUSE_TEXTS[reason]);
    },
  );
});

describe("attentionText", () => {
  const ENTRIES: readonly AttentionEntry[] = [
    { key: "a", kind: "start_blocked", reason: "not_logged_in" },
    { key: "b", kind: "start_blocked", reason: "login_expired" },
    { key: "c", kind: "start_blocked", reason: "gh_not_logged_in" },
    { key: "d", kind: "start_blocked", reason: "leak_scanner_missing" },
    { key: "e", kind: "start_blocked", reason: "gh_missing" },
    { key: "f", kind: "start_blocked", reason: "gh_unexpected" },
    { key: "g", kind: "start_blocked", reason: "gh_token_rejected" },
    { key: "h", kind: "review_backlog" },
    {
      key: "i",
      kind: "decision_needed",
      reason: "ci_files_changed",
      workItemId: "w",
      title: "ログインを直す",
      productId: null,
    },
    {
      key: "j",
      kind: "decision_needed",
      reason: "ci_exposure",
      workItemId: "w",
      title: "ログインを直す",
      productId: "p",
    },
    {
      key: "k",
      kind: "repeated_failure",
      failureKind: "checks_failed",
      workItemId: "w",
      title: "ログインを直す",
    },
  ];

  test.each(ENTRIES.map((entry) => [entry.kind, entry] as const))(
    "tells it as the browser notification does (%s)",
    (_kind, entry) => {
      const { title, body } = notificationContent(entry);

      expect(attentionText(entry)).toEqual({ title, body });
    },
  );
});
