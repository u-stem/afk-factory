import { describe, expect, test } from "bun:test";

import {
  answersEntryQuestion,
  asksOnlyToResolveConflict,
  asksToResolveConflict,
  AUTO_CONFLICT_ENTRY_BODY,
  CHANGE_REQUEST_ENTRY_KINDS,
  CHANGE_REQUEST_REPLY_KINDS,
  type ChangeRequestEntryKind,
  type ChangeRequestReplyKind,
  CONFLICT_ENTRY_BODY,
  delegatedMayChangeConditions,
  entryKindsAnswering,
  entryLocation,
  type EntryQuestion,
  everyEntryAnswers,
  findingLocation,
  type FindingPlacement,
  findingPlacementOf,
  isAutoCiOnly,
  isChangeRequestEntryKind,
  isChangeRequestReplyKind,
  isCiEntryKind,
  isConflictEntryKind,
  isFindingEntryKind,
  isFindingOnly,
  isGithubEntryKind,
  isSeenByAsker,
  isUnwrittenReply,
  judgeChangeRequest,
  judgeNoCommitEnding,
  limitedReplyBody,
  type NoCommitEnding,
  saysFixed,
  someEntryAnswers,
  validateChangeRequestContent,
  yieldsToReview,
} from "@/server/domain/change-request";
import {
  DESCRIPTION_MAX_LENGTH,
  type WorkItemKind,
  type WorkItemStatus,
} from "@/server/domain/work-item";

describe("CHANGE_REQUEST_REPLY_KINDS", () => {
  test("names the three kinds of a reply, which the agent is asked to pick from", () => {
    expect([...CHANGE_REQUEST_REPLY_KINDS]).toEqual([
      "fix",
      "answer",
      "decline",
    ]);
  });
});

describe("validateChangeRequestContent", () => {
  test("returns the content without the surrounding whitespace", () => {
    expect(validateChangeRequestContent("  Fix the title.\n")).toEqual({
      ok: true,
      value: "Fix the title.",
    });
  });

  test.each([
    ["an empty text", ""],
    ["only whitespace", " \n\t "],
  ])("requires a content (%s)", (_case, content) => {
    expect(validateChangeRequestContent(content)).toEqual({
      ok: false,
      errors: [{ field: "content", code: "required" }],
    });
  });

  test("accepts a content of the maximum length", () => {
    const content = "a".repeat(DESCRIPTION_MAX_LENGTH);

    expect(validateChangeRequestContent(content).ok).toBe(true);
  });

  test("refuses a content over the maximum length of a description", () => {
    const content = "a".repeat(DESCRIPTION_MAX_LENGTH + 1);

    expect(validateChangeRequestContent(content)).toEqual({
      ok: false,
      errors: [
        { field: "content", code: "too_long", max: DESCRIPTION_MAX_LENGTH },
      ],
    });
  });

  test("measures the length in graphemes, not in UTF-16 units", () => {
    const content = "👨‍👩‍👧".repeat(DESCRIPTION_MAX_LENGTH);

    expect(validateChangeRequestContent(content).ok).toBe(true);
  });

  test("does not count the whitespace that it removes", () => {
    const content = ` ${"a".repeat(DESCRIPTION_MAX_LENGTH)} `;

    expect(validateChangeRequestContent(content).ok).toBe(true);
  });
});

describe("isChangeRequestEntryKind", () => {
  test.each([
    ["screen", true],
    ["conflict", true],
    ["auto_conflict", true],
    ["auto_ci", true],
    ["review_comment", true],
    ["review", true],
    ["issue_comment", true],
    ["review_finding", true],
    ["human", false],
    ["", false],
  ])("answers for %p", (value, expected) => {
    expect(isChangeRequestEntryKind(value)).toBe(expected);
  });
});

describe("isGithubEntryKind", () => {
  test.each<[ChangeRequestEntryKind, boolean]>([
    ["screen", false],
    ["conflict", false],
    ["auto_conflict", false],
    ["auto_ci", false],
    ["review_comment", true],
    ["review", true],
    ["issue_comment", true],
    ["review_finding", false],
  ])("answers for %p", (kind, expected) => {
    expect(isGithubEntryKind(kind)).toBe(expected);
  });
});

