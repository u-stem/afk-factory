import { describe, expect, test } from "bun:test";

import {
  FAKE_REVIEW_ID_BASE,
  type FakePullRequestEntry,
  type FakeReview,
  isViewerLoginQuery,
  isViewerReviewsQuery,
  parseGhCall,
  reviewReadAnswer,
  reviewWriteAnswer,
  VIEWER_USER_ID,
  viewerLoginAnswer,
  viewerReviewsAnswer,
} from "./fake-gh";

const ENTRY: FakePullRequestEntry = {
  id: "PR_71",
  repository: "acme/store-web",
  number: 71,
  state: "OPEN",
  authorId: VIEWER_USER_ID,
  isCrossRepository: false,
  headSha: "a".repeat(40),
  labeledAt: "2026-12-02T09:00:00.000Z",
  files: ["src/a.ts", "src/b.ts"],
  pendingReview: false,
  discardsDrafts: false,
};

const REVIEW: FakeReview = {
  id: 7001,
  repository: "acme/store-web",
  number: 71,
  draft: false,
  body: "body",
  comments: [
    { path: "src/a.ts", line: 3 },
    { path: "src/b.ts", line: 4 },
  ],
};

function read(path: string, page = "1") {
  return {
    kind: "rest_read",
    path,
    fields: { per_page: "100", page },
  } as const;
}

describe("parseGhCall of the reviews", () => {
  test("reads a GET with fields", () => {
    expect(
      parseGhCall([
        "api",
        "--method",
        "GET",
        "repos/acme/store-web/pulls/71/files",
        "-f",
        "per_page=100",
        "-f",
        "page=2",
      ]),
    ).toEqual({
      kind: "rest_read",
      path: "repos/acme/store-web/pulls/71/files",
      fields: { per_page: "100", page: "2" },
    });
  });

  test("reads a POST that takes its JSON from the standard input", () => {
    expect(
      parseGhCall([
        "api",
        "--method",
        "POST",
        "repos/acme/store-web/pulls/71/reviews",
        "--input",
        "-",
      ]),
    ).toEqual({
      kind: "rest_write",
      path: "repos/acme/store-web/pulls/71/reviews",
    });
  });

  test.each([
    ["a path outside the repositories", ["api", "--method", "GET", "user"]],
    [
      "a POST that takes its fields from the arguments",
      ["api", "--method", "POST", "repos/a/b/pulls/1/reviews", "-f", "x=1"],
    ],
    [
      "a POST that reads a file",
      [
        "api",
        "--method",
        "POST",
        "repos/a/b/pulls/1/reviews",
        "--input",
        "body.json",
      ],
    ],
    ["another method", ["api", "--method", "DELETE", "repos/a/b/pulls/1"]],
    [
      "a GET with a field that is not a pair",
      ["api", "--method", "GET", "repos/a/b/pulls/1/files", "-f", "page"],
    ],
    [
      "a GET with another flag",
      ["api", "--method", "GET", "repos/a/b/pulls/1/files", "-X", "page=1"],
    ],
  ])("does not read %s", (_name, args) => {
    expect(parseGhCall(args).kind).toBe("unsupported");
  });
});

