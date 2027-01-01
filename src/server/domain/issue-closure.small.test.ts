import { describe, expect, test } from "bun:test";

import { FACTORY_POST_MARKER } from "@/server/domain/github-comment";
import {
  CLOSE_ISSUE_EXPIRY_MS,
  isClosureExpired,
  issueCloseStateOf,
  issueClosingNoticeText,
} from "@/server/domain/issue-closure";

const AT = new Date("2026-12-11T00:00:00.000Z");
const LATER = new Date("2026-12-11T00:10:00.000Z");

describe("issueCloseStateOf", () => {
  test.each([
    ["no record", undefined, "keep_open"],
    [
      "a request that nothing has settled",
      { requestedAt: AT, commentedAt: null, closedAt: null, gaveUpAt: null },
      "pending",
    ],
    [
      "a request with only the comment written",
      { requestedAt: AT, commentedAt: LATER, closedAt: null, gaveUpAt: null },
      "pending",
    ],
    [
      "a request that closed the Issue",
      { requestedAt: AT, commentedAt: LATER, closedAt: LATER, gaveUpAt: null },
      "closed",
    ],
    [
      "a request that gave up",
      { requestedAt: AT, commentedAt: null, closedAt: null, gaveUpAt: LATER },
      "failed",
    ],
    [
      "a request that closed before it gave up",
      { requestedAt: AT, commentedAt: null, closedAt: AT, gaveUpAt: LATER },
      "closed",
    ],
  ] as const)("reads %s", (_case, record, expected) => {
    expect(issueCloseStateOf(record)).toBe(expected);
  });
});

describe("issueClosingNoticeText", () => {
  test("starts with the mark of a comment that the factory wrote", () => {
    expect(issueClosingNoticeText(7).split("\n")[0]).toBe(FACTORY_POST_MARKER);
  });

  test("names the work item in the form of the screen", () => {
    expect(issueClosingNoticeText(7)).toContain("タスク AFK-7 を");
  });

  test("says that the Issue was closed, as the comment is written after the close", () => {
    expect(issueClosingNoticeText(7).split("\n")[2]).toBe(
      "エージェントがすでに解消済みで変更は不要と結論したためです。この Issue を閉じました。",
    );
  });

  test("says that every child is done, for a parent that was split", () => {
    const text = issueClosingNoticeText(7, "children_done").split("\n");

    expect(text).toEqual([
      FACTORY_POST_MARKER,
      "afktory がこの Issue のタスク AFK-7 を完了にしました。",
      "タスクを分けたサブタスクが、すべて完了したためです。この Issue を閉じました。",
    ]);
  });

  test("never puts a hash before a number", () => {
    expect(issueClosingNoticeText(7)).not.toContain("#");
  });

  describe("for an Issue left open after the merge", () => {
    const text = issueClosingNoticeText(7, "left_open_after_merge");

    test("says that the merge completed the item and that the user chose to close the Issue", () => {
      expect(text.split("\n")).toEqual([
        FACTORY_POST_MARKER,
        "afktory がこの Issue のタスク AFK-7 を、PR のマージで完了にしました。",
        "その後も Issue が開いていたので、利用者が選んで、この Issue を閉じました。",
      ]);
    });

    test.each(["変更不要", "#"])("does not contain %s", (part) => {
      expect(text).not.toContain(part);
    });
  });

  test("does not say who chose to close an Issue that stayed open", () => {
    expect(issueClosingNoticeText(7, "left_open_after_merge")).toContain(
      "その後も Issue が開いていたので、この Issue を閉じました。",
    );
  });
});

describe("isClosureExpired", () => {
  test("is false at the limit", () => {
    expect(
      isClosureExpired(AT, new Date(AT.getTime() + CLOSE_ISSUE_EXPIRY_MS)),
    ).toBe(false);
  });

  test("is true after the limit", () => {
    expect(
      isClosureExpired(AT, new Date(AT.getTime() + CLOSE_ISSUE_EXPIRY_MS + 1)),
    ).toBe(true);
  });
});