describe("isCiEntryKind", () => {
  test.each(CHANGE_REQUEST_ENTRY_KINDS)("answers for %s", (kind) => {
    expect(isCiEntryKind(kind)).toBe(kind === "auto_ci");
  });
});

describe("isAutoCiOnly", () => {
  test.each<[string, readonly ChangeRequestEntryKind[], boolean]>([
    ["no entry", [], false],
    ["a fix of the failed CI", ["auto_ci"], true],
    ["a typed entry next to it", ["auto_ci", "screen"], false],
    ["an automatic resolution", ["auto_conflict"], false],
  ])("answers for %s", (_case, kinds, expected) => {
    expect(isAutoCiOnly(kinds.map((kind) => ({ kind })))).toBe(expected);
  });
});

describe("yieldsToReview", () => {
  test.each<[string, readonly ChangeRequestEntryKind[], boolean]>([
    ["no entry", [], false],
    ["an automatic resolution", ["auto_conflict"], true],
    ["a fix of the failed CI", ["auto_ci"], true],
    ["a comment next to the fix", ["auto_ci", "issue_comment"], false],
    ["a resolution that a human asked for", ["conflict"], false],
    ["both resolutions", ["auto_conflict", "conflict"], false],
    ["a comment next to it", ["auto_conflict", "issue_comment"], false],
    ["findings", ["review_finding"], false],
  ])("answers for %s", (_case, kinds, expected) => {
    expect(yieldsToReview(kinds.map((kind) => ({ kind })))).toBe(expected);
  });
});

describe("findingPlacementOf", () => {
  const SINGLE = {
    screen: "wait",
    conflict: "wait",
    auto_conflict: "replace",
    auto_ci: "replace",
    review_comment: "wait",
    review: "wait",
    issue_comment: "wait",
    review_finding: "append",
    delegated: "wait",
    delegated_conflict: "wait",
  } as const satisfies Record<ChangeRequestEntryKind, FindingPlacement>;

  test.each(CHANGE_REQUEST_ENTRY_KINDS)(
    "places the findings by the kind of a request of only %s",
    (kind) => {
      expect(findingPlacementOf([{ kind }, { kind }])).toBe(SINGLE[kind]);
    },
  );

  test.each<[string, readonly ChangeRequestEntryKind[], FindingPlacement]>([
    ["no entry", [], "append"],
    ["findings and a typed entry", ["review_finding", "screen"], "wait"],
    [
      "the resolution of the factory and a comment",
      ["auto_conflict", "review_comment"],
      "wait",
    ],
    [
      "the resolution of the factory and findings",
      ["auto_conflict", "review_finding"],
      "wait",
    ],
  ])("places the findings for %s", (_case, kinds, expected) => {
    expect(findingPlacementOf(kinds.map((kind) => ({ kind })))).toBe(expected);
  });
});

describe("isFindingEntryKind", () => {
  test.each<[ChangeRequestEntryKind, boolean]>([
    ["screen", false],
    ["conflict", false],
    ["auto_conflict", false],
    ["auto_ci", false],
    ["review_comment", false],
    ["review", false],
    ["issue_comment", false],
    ["review_finding", true],
    ["delegated", false],
    ["delegated_conflict", false],
  ])("answers for %p", (kind, expected) => {
    expect(isFindingEntryKind(kind)).toBe(expected);
  });
});

