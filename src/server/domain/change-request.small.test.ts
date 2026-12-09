import { describe, expect, test } from "bun:test";

import {
  isChangeRequestEntryKind,
  judgeChangeRequest,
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
    ["review_comment", true],
    ["review", true],
    ["issue_comment", true],
    ["human", false],
    ["", false],
  ])("answers for %p", (value, expected) => {
    expect(isChangeRequestEntryKind(value)).toBe(expected);
  });
});

describe("judgeChangeRequest", () => {
  function judge(
    status: WorkItemStatus,
    kind: WorkItemKind,
    hasQueuedRequest = false,
  ) {
    return judgeChangeRequest({ status, kind }, hasQueuedRequest);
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

  test("refuses an item that has a queued request", () => {
    expect(judge("in_review", "feature", true)).toEqual({
      ok: false,
      reason: "change_request_queued",
    });
  });

  test("names the status first when an item is not in review and has a queued request", () => {
    expect(judge("running", "setup", true)).toEqual({
      ok: false,
      reason: "not_change_requestable",
    });
  });
});
