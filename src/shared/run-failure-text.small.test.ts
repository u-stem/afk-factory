import { describe, expect, test } from "bun:test";

import {
  BUDGET_USED_UP_DETAIL_PREFIX as SERVER_BUDGET_USED_UP_DETAIL_PREFIX,
  DECISION_PAUSE_REASONS,
  FIX_NOT_STARTED_DETAIL_PREFIX as SERVER_FIX_NOT_STARTED_DETAIL_PREFIX,
  NO_COMMITS_DETAIL as SERVER_NO_COMMITS_DETAIL,
  PAUSE_REASONS,
} from "@/server/domain/run";
import {
  BUDGET_USED_UP_DETAIL_PREFIX,
  FAILURE_TEXTS,
  FIX_NOT_STARTED_DETAIL_PREFIX,
  isDecisionPauseReason,
  NO_COMMITS_DETAIL,
} from "@/shared/run-failure-text";

describe("NO_COMMITS_DETAIL", () => {
  test("is the sentence that the server writes when the agent made no commits", () => {
    expect(NO_COMMITS_DETAIL).toBe(SERVER_NO_COMMITS_DETAIL);
  });
});

describe("the first sentences of the details that the factory writes before the problems", () => {
  test("is the same for the fix that was not started", () => {
    expect(FIX_NOT_STARTED_DETAIL_PREFIX).toBe(
      SERVER_FIX_NOT_STARTED_DETAIL_PREFIX,
    );
  });

  test("is the same for the budget that was used up", () => {
    expect(BUDGET_USED_UP_DETAIL_PREFIX).toBe(
      SERVER_BUDGET_USED_UP_DETAIL_PREFIX,
    );
  });
});

describe("FAILURE_TEXTS", () => {
  test.each([
    ["conflict_unsupported", "ファクトリーでは解消できない衝突です"],
    ["conflict_unresolved", "衝突を解消できませんでした"],
    [
      "review_state_unsafe",
      "承認か自動マージがあるか、読めなかったため、ファクトリーが並べた修正を進めませんでした",
    ],
  ] as const)(
    "names the failure of a conflict resolution or an automatic fix (%s)",
    (kind, text) => {
      expect(FAILURE_TEXTS[kind]).toBe(text);
    },
  );

  test("ends no text with a full stop, so that a label reads like the others", () => {
    expect(
      Object.values(FAILURE_TEXTS).filter((text) => text.endsWith("。")),
    ).toEqual([]);
  });
});

describe("isDecisionPauseReason", () => {
  test.each(PAUSE_REASONS)(
    "gives the same answer as the server for the reason %s",
    (reason) => {
      expect(isDecisionPauseReason(reason)).toBe(
        DECISION_PAUSE_REASONS.some((candidate) => candidate === reason),
      );
    },
  );

  test("is false for a run that is not paused", () => {
    expect(isDecisionPauseReason(null)).toBe(false);
  });

  test("is false for a word that is not a reason", () => {
    expect(isDecisionPauseReason("toString")).toBe(false);
  });
});