// 呼び出しごとの問いの答え。種別の抜けは、型が許さない。
describe("the questions of the entry kinds, one for each place that asks", () => {
  const TABLE: Record<
    EntryQuestion,
    Record<ChangeRequestEntryKind, boolean>
  > = {
    startsWithoutAutoRun: {
      screen: true,
      conflict: true,
      auto_conflict: false,
      auto_ci: false,
      review_comment: false,
      review: false,
      issue_comment: false,
      review_finding: false,
      delegated: true,
      delegated_conflict: true,
    },
    isQueuedByFactory: {
      screen: false,
      conflict: false,
      auto_conflict: true,
      auto_ci: true,
      review_comment: false,
      review: false,
      issue_comment: false,
      review_finding: true,
      delegated: false,
      delegated_conflict: false,
    },
    skipsHeadCheck: {
      screen: true,
      conflict: true,
      auto_conflict: false,
      auto_ci: false,
      review_comment: false,
      review: false,
      issue_comment: false,
      review_finding: false,
      delegated: true,
      delegated_conflict: true,
    },
    isHumanAsk: {
      screen: true,
      conflict: true,
      auto_conflict: false,
      auto_ci: false,
      review_comment: false,
      review: false,
      issue_comment: false,
      review_finding: false,
      delegated: false,
      delegated_conflict: false,
    },
    needsReviewCheck: {
      screen: false,
      conflict: false,
      auto_conflict: true,
      auto_ci: false,
      review_comment: false,
      review: false,
      issue_comment: false,
      review_finding: true,
      delegated: true,
      delegated_conflict: true,
    },
    resetsAutomatedStreak: {
      screen: true,
      conflict: true,
      auto_conflict: false,
      auto_ci: false,
      review_comment: false,
      review: false,
      issue_comment: false,
      review_finding: false,
      delegated: false,
      delegated_conflict: false,
    },
    countsTowardAutomatedStreak: {
      screen: false,
      conflict: false,
      auto_conflict: true,
      auto_ci: true,
      review_comment: true,
      review: true,
      issue_comment: true,
      review_finding: false,
      delegated: true,
      delegated_conflict: true,
    },
    isCountedAsHumanRequest: {
      screen: true,
      conflict: true,
      auto_conflict: false,
      auto_ci: false,
      review_comment: true,
      review: true,
      issue_comment: true,
      review_finding: false,
      delegated: true,
      delegated_conflict: true,
    },
    isCarriedOver: {
      screen: false,
      conflict: false,
      auto_conflict: false,
      auto_ci: false,
      review_comment: true,
      review: true,
      issue_comment: true,
      review_finding: true,
      delegated: false,
      delegated_conflict: false,
    },
    isSkippedForCarryOver: {
      screen: false,
      conflict: false,
      auto_conflict: true,
      auto_ci: true,
      review_comment: false,
      review: false,
      issue_comment: false,
      review_finding: false,
      delegated: false,
      delegated_conflict: false,
    },
    isHandedToReview: {
      screen: true,
      conflict: false,
      auto_conflict: false,
      auto_ci: false,
      review_comment: true,
      review: true,
      issue_comment: true,
      review_finding: false,
      delegated: true,
      delegated_conflict: false,
    },
    isAskedByPerson: {
      screen: true,
      conflict: true,
      auto_conflict: false,
      auto_ci: false,
      review_comment: true,
      review: true,
      issue_comment: true,
      review_finding: false,
      delegated: true,
      delegated_conflict: true,
    },
    yieldsToFindings: {
      screen: false,
      conflict: false,
      auto_conflict: true,
      auto_ci: true,
      review_comment: false,
      review: false,
      issue_comment: false,
      review_finding: false,
      delegated: false,
      delegated_conflict: false,
    },
    keepsPullRequestOpen: {
      screen: true,
      conflict: true,
      auto_conflict: false,
      auto_ci: false,
      review_comment: true,
      review: true,
      issue_comment: true,
      review_finding: false,
      delegated: false,
      delegated_conflict: false,
    },
  };

  const QUESTIONS: readonly EntryQuestion[] = [
    "startsWithoutAutoRun",
    "isQueuedByFactory",
    "skipsHeadCheck",
    "isHumanAsk",
    "resetsAutomatedStreak",
    "countsTowardAutomatedStreak",
    "isCountedAsHumanRequest",
    "isCarriedOver",
    "isSkippedForCarryOver",
    "isHandedToReview",
    "isAskedByPerson",
    "yieldsToFindings",
    "keepsPullRequestOpen",
  ];

  const CASES = QUESTIONS.flatMap((question) =>
    CHANGE_REQUEST_ENTRY_KINDS.map(
      (kind) => [question, kind, TABLE[question][kind]] as const,
    ),
  );

  test.each(CASES)("%s for %s is %p", (question, kind, expected) => {
    expect(answersEntryQuestion(question, kind)).toBe(expected);
  });

  test("never lets a review finding start without auto run", () => {
    expect(answersEntryQuestion("startsWithoutAutoRun", "review_finding")).toBe(
      false,
    );
  });

  test("never lets a review finding skip the head check", () => {
    expect(answersEntryQuestion("skipsHeadCheck", "review_finding")).toBe(
      false,
    );
  });

  test("never lets a review finding reset the streak of the comments", () => {
    expect(
      answersEntryQuestion("resetsAutomatedStreak", "review_finding"),
    ).toBe(false);
  });

  test("never lets a review finding count toward the streak of the comments", () => {
    expect(
      answersEntryQuestion("countsTowardAutomatedStreak", "review_finding"),
    ).toBe(false);
  });

  test("does not count a review finding as a request of a person", () => {
    expect(
      answersEntryQuestion("isCountedAsHumanRequest", "review_finding"),
    ).toBe(false);
  });

  test("lists the kinds that answer yes", () => {
    expect(entryKindsAnswering("isQueuedByFactory")).toEqual([
      "auto_conflict",
      "auto_ci",
      "review_finding",
    ]);
  });
});

