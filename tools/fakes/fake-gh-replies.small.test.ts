import { describe, expect, test } from "bun:test";

import { META_QUERY } from "@/server/infrastructure/gh/gh-comments";
import { REPLIES_QUERY } from "@/server/infrastructure/gh/gh-review-replies";

import {
  type FakePullRequestEntry,
  type FakeReview,
  isReplyScanQuery,
  isRoleRead,
  parseRepliesFile,
  repliesPath,
  replyContentNode,
  replyScanAnswer,
  roleAnswer,
  VIEWER_USER_ID,
} from "./fake-gh";

const ENTRY: FakePullRequestEntry = {
  id: "PR_store_web_75",
  repository: "acme/store-web",
  number: 75,
  state: "OPEN",
  authorId: VIEWER_USER_ID,
  isCrossRepository: false,
  headSha: "a".repeat(40),
  labeledAt: "2026-12-02T10:00:00.000Z",
  files: ["src/a.ts"],
  pendingReview: false,
  discardsDrafts: false,
  checks: "none",
};

const REVIEW: FakeReview = {
  id: 7001,
  repository: "acme/store-web",
  number: 75,
  draft: false,
  body: "Body",
  comments: [
    { path: "src/a.ts", body: "first" },
    { path: "src/a.ts", body: "second" },
  ],
};

const FILE = parseRepliesFile(
  JSON.stringify({
    rootCreatedAt: "2026-12-01T00:00:00.000Z",
    replies: [
      {
        id: "PRRC_reply_75_1",
        reviewId: 7001,
        rootIndex: 1,
        authorId: "U_maintainer",
        authorLogin: "maintainer",
        association: "COLLABORATOR",
        body: "Please look again.",
        path: "src/a.ts",
        line: 9,
        createdAt: "2026-12-10T10:00:00.000Z",
      },
    ],
  }),
);

type Scan = {
  data: {
    repository: {
      pullRequest: {
        id: string;
        reviewThreads: {
          nodes: {
            isResolved: boolean;
            comments: { nodes: { id: string; authorAssociation: string }[] };
          }[];
        };
      } | null;
    };
  };
};

function scan(
  entry: FakePullRequestEntry | undefined,
  file: typeof FILE | undefined,
  reviews: readonly FakeReview[],
  resolved?: ReadonlySet<string>,
): Scan {
  return JSON.parse(replyScanAnswer(entry, file, reviews, resolved).stdout);
}

describe("isReplyScanQuery", () => {
  test("is true for the query that reads the replies", () => {
    expect(isReplyScanQuery(REPLIES_QUERY)).toBe(true);
  });

  test("is false for the query of the comments of the intake", () => {
    expect(isReplyScanQuery(META_QUERY)).toBe(false);
  });
});

describe("repliesPath", () => {
  test("is a file of the number in the state folder", () => {
    expect(repliesPath("/state", 75)).toBe("/state/replies-75.json");
  });
});

describe("replyScanAnswer", () => {
  test("answers the cursor of the page like GraphQL, which always answers what is asked", () => {
    expect(
      scan(ENTRY, undefined, [REVIEW]).data.repository.pullRequest
        ?.reviewThreads,
    ).toMatchObject({ pageInfo: { hasNextPage: false, endCursor: null } });
  });

  test("makes a thread for each comment of each review", () => {
    expect(
      scan(ENTRY, undefined, [
        REVIEW,
      ]).data.repository.pullRequest?.reviewThreads.nodes.map((thread) =>
        thread.comments.nodes.map((comment) => comment.id),
      ),
    ).toEqual([["PRRC_7001_0"], ["PRRC_7001_1"]]);
  });

  test("shows the thread that was resolved as resolved, and the others as open", () => {
    expect(
      scan(
        ENTRY,
        undefined,
        [REVIEW],
        new Set(["PRRT_PRRC_7001_1"]),
      ).data.repository.pullRequest?.reviewThreads.nodes.map(
        (thread) => thread.isResolved,
      ),
    ).toEqual([false, true]);
  });

  test("puts a reply in the thread of the comment that it points at", () => {
    expect(
      scan(ENTRY, FILE, [
        REVIEW,
      ]).data.repository.pullRequest?.reviewThreads.nodes[1]?.comments.nodes.map(
        (comment) => comment.id,
      ),
    ).toEqual(["PRRC_7001_1", "PRRC_reply_75_1"]);
  });

  test("gives the reply the association that the file says, and the viewer the owner", () => {
    expect(
      scan(ENTRY, FILE, [
        REVIEW,
      ]).data.repository.pullRequest?.reviewThreads.nodes[1]?.comments.nodes.map(
        (comment) => comment.authorAssociation,
      ),
    ).toEqual(["OWNER", "COLLABORATOR"]);
  });

  test("leaves out the reviews of other pull requests", () => {
    expect(
      scan(ENTRY, undefined, [{ ...REVIEW, number: 76 }]).data.repository
        .pullRequest?.reviewThreads.nodes,
    ).toEqual([]);
  });

  test("answers that the pull request cannot be read when it is not in the state folder", () => {
    expect(
      scan(undefined, undefined, [REVIEW]).data.repository.pullRequest,
    ).toBeNull();
  });
});

describe("replyContentNode", () => {
  test("returns the text and the place of a reply", () => {
    expect(replyContentNode("PRRC_reply_75_1", [FILE])).toMatchObject({
      __typename: "PullRequestReviewComment",
      body: "Please look again.",
      path: "src/a.ts",
      line: 9,
    });
  });

  test("returns null for an id that no file has", () => {
    expect(replyContentNode("PRRC_other", [FILE])).toBeNull();
  });
});

describe("the role of a collaborator", () => {
  test("is read from the path of the permission", () => {
    expect(
      isRoleRead("repos/acme/store-web/collaborators/bob/permission"),
    ).toBe(true);
  });

  test("is not read from another path", () => {
    expect(isRoleRead("repos/acme/store-web/pulls/75/files")).toBe(false);
  });

  test("is write for everyone", () => {
    expect(JSON.parse(roleAnswer().stdout)).toEqual({
      permission: "write",
      role_name: "write",
    });
  });
});
