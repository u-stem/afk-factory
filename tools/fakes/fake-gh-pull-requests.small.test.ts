import { describe, expect, test } from "bun:test";

import { HEAD_QUERY } from "@/server/infrastructure/gh/gh-comments";
import {
  HEAD_CHECKS_QUERY,
  HEAD_CHECKS_WITHOUT_JOBS_QUERY,
  QUERY as PULL_REQUESTS_QUERY,
  SNAPSHOT_QUERY,
  STATE_QUERY as PULL_REQUEST_STATES_QUERY,
} from "@/server/infrastructure/gh/gh-review-pull-requests";

import {
  type FakePullRequestEntry,
  isPullRequestHeadChecksQuery,
  isPullRequestSnapshotQuery,
  isPullRequestsQuery,
  isPullRequestStatesQuery,
  parsePullRequestsFile,
  pullRequestHeadChecksAnswer,
  pullRequestsAnswer,
  pullRequestSnapshotAnswer,
  pullRequestsPath,
  pullRequestStatesAnswer,
  SAFE_CI,
  VIEWER_USER_ID,
} from "./fake-gh";

const ENTRY: FakePullRequestEntry = {
  id: "PR_1",
  repository: "acme/store-web",
  number: 71,
  state: "OPEN",
  authorId: VIEWER_USER_ID,
  isCrossRepository: false,
  headSha: "a".repeat(40),
  labeledAt: "2026-12-02T09:00:00.000Z",
  files: [],
  pendingReview: false,
  discardsDrafts: false,
  checks: "none",
};

describe("the queries about pull requests", () => {
  test("tells the query that lists the labeled pull requests", () => {
    expect(isPullRequestsQuery(PULL_REQUESTS_QUERY)).toBe(true);
  });

  test("tells the query that reads the states", () => {
    expect(isPullRequestStatesQuery(PULL_REQUEST_STATES_QUERY)).toBe(true);
  });

  test("tells the query that reads one pull request by its node ID", () => {
    expect(isPullRequestSnapshotQuery(SNAPSHOT_QUERY)).toBe(true);
  });

  test("tells the query that reads the checks of the head commit", () => {
    expect(isPullRequestHeadChecksQuery(HEAD_CHECKS_QUERY)).toBe(true);
  });

  test("tells the query that reads the checks without the fields of the jobs", () => {
    expect(isPullRequestHeadChecksQuery(HEAD_CHECKS_WITHOUT_JOBS_QUERY)).toBe(
      true,
    );
  });

  test("does not take the snapshot query as the query of the checks", () => {
    expect(isPullRequestHeadChecksQuery(SNAPSHOT_QUERY)).toBe(false);
  });

  test("does not take the query of the comments, which also reads the head", () => {
    expect(isPullRequestSnapshotQuery(HEAD_QUERY)).toBe(false);
  });

  test("does not take a query that only looks like the one that lists the labeled pull requests", () => {
    expect(isPullRequestsQuery("{ pullRequests(labels: [$label]) }")).toBe(
      false,
    );
  });
});

describe("pullRequestStatesAnswer", () => {
  test("answers the state, and null for an unknown ID", () => {
    const answer = pullRequestStatesAnswer(["PR_1", "PR_9"], [ENTRY]);

    expect(JSON.parse(answer.stdout).data.nodes).toEqual([
      { __typename: "PullRequest", id: "PR_1", state: "OPEN" },
      null,
    ]);
  });
});

describe("pullRequestsAnswer", () => {
  test("answers the head of each labeled pull request", () => {
    const answer = pullRequestsAnswer(
      {
        kind: "graphql",
        query: "",
        variables: { owner: "acme", name: "store-web", label: "afk-agent" },
      },
      [
        {
          fullName: "acme/store-web",
          viewerPermission: "ADMIN",
          isArchived: false,
          isPrivate: true,
          ci: SAFE_CI,
        },
      ],
      {
        pullRequests: [
          {
            id: "PR_1",
            number: 71,
            labeledAt: "2026-12-02T09:00:00.000Z",
            headSha: "a".repeat(40),
          },
        ],
      },
      true,
    );

    expect(
      JSON.parse(answer.stdout).data.repository.pullRequests.nodes[0]
        .headRefOid,
    ).toBe("a".repeat(40));
  });
});