describe("someEntryAnswers and everyEntryAnswers", () => {
  const FINDING = { kind: "review_finding" as const };
  const SCREEN = { kind: "screen" as const };

  test("is yes for a request that holds one entry that starts without auto run", () => {
    expect(someEntryAnswers("startsWithoutAutoRun", [FINDING, SCREEN])).toBe(
      true,
    );
  });

  test("is no for a request of review findings only", () => {
    expect(someEntryAnswers("startsWithoutAutoRun", [FINDING, FINDING])).toBe(
      false,
    );
  });

  test("is yes when every entry is queued by the factory", () => {
    expect(
      everyEntryAnswers("isQueuedByFactory", [
        FINDING,
        { kind: "auto_conflict" },
      ]),
    ).toBe(true);
  });

  test("is no when a person's entry is among them", () => {
    expect(everyEntryAnswers("isQueuedByFactory", [FINDING, SCREEN])).toBe(
      false,
    );
  });
});

describe("findingLocation", () => {
  test("writes the file and the line", () => {
    expect(findingLocation({ path: "src/a.ts", line: 12 })).toBe("src/a.ts:12");
  });

  test("writes only the file when the finding has no line", () => {
    expect(findingLocation({ path: "src/a.ts", line: null })).toBe("src/a.ts");
  });

  test("has no place for a finding of the whole pull request", () => {
    expect(findingLocation({ path: null, line: null })).toBeUndefined();
  });
});

describe("limitedReplyBody", () => {
  test.each([
    ["budget_exceeded", "金額"],
    ["time_exceeded", "時間"],
  ] as const)("says that no reply was written on %s", (limit, label) => {
    expect(limitedReplyBody(limit)).toBe(
      `実行が${label}の上限に達したため、この依頼への返事を書けませんでした。依頼に応えているかは、PR のコミットで確認してください。`,
    );
  });
});

describe("isUnwrittenReply and saysFixed", () => {
  test.each([
    ["the reply at the budget", "fix", limitedReplyBody("budget_exceeded")],
    ["the reply at the time limit", "fix", limitedReplyBody("time_exceeded")],
  ] as const)("tells %s from a fix", (_case, kind, body) => {
    const reply = { kind, body };

    expect([isUnwrittenReply(reply), saysFixed(reply)]).toEqual([true, false]);
  });

  test("takes a reply that was written as a fix", () => {
    const reply = { kind: "fix", body: "Renamed it." } as const;

    expect([isUnwrittenReply(reply), saysFixed(reply)]).toEqual([false, true]);
  });

  test("takes an answer as neither", () => {
    const reply = {
      kind: "answer",
      body: limitedReplyBody("budget_exceeded"),
    } as const;

    expect([isUnwrittenReply(reply), saysFixed(reply)]).toEqual([false, false]);
  });
});

