import { describe, expect, test } from "bun:test";

import { FACTORY_POST_MARKER } from "@/server/domain/github-comment";
import {
  isFactoryComment,
  ISSUE_COMMENT_READ_LIMIT,
  judgeIssueChanges,
  latestChangeAt,
} from "@/server/domain/issue-change";

const SINCE = new Date("2026-12-10T00:00:00.000Z");
const BEFORE = new Date("2026-12-09T23:59:59.999Z");
const AFTER = new Date("2026-12-10T00:00:00.001Z");
const LATER = new Date("2026-12-11T00:00:00.000Z");

describe("isFactoryComment", () => {
  const viewer = "U_me";

  test("is true for the comment of the viewer that starts with the marker", () => {
    expect(
      isFactoryComment(
        {
          author: { kind: "user", id: viewer },
          body: `${FACTORY_POST_MARKER}\nhi`,
        },
        viewer,
      ),
    ).toBe(true);
  });

  test("is true for the comment of the viewer that starts with the old first line", () => {
    expect(
      isFactoryComment(
        { author: { kind: "user", id: viewer }, body: "[自動返信]\nhi" },
        viewer,
      ),
    ).toBe(true);
  });

  test("ignores the white space before the marker", () => {
    expect(
      isFactoryComment(
        {
          author: { kind: "user", id: viewer },
          body: `\n ${FACTORY_POST_MARKER}`,
        },
        viewer,
      ),
    ).toBe(true);
  });

  test("is false for a plain comment of the viewer", () => {
    expect(
      isFactoryComment(
        { author: { kind: "user", id: viewer }, body: "please also handle X" },
        viewer,
      ),
    ).toBe(false);
  });

  test("is false when the marker is not at the start", () => {
    expect(
      isFactoryComment(
        {
          author: { kind: "user", id: viewer },
          body: `see ${FACTORY_POST_MARKER}`,
        },
        viewer,
      ),
    ).toBe(false);
  });

  test("is false for a comment of someone else that starts with the marker", () => {
    expect(
      isFactoryComment(
        { author: { kind: "user", id: "U_other" }, body: FACTORY_POST_MARKER },
        viewer,
      ),
    ).toBe(false);
  });

  test("is false for a comment of a bot that starts with the marker", () => {
    expect(
      isFactoryComment(
        { author: { kind: "other" }, body: FACTORY_POST_MARKER },
        viewer,
      ),
    ).toBe(false);
  });
});

describe("judgeIssueChanges", () => {
  test("finds nothing when nothing happened after the watermark", () => {
    expect(
      judgeIssueChanges(SINCE, {
        bodyEditedAt: BEFORE,
        commentTimes: [BEFORE],
      }),
    ).toEqual({ bodyEditedAt: null, newComments: 0, latestCommentAt: null });
  });

  test("finds nothing when the body was never edited", () => {
    expect(
      judgeIssueChanges(SINCE, { bodyEditedAt: null, commentTimes: [] }),
    ).toEqual({ bodyEditedAt: null, newComments: 0, latestCommentAt: null });
  });

  test("finds an edit after the watermark", () => {
    expect(
      judgeIssueChanges(SINCE, { bodyEditedAt: AFTER, commentTimes: [] })
        .bodyEditedAt,
    ).toEqual(AFTER);
  });

  test("does not count an edit at the very watermark", () => {
    expect(
      judgeIssueChanges(SINCE, { bodyEditedAt: SINCE, commentTimes: [] })
        .bodyEditedAt,
    ).toBeNull();
  });

  test("counts only the comments after the watermark", () => {
    expect(
      judgeIssueChanges(SINCE, {
        bodyEditedAt: null,
        commentTimes: [BEFORE, AFTER, LATER],
      }).newComments,
    ).toBe(2);
  });

  test("keeps the latest time of the new comments", () => {
    expect(
      judgeIssueChanges(SINCE, {
        bodyEditedAt: null,
        commentTimes: [LATER, BEFORE, AFTER],
      }).latestCommentAt,
    ).toEqual(LATER);
  });
});

describe("latestChangeAt", () => {
  test("is the later of the edit and the latest comment", () => {
    expect(
      latestChangeAt({
        bodyEditedAt: AFTER,
        newComments: 1,
        latestCommentAt: LATER,
      }),
    ).toEqual(LATER);
  });

  test("is the edit when there are no comments", () => {
    expect(
      latestChangeAt({
        bodyEditedAt: AFTER,
        newComments: 0,
        latestCommentAt: null,
      }),
    ).toEqual(AFTER);
  });

  test("is the comment when the body was not edited", () => {
    expect(
      latestChangeAt({
        bodyEditedAt: null,
        newComments: 1,
        latestCommentAt: AFTER,
      }),
    ).toEqual(AFTER);
  });

  test("is null when nothing changed", () => {
    expect(
      latestChangeAt({
        bodyEditedAt: null,
        newComments: 0,
        latestCommentAt: null,
      }),
    ).toBeNull();
  });
});

describe("ISSUE_COMMENT_READ_LIMIT", () => {
  test("is the number of comments read for each Issue", () => {
    expect(ISSUE_COMMENT_READ_LIMIT).toBe(100);
  });
});