describe("pullRequestSnapshotAnswer", () => {
  test("answers the head, the author and whether it comes from a fork", () => {
    const answer = pullRequestSnapshotAnswer("PR_1", [ENTRY]);

    expect(JSON.parse(answer.stdout).data.node).toMatchObject({
      headRefOid: "a".repeat(40),
      isCrossRepository: false,
      author: { id: VIEWER_USER_ID },
    });
  });

  test("answers the default branch as the base", () => {
    const answer = pullRequestSnapshotAnswer("PR_1", [ENTRY]);

    expect(JSON.parse(answer.stdout).data.node.baseRefName).toBe("main");
  });

  test("answers the label that the viewer applied", () => {
    const answer = pullRequestSnapshotAnswer("PR_1", [ENTRY]);

    expect(JSON.parse(answer.stdout).data.node.labels.nodes).toEqual([
      { name: "afk-agent" },
    ]);
  });

  test("answers null for an unknown ID", () => {
    expect(
      JSON.parse(pullRequestSnapshotAnswer("PR_9", [ENTRY]).stdout).data.node,
    ).toBeNull();
  });
});

describe("the store of the pull requests", () => {
  test("puts the file under the repository", () => {
    expect(pullRequestsPath("/state", "acme/store-web")).toBe(
      "/state/pull-requests/acme/store-web.json",
    );
  });

  test("refuses a file of the wrong shape", () => {
    expect(() => parsePullRequestsFile('{"pullRequests":[{}]}')).toThrow();
  });
});

describe("pullRequestHeadChecksAnswer", () => {
  const checksOf = (checks: FakePullRequestEntry["checks"]) =>
    JSON.parse(
      pullRequestHeadChecksAnswer("PR_1", [{ ...ENTRY, checks }]).stdout,
    ).data.node.commits.nodes[0].commit;

  test("answers the head commit", () => {
    expect(checksOf("success").oid).toBe("a".repeat(40));
  });

  test("answers no rollup for a commit without checks", () => {
    expect(checksOf("none").statusCheckRollup).toBeNull();
  });

  test("answers a run that is still going for pending checks", () => {
    expect(checksOf("pending").statusCheckRollup).toMatchObject({
      state: "PENDING",
      contexts: {
        nodes: [
          { name: "check", status: "COMPLETED" },
          { name: "e2e", status: "IN_PROGRESS", conclusion: null },
        ],
      },
    });
  });

  test("answers only passed runs for successful checks", () => {
    expect(
      checksOf("success").statusCheckRollup.contexts.nodes.map(
        (run: { conclusion: string }) => run.conclusion,
      ),
    ).toEqual(["SUCCESS", "SUCCESS"]);
  });

  test("answers a failed run for failed checks", () => {
    expect(checksOf("failure").statusCheckRollup.state).toBe("FAILURE");
  });

  test("answers only the fields that the query without the jobs asks for", () => {
    const answer = pullRequestHeadChecksAnswer(
      "PR_1",
      [{ ...ENTRY, checks: "failure" }],
      false,
    );

    expect(
      JSON.parse(answer.stdout).data.node.commits.nodes[0].commit
        .statusCheckRollup.contexts.nodes[1],
    ).toEqual({
      __typename: "CheckRun",
      name: "e2e",
      status: "COMPLETED",
      conclusion: "FAILURE",
      checkSuite: { conclusion: "FAILURE" },
    });
  });

  test("answers null for an unknown ID", () => {
    expect(
      JSON.parse(pullRequestHeadChecksAnswer("PR_9", [ENTRY]).stdout).data.node,
    ).toBeNull();
  });
});