describe("reviewReadAnswer", () => {
  test("answers the files of the pull request with their patch", () => {
    const answer = reviewReadAnswer(
      read("repos/acme/store-web/pulls/71/files"),
      [ENTRY],
      [],
    );

    expect(
      JSON.parse(answer.stdout).map(({ filename }: never) => filename),
    ).toEqual(["src/a.ts", "src/b.ts"]);
  });

  test("answers a patch that adds lines", () => {
    const answer = reviewReadAnswer(
      read("repos/acme/store-web/pulls/71/files"),
      [ENTRY],
      [],
    );

    expect(JSON.parse(answer.stdout)[0].patch).toStartWith(
      "@@ -0,0 +1,80 @@\n",
    );
  });

  test("answers no file from the second page", () => {
    const answer = reviewReadAnswer(
      read("repos/acme/store-web/pulls/71/files", "2"),
      [ENTRY],
      [],
    );

    expect(JSON.parse(answer.stdout)).toEqual([]);
  });

  // GitHub の実物と同じ古い形である。ファイルの行は null で、差分の中の位置を持つ。
  test("answers the comments of a review in the legacy shape of GitHub", () => {
    const answer = reviewReadAnswer(
      read("repos/acme/store-web/pulls/71/reviews/7001/comments"),
      [ENTRY],
      [REVIEW],
    );

    expect(JSON.parse(answer.stdout)).toEqual([
      {
        id: 7001001,
        node_id: "PRRC_7001_0",
        path: "src/a.ts",
        line: null,
        original_line: null,
        position: 1,
        original_position: 1,
      },
      {
        id: 7001002,
        node_id: "PRRC_7001_1",
        path: "src/b.ts",
        line: null,
        original_line: null,
        position: 2,
        original_position: 2,
      },
    ]);
  });

  test("answers the comments of the pull request with their lines and reviews", () => {
    const answer = reviewReadAnswer(
      read("repos/acme/store-web/pulls/71/comments"),
      [ENTRY],
      [
        REVIEW,
        { ...REVIEW, id: 7002, comments: [{ path: "src/a.ts", line: 3 }] },
      ],
    );

    expect(JSON.parse(answer.stdout)).toEqual([
      {
        id: 7001001,
        node_id: "PRRC_7001_0",
        pull_request_review_id: 7001,
        path: "src/a.ts",
        line: 3,
        original_line: 3,
      },
      {
        id: 7001002,
        node_id: "PRRC_7001_1",
        pull_request_review_id: 7001,
        path: "src/b.ts",
        line: 4,
        original_line: 4,
      },
      {
        id: 7002001,
        node_id: "PRRC_7002_0",
        pull_request_review_id: 7002,
        path: "src/a.ts",
        line: 3,
        original_line: 3,
      },
    ]);
  });

  test("answers the comments of the pull request from the newest when asked for descending order", () => {
    const answer = reviewReadAnswer(
      {
        kind: "rest_read",
        path: "repos/acme/store-web/pulls/71/comments",
        fields: { per_page: "100", page: "1", direction: "desc" },
      },
      [ENTRY],
      [REVIEW],
    );

    expect(
      JSON.parse(answer.stdout).map(({ node_id }: never) => node_id),
    ).toEqual(["PRRC_7001_1", "PRRC_7001_0"]);
  });

  test("answers only the comments of the pull request that is asked", () => {
    const answer = reviewReadAnswer(
      read("repos/acme/store-web/pulls/71/comments"),
      [ENTRY],
      [{ ...REVIEW, number: 72 }],
    );

    expect(JSON.parse(answer.stdout)).toEqual([]);
  });

  test("answers no comment of the pull request from the second page", () => {
    const answer = reviewReadAnswer(
      read("repos/acme/store-web/pulls/71/comments", "2"),
      [ENTRY],
      [REVIEW],
    );

    expect(JSON.parse(answer.stdout)).toEqual([]);
  });

  test("answers no comment from the second page", () => {
    const answer = reviewReadAnswer(
      read("repos/acme/store-web/pulls/71/reviews/7001/comments", "2"),
      [ENTRY],
      [REVIEW],
    );

    expect(JSON.parse(answer.stdout)).toEqual([]);
  });

  test("answers 404 for a review that was not made", () => {
    const answer = reviewReadAnswer(
      read("repos/acme/store-web/pulls/71/reviews/7009/comments"),
      [ENTRY],
      [REVIEW],
    );

    expect(answer.stderr).toContain("HTTP 404");
  });

  test("answers 404 for a pull request that is not kept", () => {
    const answer = reviewReadAnswer(
      read("repos/acme/store-web/pulls/9/files"),
      [ENTRY],
      [],
    );

    expect(answer.stderr).toContain("HTTP 404");
  });

  test("refuses another path", () => {
    const answer = reviewReadAnswer(
      read("repos/acme/store-web/pulls/71/commits"),
      [ENTRY],
      [],
    );

    expect(answer.exitCode).toBe(2);
  });
});

describe("reviewWriteAnswer", () => {
  const PATH = "repos/acme/store-web/pulls/71/reviews";

  function write(request: unknown, path = PATH) {
    return reviewWriteAnswer(path, JSON.stringify(request), [ENTRY], 7001);
  }

  test("makes a review that is sent when it has an event", () => {
    const { answer } = write({ body: "b", event: "COMMENT" });

    expect(JSON.parse(answer.stdout)).toEqual({
      id: 7001,
      node_id: "PRR_7001",
      html_url:
        "https://github.com/acme/store-web/pull/71#pullrequestreview-7001",
      state: "COMMENTED",
    });
  });

  test("makes a draft without an event", () => {
    const { answer } = write({ body: "b" });

    expect(JSON.parse(answer.stdout).state).toBe("PENDING");
  });

  test("keeps the places of the comments", () => {
    const { review } = write({
      body: "b",
      event: "COMMENT",
      comments: [{ path: "src/a.ts", line: 3, side: "RIGHT", body: "c" }],
    });

    expect(review?.comments).toEqual([{ path: "src/a.ts", line: 3 }]);
  });

  test("refuses a request of the wrong shape", () => {
    expect(write({ body: 1 }).answer.exitCode).toBe(2);
  });

  test("refuses a request that is not JSON", () => {
    const { answer } = reviewWriteAnswer(PATH, "not json", [ENTRY], 7001);

    expect(answer.exitCode).toBe(2);
  });

  test("answers 404 for a pull request that is not kept", () => {
    const { answer } = write(
      { body: "b" },
      "repos/acme/store-web/pulls/9/reviews",
    );

    expect(answer.stderr).toContain("HTTP 404");
  });

  test("takes the status of a commit", () => {
    const { answer } = write(
      { state: "success", context: "c", description: "d" },
      `repos/acme/store-web/statuses/${"a".repeat(40)}`,
    );

    expect(JSON.parse(answer.stdout)).toEqual({ id: 7001 });
  });

  test("makes no review for a status", () => {
    const { review } = write(
      { state: "success", context: "c", description: "d" },
      `repos/acme/store-web/statuses/${"a".repeat(40)}`,
    );

    expect(review).toBeNull();
  });

  test("refuses a status that is not a success", () => {
    const { answer } = write(
      { state: "failure", context: "c", description: "d" },
      `repos/acme/store-web/statuses/${"a".repeat(40)}`,
    );

    expect(answer.exitCode).toBe(2);
  });
});

