import { describe, expect, test } from "bun:test";

import {
  asksOnlyToResolveConflict,
  asksToResolveConflict,
  AUTO_CONFLICT_ENTRY_BODY,
  CHANGE_REQUEST_ENTRY_KINDS,
  type ChangeRequestEntryKind,
  type ChangeRequestReplyKind,
  CONFLICT_ENTRY_BODY,
  entryLocation,
  HUMAN_ENTRY_KINDS,
  isChangeRequestEntryKind,
  isChangeRequestReplyKind,
  isConflictEntryKind,
  isFactoryEntryKind,
  isGithubEntryKind,
  isHumanEntryKind,
  judgeChangeRequest,
  judgeNoCommitEnding,
  type NoCommitEnding,
  validateChangeRequestContent,
} from "@/server/domain/change-request";
import {
  DESCRIPTION_MAX_LENGTH,
  type WorkItemKind,
  type WorkItemStatus,
} from "@/server/domain/work-item";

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
    ["review_comment", true],
    ["review", true],
    ["issue_comment", true],
    ["human", false],
    ["", false],
  ])("answers for %p", (value, expected) => {
    expect(isChangeRequestEntryKind(value)).toBe(expected);
  });
});

describe("isHumanEntryKind", () => {
  test.each<[ChangeRequestEntryKind, boolean]>([
    ["screen", true],
    ["conflict", true],
    ["auto_conflict", false],
    ["review_comment", false],
    ["review", false],
    ["issue_comment", false],
  ])("answers for %p", (kind, expected) => {
    expect(isHumanEntryKind(kind)).toBe(expected);
  });

  test("agrees with the list of the human kinds", () => {
    expect([...HUMAN_ENTRY_KINDS]).toEqual(["screen", "conflict"]);
  });
});

describe("isGithubEntryKind", () => {
  test.each<[ChangeRequestEntryKind, boolean]>([
    ["screen", false],
    ["conflict", false],
    ["auto_conflict", false],
    ["review_comment", true],
    ["review", true],
    ["issue_comment", true],
  ])("answers for %p", (kind, expected) => {
    expect(isGithubEntryKind(kind)).toBe(expected);
  });
});

describe("isFactoryEntryKind", () => {
  test.each<[ChangeRequestEntryKind, boolean]>([
    ["screen", false],
    ["conflict", false],
    ["auto_conflict", true],
    ["review_comment", false],
    ["review", false],
    ["issue_comment", false],
  ])("answers for %p", (kind, expected) => {
    expect(isFactoryEntryKind(kind)).toBe(expected);
  });
});

describe("the classes of the entry kinds", () => {
  test.each(CHANGE_REQUEST_ENTRY_KINDS)(
    "puts %s in exactly one of the human, GitHub and factory classes",
    (kind) => {
      const classes = [
        isHumanEntryKind(kind),
        isGithubEntryKind(kind),
        isFactoryEntryKind(kind),
      ].filter(Boolean);

      expect(classes).toHaveLength(1);
    },
  );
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