describe("AUTO_CONFLICT_ENTRY_BODY", () => {
  test("is the fixed text of a request that the factory queued by itself", () => {
    expect(AUTO_CONFLICT_ENTRY_BODY).toBe(
      "PR と既定のブランチの衝突を解消してください。（ファクトリーが自動で並べた依頼です）",
    );
  });
});

describe("CONFLICT_ENTRY_BODY", () => {
  test("is the fixed text of a request to resolve the conflict", () => {
    expect(CONFLICT_ENTRY_BODY).toBe(
      "PR と既定のブランチの衝突を解消してください。",
    );
  });
});

describe("judgeChangeRequest", () => {
  function judge(status: WorkItemStatus, kind: WorkItemKind) {
    return judgeChangeRequest({ status, kind });
  }

  test.each([["feature"], ["bug"], ["chore"]] as const)(
    "accepts an item in review (%s)",
    (kind) => {
      expect(judge("in_review", kind)).toEqual({ ok: true });
    },
  );

  test.each([
    ["todo"],
    ["on_hold"],
    ["running"],
    ["paused"],
    ["done"],
    ["canceled"],
    ["failed"],
  ] as const)("refuses an item that is not in review (%s)", (status) => {
    expect(judge(status, "feature")).toEqual({
      ok: false,
      reason: "not_change_requestable",
    });
  });

  test("refuses an item of the setup kind", () => {
    expect(judge("in_review", "setup")).toEqual({
      ok: false,
      reason: "setup_not_change_requestable",
    });
  });

  test("refuses an item of the investigation kind", () => {
    expect(judge("in_review", "investigation")).toEqual({
      ok: false,
      reason: "not_change_requestable",
    });
  });

  test("names the status first when an item is not in review and is of the setup kind", () => {
    expect(judge("running", "setup")).toEqual({
      ok: false,
      reason: "not_change_requestable",
    });
  });
});

describe("isChangeRequestReplyKind", () => {
  test.each(["fix", "answer", "decline"])("accepts %s", (kind) => {
    expect(isChangeRequestReplyKind(kind)).toBe(true);
  });

  test("refuses a kind the factory does not know", () => {
    expect(isChangeRequestReplyKind("propose")).toBe(false);
  });
});

describe("judgeNoCommitEnding", () => {
  test.each<
    [string, readonly ChangeRequestReplyKind[], NoCommitEnding | undefined]
  >([
    ["every reply is an answer", ["answer", "answer"], "request_answered"],
    ["a decline sits among answers", ["answer", "decline"], "request_declined"],
    ["every reply is a decline", ["decline"], "request_declined"],
    ["a fix is the only reply", ["fix"], undefined],
    ["a fix sits among declines", ["decline", "fix"], undefined],
    ["there is no reply", [], undefined],
  ])("%s", (_case, kinds, ending) => {
    expect(judgeNoCommitEnding(kinds)).toBe(ending);
  });
});

describe("entryLocation", () => {
  function place(
    overrides: {
      path?: string | null;
      line?: number | null;
      originalLine?: number | null;
      startLine?: number | null;
    } = {},
  ) {
    return {
      path: "src/a.ts",
      line: 12,
      originalLine: 10,
      startLine: null,
      ...overrides,
    };
  }

  test("writes the file and the line", () => {
    expect(entryLocation(place())).toBe("src/a.ts:12");
  });

  test("writes the range of a comment on several lines", () => {
    expect(entryLocation(place({ startLine: 9 }))).toBe("src/a.ts:9-12");
  });

  test("writes the line once when the range is one line", () => {
    expect(entryLocation(place({ startLine: 12 }))).toBe("src/a.ts:12");
  });

  test("writes the line at the time of the comment when the line is gone", () => {
    expect(entryLocation(place({ line: null }))).toBe("src/a.ts:10");
  });

  test("writes only the file when the comment has no line", () => {
    expect(entryLocation(place({ line: null, originalLine: null }))).toBe(
      "src/a.ts",
    );
  });

  test("has no place for a comment without a file", () => {
    expect(entryLocation(place({ path: null }))).toBeUndefined();
  });
});

