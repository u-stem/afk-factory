import { describe, expect, test } from "bun:test";

import type { ChangeRequestEntry } from "@/server/domain/change-request";
import {
  AUTOMATED_REVISION_LIMIT,
  automatedStreak,
  carriedEntriesOf,
  judgeCommentIntake,
} from "@/server/domain/comment-intake";

const AT = new Date("2026-12-09T00:00:00.000Z");

function entry(
  id: string,
  overrides: Partial<ChangeRequestEntry> = {},
): ChangeRequestEntry {
  return {
    id,
    kind: "screen",
    github: null,
    body: id,
    reply: null,
    ...overrides,
  };
}

function fromGithub(
  id: string,
  overrides: Partial<ChangeRequestEntry> = {},
): ChangeRequestEntry {
  return entry(id, {
    kind: "issue_comment",
    github: {
      nodeId: `IC_${id}`,
      databaseId: 1,
      threadNodeId: null,
      path: null,
      line: null,
      originalLine: null,
      startLine: null,
      diffHunk: null,
      commitOid: null,
      outdated: false,
      inForeignThread: false,
      commentedAt: AT,
    },
    ...overrides,
  });
}

describe("automatedStreak", () => {
  test("is zero when no request started a run", () => {
    expect(automatedStreak([])).toBe(0);
  });

  const COUNTED = { hasHumanEntry: false, countsTowardStreak: true };
  const HUMAN = { hasHumanEntry: true, countsTowardStreak: false };
  const FINDINGS_ONLY = { hasHumanEntry: false, countsTowardStreak: false };

  test("counts the requests that hold no entry that a person typed", () => {
    expect(automatedStreak([COUNTED, COUNTED])).toBe(2);
  });

  test("stops at the newest request that holds an entry that a person typed", () => {
    expect(automatedStreak([COUNTED, HUMAN, COUNTED])).toBe(1);
  });

  test("is zero when the newest request holds an entry that a person typed", () => {
    expect(automatedStreak([HUMAN, COUNTED])).toBe(0);
  });

  test("does not count a request of review findings only", () => {
    expect(automatedStreak([COUNTED, FINDINGS_ONLY, COUNTED])).toBe(2);
  });

  test("does not stop at a request of review findings only", () => {
    expect(automatedStreak([FINDINGS_ONLY, COUNTED, HUMAN, COUNTED])).toBe(1);
  });

  test("is zero when only review findings started runs", () => {
    expect(automatedStreak([FINDINGS_ONLY, FINDINGS_ONLY])).toBe(0);
  });
});

describe("judgeCommentIntake", () => {
  test("is active below the limit", () => {
    expect(
      judgeCommentIntake({
        streak: AUTOMATED_REVISION_LIMIT - 1,
        limit: AUTOMATED_REVISION_LIMIT,
        queuedHasHumanEntry: false,
        hold: null,
      }),
    ).toBe("active");
  });

  test("pauses at the limit", () => {
    expect(
      judgeCommentIntake({
        streak: AUTOMATED_REVISION_LIMIT,
        limit: AUTOMATED_REVISION_LIMIT,
        queuedHasHumanEntry: false,
        hold: null,
      }),
    ).toBe("paused_limit");
  });

  test("does not pause at the limit when a queued request holds what a person typed", () => {
    expect(
      judgeCommentIntake({
        streak: AUTOMATED_REVISION_LIMIT,
        limit: AUTOMATED_REVISION_LIMIT,
        queuedHasHumanEntry: true,
        hold: null,
      }),
    ).toBe("active");
  });

  test("pauses when the head is held", () => {
    expect(
      judgeCommentIntake({
        streak: 0,
        limit: AUTOMATED_REVISION_LIMIT,
        queuedHasHumanEntry: false,
        hold: "head",
      }),
    ).toBe("paused_head");
  });

  test("pauses when the comments cannot be read in one round", () => {
    expect(
      judgeCommentIntake({
        streak: 0,
        limit: AUTOMATED_REVISION_LIMIT,
        queuedHasHumanEntry: false,
        hold: "overflow",
      }),
    ).toBe("paused_overflow");
  });

  test("reports the limit before the head", () => {
    expect(
      judgeCommentIntake({
        streak: AUTOMATED_REVISION_LIMIT,
        limit: AUTOMATED_REVISION_LIMIT,
        queuedHasHumanEntry: false,
        hold: "head",
      }),
    ).toBe("paused_limit");
  });
});

function fromFinding(
  id: string,
  overrides: Partial<ChangeRequestEntry> = {},
): ChangeRequestEntry {
  return entry(id, {
    kind: "review_finding",
    finding: {
      reviewRunId: "run-review",
      index: 0,
      reviewedHeadSha: "a".repeat(40),
      label: "imo",
      depth: null,
      path: "src/a.ts",
      line: 3,
      title: `Title of ${id}`,
    },
    ...overrides,
  });
}

describe("carriedEntriesOf", () => {
  test("keeps the GitHub comments, in order", () => {
    expect(
      carriedEntriesOf({
        entries: [fromGithub("a"), entry("typed"), fromGithub("b")],
      }).map((kept) => kept.id),
    ).toEqual(["a", "b"]);
  });

  test("keeps the comments that have a reply", () => {
    expect(
      carriedEntriesOf({
        entries: [
          fromGithub("a", {
            reply: { kind: "answer", body: "Because.", repliedAt: AT },
          }),
        ],
      }).map((kept) => kept.id),
    ).toEqual(["a"]);
  });

  test("drops the reply of a comment", () => {
    expect(
      carriedEntriesOf({
        entries: [
          fromGithub("a", {
            reply: { kind: "fix", body: "Done.", repliedAt: AT },
          }),
        ],
      })[0],
    ).not.toHaveProperty("reply");
  });

  test("keeps the origin of a comment", () => {
    expect(carriedEntriesOf({ entries: [fromGithub("a")] })[0]).toEqual(
      expect.objectContaining({
        id: "a",
        kind: "issue_comment",
        body: "a",
        github: fromGithub("a").github,
      }),
    );
  });

  test("keeps the findings of a review next to the comments, in order", () => {
    expect(
      carriedEntriesOf({
        entries: [fromGithub("a"), fromFinding("f"), entry("typed")],
      }).map((kept) => kept.id),
    ).toEqual(["a", "f"]);
  });

  test("keeps the origin of a finding", () => {
    expect(
      carriedEntriesOf({ entries: [fromFinding("f")] })[0]?.finding,
    ).toEqual(fromFinding("f").finding);
  });

  test("drops the reply of a finding", () => {
    expect(
      carriedEntriesOf({
        entries: [
          fromFinding("f", {
            reply: { kind: "fix", body: "Done.", repliedAt: AT },
          }),
        ],
      })[0],
    ).not.toHaveProperty("reply");
  });

  test("drops what the factory queued to resolve a conflict", () => {
    expect(
      carriedEntriesOf({ entries: [entry("auto", { kind: "auto_conflict" })] }),
    ).toEqual([]);
  });

  test("gives a comment no origin of a finding", () => {
    expect(
      carriedEntriesOf({ entries: [fromGithub("a")] })[0],
    ).not.toHaveProperty("finding");
  });
});