describe("viewerReviewsAnswer", () => {
  const QUERY =
    "query($id: ID!, $login: String!) { node(id: $id) { ... reviews(author: $login, last: 100) } }";

  test("tells the query that reads the reviews of the viewer", () => {
    expect(isViewerReviewsQuery(QUERY)).toBe(true);
  });

  test("tells another query apart", () => {
    expect(isViewerReviewsQuery("{ viewer { login } }")).toBe(false);
  });

  test("answers the reviews that were made, as the reviews of the viewer", () => {
    const answer = viewerReviewsAnswer("PR_71", [ENTRY], [REVIEW]);

    expect(JSON.parse(answer.stdout).data.node.reviews.nodes).toEqual([
      {
        id: "PRR_7001",
        databaseId: 7001,
        state: "COMMENTED",
        body: "body",
        url: "https://github.com/acme/store-web/pull/71#pullrequestreview-7001",
        author: { login: "kumo-labs" },
      },
    ]);
  });

  test("answers a draft as pending", () => {
    const answer = viewerReviewsAnswer(
      "PR_71",
      [ENTRY],
      [{ ...REVIEW, draft: true }],
    );

    expect(JSON.parse(answer.stdout).data.node.reviews.nodes[0].state).toBe(
      "PENDING",
    );
  });

  test("leaves out the reviews of another pull request", () => {
    const answer = viewerReviewsAnswer(
      "PR_71",
      [ENTRY],
      [{ ...REVIEW, number: 5 }],
    );

    expect(JSON.parse(answer.stdout).data.node.reviews.totalCount).toBe(0);
  });

  test("adds a pending review that the viewer already has", () => {
    const answer = viewerReviewsAnswer(
      "PR_71",
      [{ ...ENTRY, pendingReview: true }],
      [],
    );

    expect(JSON.parse(answer.stdout).data.node.reviews.nodes).toEqual([
      {
        id: "PRR_pending_71",
        databaseId: FAKE_REVIEW_ID_BASE - 71,
        state: "PENDING",
        body: "",
        url: `https://github.com/acme/store-web/pull/71#pullrequestreview-${FAKE_REVIEW_ID_BASE - 71}`,
        author: { login: "kumo-labs" },
      },
    ]);
  });

  test("answers a null node for a pull request that is not kept", () => {
    const answer = viewerReviewsAnswer("PR_9", [ENTRY], []);

    expect(JSON.parse(answer.stdout).data.node).toBeNull();
  });
});

describe("the login of the viewer", () => {
  test("is told by the query that the factory sends first", () => {
    expect(isViewerLoginQuery("query { viewer { login } }")).toBe(true);
  });

  test("does not take another query", () => {
    expect(isViewerLoginQuery("query { viewer { id } }")).toBe(false);
  });

  test("is answered with the login of the viewer", () => {
    expect(JSON.parse(viewerLoginAnswer().stdout)).toEqual({
      data: { viewer: { login: "kumo-labs" } },
    });
  });
});

describe("the drafts of the factory", () => {
  test("gives the pending review that was left behind the marker of the factory", () => {
    const answer = viewerReviewsAnswer(
      "PR_71",
      [{ ...ENTRY, pendingReview: "factory" }],
      [],
    );

    expect(JSON.parse(answer.stdout).data.node.reviews.nodes[0].body).toContain(
      "<!-- afk-factory-review:",
    );
  });

  test("leaves out a draft that the user threw away", () => {
    const answer = viewerReviewsAnswer(
      "PR_71",
      [{ ...ENTRY, discardsDrafts: true }],
      [{ ...REVIEW, draft: true }],
    );

    expect(JSON.parse(answer.stdout).data.node.reviews.totalCount).toBe(0);
  });

  test("keeps a review that was sent, although drafts are thrown away", () => {
    const answer = viewerReviewsAnswer(
      "PR_71",
      [{ ...ENTRY, discardsDrafts: true }],
      [REVIEW],
    );

    expect(JSON.parse(answer.stdout).data.node.reviews.totalCount).toBe(1);
  });
});