describe("asksToResolveConflict", () => {
  test("is true when one of the entries asks to resolve the conflict", () => {
    expect(
      asksToResolveConflict([{ kind: "screen" }, { kind: "conflict" }]),
    ).toBe(true);
  });

  test("is true for an entry that the factory queued by itself", () => {
    expect(asksToResolveConflict([{ kind: "auto_conflict" }])).toBe(true);
  });

  test("is false for the entries of the other kinds", () => {
    expect(
      asksToResolveConflict([
        { kind: "screen" },
        { kind: "review_comment" },
        { kind: "review" },
        { kind: "issue_comment" },
      ]),
    ).toBe(false);
  });

  test("is false for no entry", () => {
    expect(asksToResolveConflict([])).toBe(false);
  });
});

describe("isConflictEntryKind", () => {
  test.each<[ChangeRequestEntryKind, boolean]>([
    ["conflict", true],
    ["auto_conflict", true],
    ["screen", false],
    ["review_comment", false],
    ["review", false],
    ["issue_comment", false],
  ])("answers for %p", (kind, expected) => {
    expect(isConflictEntryKind(kind)).toBe(expected);
  });
});

describe("asksOnlyToResolveConflict", () => {
  test("is true when every entry asks to resolve the conflict", () => {
    expect(
      asksOnlyToResolveConflict([{ kind: "conflict" }, { kind: "conflict" }]),
    ).toBe(true);
  });

  test("is true when the entries are of the two kinds that ask for the resolution", () => {
    expect(
      asksOnlyToResolveConflict([
        { kind: "conflict" },
        { kind: "auto_conflict" },
      ]),
    ).toBe(true);
  });

  test("is false when an entry is of another kind", () => {
    expect(
      asksOnlyToResolveConflict([{ kind: "conflict" }, { kind: "screen" }]),
    ).toBe(false);
  });

  test("is false for no entry", () => {
    expect(asksOnlyToResolveConflict([])).toBe(false);
  });
});

describe("isFindingOnly", () => {
  // 表の型が、種別の抜けを許さない。
  const EXPECTED: Record<ChangeRequestEntryKind, boolean> = {
    screen: false,
    conflict: false,
    auto_conflict: false,
    auto_ci: false,
    review_comment: false,
    review: false,
    issue_comment: false,
    review_finding: true,
    delegated: false,
    delegated_conflict: false,
  };

  test.each(CHANGE_REQUEST_ENTRY_KINDS)(
    "answers for a request of %s, alone and with a finding",
    (kind) => {
      expect([
        isFindingOnly([{ kind }]),
        isFindingOnly([{ kind: "review_finding" }, { kind }]),
      ]).toEqual([EXPECTED[kind], EXPECTED[kind]]);
    },
  );

  test("is false for a request without entries", () => {
    expect(isFindingOnly([])).toBe(false);
  });
});

describe("isSeenByAsker", () => {
  test.each<[string, ChangeRequestEntryKind[], boolean]>([
    ["a person alone asked", ["screen"], true],
    ["a person asked before the factory queued", ["conflict", "auto_ci"], true],
    ["a person asked after the agent", ["delegated", "conflict"], true],
    ["the agent added after the person", ["conflict", "delegated"], false],
    [
      "the agent asked to resolve after the person",
      ["screen", "delegated_conflict"],
      false,
    ],
    ["only the agent asked", ["delegated"], false],
    ["nobody asked", ["auto_conflict", "issue_comment"], false],
  ])("answers when %s", (_case, kinds, expected) => {
    expect(isSeenByAsker(kinds.map((kind) => ({ kind })))).toBe(expected);
  });
});

describe("delegatedMayChangeConditions", () => {
  test.each<[string, ChangeRequestEntryKind[], boolean, boolean]>([
    ["an agent typed and may approve", ["screen", "delegated"], true, true],
    ["an agent typed but may not approve", ["delegated"], false, false],
    ["a person alone typed", ["screen"], true, false],
    ["an agent only asked to resolve", ["delegated_conflict"], true, false],
  ])("answers when %s", (_case, kinds, documents, expected) => {
    const entries = kinds.map((kind) => ({ kind }));

    expect(delegatedMayChangeConditions(entries, documents)).toBe(expected);
  });
});
