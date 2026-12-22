import { describe, expect, test } from "bun:test";

import {
  INTAKE_QUIET_PERIOD_MS,
  isQuiet,
} from "@/server/domain/github-comment";
import { PROTECTION_RULES_QUERY } from "@/server/infrastructure/gh/gh-ci-exposure";
import {
  CONTENT_QUERY,
  HEAD_QUERY,
  META_QUERY,
} from "@/server/infrastructure/gh/gh-comments";
import {
  CHANGE_QUERY,
  COMMENT_BODY_QUERY,
  QUERY as ISSUES_QUERY,
  STATE_QUERY as ISSUE_STATES_QUERY,
} from "@/server/infrastructure/gh/gh-issues";
import {
  DEFAULT_BRANCH_HEAD_QUERY,
  queryOf as mergeChecksQueryOf,
} from "@/server/infrastructure/gh/gh-merge-checks";
import { queryOf as pullRequestStateBatchQueryOf } from "@/server/infrastructure/gh/gh-pull-request-states";
import {
  ADD_COMMENT_MUTATION,
  ADD_EYES_MUTATION,
  CLOSE_ISSUE_MUTATION,
  HIDE_REVIEW_MUTATION,
  REPLY_TO_THREAD_MUTATION,
  RESOLVE_THREAD_MUTATION,
} from "@/server/infrastructure/gh/gh-replies";
import {
  LIST_QUERY,
  NAME_QUERY,
  NODE_QUERY,
} from "@/server/infrastructure/gh/gh-repositories";
import {
  contentsQuery,
  ENTRIES_QUERY,
} from "@/server/infrastructure/gh/gh-workflow-files";

import {
  commentContentAnswer,
  commentHeadAnswer,
  commentMetaAnswer,
  commentsPath,
  commentUpdatedAt,
  createdRepositoryName,
  defaultBranchHeadAnswer,
  fakeBlobId,
  type FakeCommentsFile,
  fakeNodeId,
  type FakeRepository,
  fakeRepository,
  type FakeReview,
  graphqlAnswer,
  hasLabel,
  isCommentContentQuery,
  isCommentMetaQuery,
  isDefaultBranchHeadQuery,
  isIssueChangesQuery,
  isIssueCommentBodiesQuery,
  isIssuesQuery,
  isIssueStatesQuery,
  isMergeChecksQuery,
  isPullRequestStateBatchQuery,
  issueChangesAnswer,
  issueCommentBodiesAnswer,
  issuesAnswer,
  issuesPath,
  issueStatesAnswer,
  labelCreateAnswer,
  labelRecord,
  labelsPath,
  MERGE_COMMIT_SHA,
  MERGE_COMMIT_SHA_CANCELLED,
  MERGE_COMMIT_SHA_FAILED,
  MERGE_COMMIT_SHA_PENDING,
  mergeChecksAnswer,
  mutationAnswer,
  mutationTarget,
  parseCommentsFile,
  parseGhCall,
  parseIssuesFile,
  parseMutation,
  pullRequestStateBatchAnswer,
  pullRequestStateOf,
  pullRequestUrl,
  repositoryCreateAnswer,
  repositoryOverridePath,
  restAnswer,
  SAFE_CI,
  stateJson,
  VIEWER_LOGIN,
  VIEWER_USER_ID,
} from "./fake-gh";

describe("parseGhCall", () => {
  test.each([
    [
      "login check",
      ["auth", "status", "--hostname", "github.com"],
      { kind: "auth_status" },
    ],
    [
      "pull request creation",
      [
        "pr",
        "create",
        "-R",
        "acme/store-web",
        "--head",
        "feature/afk-1",
        "--base",
        "main",
        "--title",
        "t",
        "--body-file",
        "/tmp/body.md",
      ],
      {
        kind: "pr_create",
        repository: "acme/store-web",
        head: "feature/afk-1",
      },
    ],
    [
      "pull request state",
      [
        "pr",
        "view",
        "7",
        "-R",
        "acme/store-web",
        "--json",
        "state,mergeable,baseRefName,headRefOid,reviewDecision,autoMergeRequest",
      ],
      { kind: "pr_view", number: 7 },
    ],
    [
      "closing a pull request",
      ["pr", "close", "7", "-R", "acme/store-web"],
      { kind: "pr_close", number: 7 },
    ],
    [
      "graphql query",
      ["api", "graphql", "-f", "query=query { x }", "-f", "id=R_1"],
      { kind: "graphql", query: "query { x }", variables: { id: "R_1" } },
    ],
    [
      "graphql query with typed fields",
      ["api", "graphql", "-f", "query=q", "-F", "number=7", "-F", "on=true"],
      {
        kind: "graphql",
        query: "q",
        variables: { number: "7", on: "true" },
      },
    ],
    [
      "graphql query with a list",
      ["api", "graphql", "-f", "query=q", "-f", "ids[]=a", "-f", "ids[]=b"],
      { kind: "graphql", query: "q", variables: { ids: "a\nb" } },
    ],
    [
      "write with the request on the standard input",
      ["api", "graphql", "--input", "-"],
      { kind: "mutation" },
    ],
    [
      "private repository creation",
      ["repo", "create", "--private", "--", "blog-extension"],
      { kind: "repo_create", argument: "blog-extension" },
    ],
    [
      "private repository creation under an organization",
      ["repo", "create", "--private", "--", "acme/blog-extension"],
      { kind: "repo_create", argument: "acme/blog-extension" },
    ],
    [
      "CI query",
      ["api", "repos/acme/store-web/actions/permissions"],
      { kind: "rest", path: "repos/acme/store-web/actions/permissions" },
    ],
    [
      "paged CI query",
      [
        "api",
        "repos/acme/store-web/actions/secrets?per_page=100",
        "--paginate",
        "--slurp",
      ],
      { kind: "rest", path: "repos/acme/store-web/actions/secrets" },
    ],
  ] as const)("reads the call the factory makes (%s)", (_case, args, call) => {
    expect(parseGhCall(args)).toEqual(call);
  });

  test.each([
    ["pull request list", ["pr", "list", "-R", "acme/store-web"]],
    ["pull request creation without a repository", ["pr", "create"]],
    [
      "pull request creation without a head",
      ["pr", "create", "-R", "acme/store-web", "--base", "main"],
    ],
    ["pull request state with a bad number", ["pr", "view", "x", "--json"]],
    [
      "repository lookup",
      ["repo", "view", "--json", "nameWithOwner", "--", "acme/store-web"],
    ],
    ["graphql without a query", ["api", "graphql", "-f", "id=R_1"]],
    ["graphql input from a file", ["api", "graphql", "--input", "body.json"]],
    [
      "graphql input with a field besides",
      ["api", "graphql", "--input", "-", "-f", "x=y"],
    ],
    ["graphql field without a value", ["api", "graphql", "-f", "query"]],
    ["REST call outside a repository", ["api", "user"]],
    [
      "REST call with another method",
      ["api", "repos/acme/store-web/actions/secrets", "-X", "DELETE"],
    ],
    [
      "REST call with a field",
      ["api", "repos/acme/store-web/actions/secrets", "-f", "x=y"],
    ],
    [
      "REST call with an input file",
      ["api", "repos/acme/store-web/actions/secrets", "--input", "body.json"],
    ],
    ["closing without a number", ["pr", "close", "-R", "acme/store-web"]],
    ["public repository creation", ["repo", "create", "--public", "--", "x"]],
    ["repository creation without a visibility", ["repo", "create", "--", "x"]],
    [
      "repository creation with the name before the options",
      ["repo", "create", "x", "--private"],
    ],
    [
      "repository creation that clones",
      ["repo", "create", "--private", "--clone", "--", "x"],
    ],
    ["repository creation without a name", ["repo", "create", "--private"]],
    ["nothing", []],
  ])("refuses a call it does not imitate (%s)", (_case, args) => {
    expect(parseGhCall(args).kind).toBe("unsupported");
  });
});

describe("createdRepositoryName", () => {
  test("puts a bare name under the login user", () => {
    expect(createdRepositoryName("blog-extension")).toBe(
      `${VIEWER_LOGIN}/blog-extension`,
    );
  });

  test("keeps the owner that was given", () => {
    expect(createdRepositoryName("acme/blog-extension")).toBe(
      "acme/blog-extension",
    );
  });
});

describe("repositoryCreateAnswer", () => {
  test("prints the URL of the created repository, as gh does without a terminal", () => {
    expect(repositoryCreateAnswer("acme/blog-extension", false)).toEqual({
      exitCode: 0,
      stdout: "https://github.com/acme/blog-extension\n",
      stderr: "",
    });
  });

  test("refuses a name that is taken, with the text GitHub gives", () => {
    expect(repositoryCreateAnswer("acme/blog-extension", true)).toEqual({
      exitCode: 1,
      stdout: "",
      stderr:
        "GraphQL: Name already exists on this account (createRepository)\n",
    });
  });
});

describe("pullRequestUrl", () => {
  test("points at the pull request on GitHub", () => {
    expect(pullRequestUrl("acme/store-web", 3)).toBe(
      "https://github.com/acme/store-web/pull/3",
    );
  });
});

describe("stateJson", () => {
  test.each([
    [
      "merged",
      "MERGED\n",
      `{"state":"MERGED","mergeCommit":{"oid":"${MERGE_COMMIT_SHA}"}}`,
    ],
    [
      "merged and the checks failed",
      "MERGED_FAILED",
      `{"state":"MERGED","mergeCommit":{"oid":"${MERGE_COMMIT_SHA_FAILED}"}}`,
    ],
    [
      "merged and the checks pending",
      "MERGED_PENDING\n",
      `{"state":"MERGED","mergeCommit":{"oid":"${MERGE_COMMIT_SHA_PENDING}"}}`,
    ],
    [
      "merged and the checks cancelled",
      "MERGED_CANCELLED",
      `{"state":"MERGED","mergeCommit":{"oid":"${MERGE_COMMIT_SHA_CANCELLED}"}}`,
    ],
    ["closed", "CLOSED", '{"state":"CLOSED"}'],
    [
      "nothing written",
      undefined,
      '{"state":"OPEN","mergeable":"MERGEABLE","baseRefName":"main","reviewDecision":"","autoMergeRequest":null}',
    ],
    [
      "unknown word",
      "DRAFT",
      '{"state":"OPEN","mergeable":"MERGEABLE","baseRefName":"main","reviewDecision":"","autoMergeRequest":null}',
    ],
    [
      "conflicting",
      "CONFLICTING\n",
      '{"state":"OPEN","mergeable":"CONFLICTING","baseRefName":"main","reviewDecision":"","autoMergeRequest":null}',
    ],
  ])("answers the written state or open (%s)", (_case, saved, json) => {
    expect(stateJson(saved)).toBe(json);
  });
});

describe("stateJson and the head of the pull request", () => {
  test.each([undefined, "CONFLICTING"])(
    "does not tell the head commit, so the factory queues no resolution by itself (%p)",
    (saved) => {
      expect(JSON.parse(stateJson(saved))).not.toHaveProperty("headRefOid");
    },
  );
});

describe("isMergeChecksQuery", () => {
  test("recognizes the query of the checks of a commit", () => {
    expect(isMergeChecksQuery(mergeChecksQueryOf(2))).toBe(true);
  });

  test("does not take the query of the blobs of the workflows for it", () => {
    expect(isMergeChecksQuery(contentsQuery(2))).toBe(false);
  });

  test("does not take a query that only mentions the checks", () => {
    expect(isMergeChecksQuery("{ statusCheckRollup }")).toBe(false);
  });
});

describe("mergeChecksAnswer", () => {
  const call = (variables: Record<string, string>) => ({
    kind: "graphql" as const,
    query: "statusCheckRollup",
    variables,
  });

  test.each([
    ["passed", MERGE_COMMIT_SHA, "SUCCESS", ["SUCCESS"]],
    ["failed", MERGE_COMMIT_SHA_FAILED, "FAILURE", ["FAILURE"]],
    ["pending", MERGE_COMMIT_SHA_PENDING, "PENDING", []],
    ["cancelled", MERGE_COMMIT_SHA_CANCELLED, "FAILURE", ["CANCELLED"]],
  ])(
    "answers the state of the checks of a %s merge commit",
    (_case, sha, state, conclusions) => {
      const answer = JSON.parse(
        mergeChecksAnswer(call({ owner: "acme", name: "web", o0: sha })).stdout,
      );

      expect([
        answer.data.repository.c0.statusCheckRollup.state,
        answer.data.repository.c0.statusCheckRollup.contexts.nodes.map(
          (node: { conclusion: string }) => node.conclusion,
        ),
      ]).toEqual([state, conclusions]);
    },
  );

  test("answers null for a commit that it does not know", () => {
    expect(
      JSON.parse(mergeChecksAnswer(call({ o0: "f".repeat(40) })).stdout),
    ).toEqual({ data: { repository: { c0: null } } });
  });

  test("answers each commit under the alias of its variable", () => {
    expect(
      Object.keys(
        JSON.parse(
          mergeChecksAnswer(call({ o0: "f".repeat(40), o1: MERGE_COMMIT_SHA }))
            .stdout,
        ).data.repository,
      ),
    ).toEqual(["c0", "c1"]);
  });
});

describe("isDefaultBranchHeadQuery", () => {
  test("recognizes the query of the head of the default branch", () => {
    expect(isDefaultBranchHeadQuery(DEFAULT_BRANCH_HEAD_QUERY)).toBe(true);
  });

  test("does not take the query of the checks of a commit for it", () => {
    expect(isDefaultBranchHeadQuery(mergeChecksQueryOf(2))).toBe(false);
  });
});

describe("defaultBranchHeadAnswer", () => {
  const call = (sha: string) => ({
    kind: "graphql" as const,
    query: DEFAULT_BRANCH_HEAD_QUERY,
    variables: { owner: "acme", name: "web", sha },
  });
  const read = (sha: string) =>
    JSON.parse(defaultBranchHeadAnswer(call(sha)).stdout).data.repository
      .defaultBranchRef;

  test("answers a successful head", () => {
    expect(
      read(MERGE_COMMIT_SHA_CANCELLED).target.statusCheckRollup.state,
    ).toBe("SUCCESS");
  });

  test("answers that the head contains a merge commit that it knows", () => {
    expect(read(MERGE_COMMIT_SHA_CANCELLED).compare).toEqual({ aheadBy: 0 });
  });

  test("answers that it cannot compare a commit that it does not know", () => {
    expect(read("f".repeat(40)).compare).toBeNull();
  });
});

describe("pullRequestStateOf", () => {
  test.each([
    ["merged", "MERGED\n", "MERGED"],
    ["merged and the checks failed", "MERGED_FAILED", "MERGED"],
    ["merged and the checks pending", "MERGED_PENDING", "MERGED"],
    ["merged and the checks cancelled", "MERGED_CANCELLED", "MERGED"],
    ["closed", "CLOSED", "CLOSED"],
    ["nothing written", undefined, "OPEN"],
    ["unknown word", "DRAFT", "OPEN"],
    ["conflicting", "CONFLICTING", "OPEN"],
  ])("treats all but the ended states as open (%s)", (_case, saved, state) => {
    expect<string>(pullRequestStateOf(saved)).toBe(state);
  });
});

const WEB = {
  fullName: "acme/store-web",
  viewerPermission: "ADMIN",
  isArchived: false,
  isPrivate: false,
  ci: SAFE_CI,
};

function answerOf(query: string, variables: Record<string, string> = {}) {
  return graphqlAnswer({ kind: "graphql", query, variables }, [WEB]);
}

describe("fakeNodeId", () => {
  test("encodes the name after R_ in base64url", () => {
    expect(fakeNodeId("acme/store-web")).toBe("R_YWNtZS9zdG9yZS13ZWI");
  });
});

describe("repositoryOverridePath", () => {
  test("puts the file under repos, owner, and name", () => {
    expect(repositoryOverridePath("/s", "acme/store-web")).toBe(
      "/s/repos/acme/store-web.json",
    );
  });
});

describe("fakeRepository", () => {
  test("answers no workflows by default", () => {
    expect(fakeRepository("acme/web", undefined).ci.workflows).toEqual([]);
  });

  test.each([
    ["an unknown key at the top", { viewerPermision: "READ" }],
    ["an unknown key in ci", { ci: { workflow: [] } }],
    [
      "an unknown key in a workflow",
      {
        ci: {
          workflows: [
            { path: ".github/workflows/ci.yml", content: "", mode: "100644" },
          ],
        },
      },
    ],
  ])("fails for a misspelt override (%s)", (_case, override) => {
    expect(() =>
      fakeRepository("acme/web", JSON.stringify(override)),
    ).toThrow();
  });
});

describe("graphqlAnswer", () => {
  test("lists every repository on one page", () => {
    const answer = answerOf(LIST_QUERY);

    expect(JSON.parse(answer.stdout)).toEqual({
      data: {
        viewer: {
          login: VIEWER_LOGIN,
          repositories: {
            nodes: [
              {
                id: fakeNodeId("acme/store-web"),
                nameWithOwner: "acme/store-web",
                isPrivate: false,
                isArchived: false,
                viewerPermission: "ADMIN",
                owner: {
                  __typename: "Organization",
                  login: "acme",
                  viewerIsAMember: true,
                },
              },
            ],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        },
      },
    });
  });

  test("answers the viewer's own repository with a user owner", () => {
    const own = { ...WEB, fullName: `${VIEWER_LOGIN}/site` };
    const answer = graphqlAnswer(
      { kind: "graphql", query: LIST_QUERY, variables: {} },
      [own],
    );

    expect(
      JSON.parse(answer.stdout).data.viewer.repositories.nodes[0].owner,
    ).toEqual({ __typename: "User", login: VIEWER_LOGIN });
  });

  test("finds a repository by its id", () => {
    const answer = answerOf(NODE_QUERY, {
      id: fakeNodeId("acme/store-web"),
    });

    expect(JSON.parse(answer.stdout).data.node.nameWithOwner).toBe(
      "acme/store-web",
    );
  });

  test("finds a repository by its name without regard to case", () => {
    const answer = answerOf(NAME_QUERY, {
      owner: "Acme",
      name: "Store-Web",
    });

    expect(JSON.parse(answer.stdout).data.repository.nameWithOwner).toBe(
      "acme/store-web",
    );
  });

  test("answers that the repository has no workflow folder", () => {
    const answer = answerOf(ENTRIES_QUERY, {
      owner: "acme",
      name: "store-web",
    });

    expect(JSON.parse(answer.stdout)).toEqual({
      data: { repository: { object: null } },
    });
  });

  const WORKFLOW = {
    path: ".github/workflows/preview.yml",
    content: "on: pull_request_target\n",
  };
  const WITH_WORKFLOWS: FakeRepository = {
    ...WEB,
    ci: {
      ...SAFE_CI,
      workflows: [
        WORKFLOW,
        { path: ".github/workflows/sub/x.yml", content: "on: push\n" },
      ],
    },
  };
  test("answers the workflows right under the folder", () => {
    const answer = graphqlAnswer(
      {
        kind: "graphql",
        query: ENTRIES_QUERY,
        variables: { owner: "acme", name: "store-web" },
      },
      [WITH_WORKFLOWS],
    );

    expect(JSON.parse(answer.stdout)).toEqual({
      data: {
        repository: {
          object: {
            entries: [
              {
                name: "preview.yml",
                type: "blob",
                mode: 33188,
                object: {
                  oid: fakeBlobId(WORKFLOW.path),
                  byteSize: 24,
                  isBinary: false,
                },
              },
            ],
          },
        },
      },
    });
  });

  test("answers the contents of the workflows by their objects", () => {
    const answer = graphqlAnswer(
      {
        kind: "graphql",
        query: contentsQuery(2),
        variables: {
          owner: "acme",
          name: "store-web",
          o0: fakeBlobId(WORKFLOW.path),
          o1: "unknown",
        },
      },
      [WITH_WORKFLOWS],
    );

    expect(JSON.parse(answer.stdout)).toEqual({
      data: {
        repository: {
          f0: { text: WORKFLOW.content, isTruncated: false },
          f1: null,
        },
      },
    });
  });

  test("answers a blob id of 40 hex digits", () => {
    expect(fakeBlobId(WORKFLOW.path)).toMatch(/^[0-9a-f]{40}$/);
  });

  test("answers not found for the workflow contents of an unknown repository", () => {
    expect(
      answerOf(contentsQuery(1), { owner: "acme", name: "nope" }).exitCode,
    ).toBe(1);
  });

  test.each([
    ["unknown id", NODE_QUERY, { id: "R_nope" }],
    ["unknown name", NAME_QUERY, { owner: "acme", name: "nope" }],
    [
      "unknown repository's workflows",
      ENTRIES_QUERY,
      { owner: "acme", name: "nope" },
    ],
    [
      "unknown repository's rules",
      PROTECTION_RULES_QUERY,
      { owner: "acme", name: "nope" },
    ],
  ])("answers not found like gh (%s)", (_case, query, variables) => {
    const answer = answerOf(query, variables);

    expect([answer.exitCode, JSON.parse(answer.stdout).errors[0].type]).toEqual(
      [1, "NOT_FOUND"],
    );
  });

  test("answers the classic branch protection rules of a repository", () => {
    const guarded = { ...WEB, ci: { ...SAFE_CI, protectionRules: ["main"] } };
    const answer = graphqlAnswer(
      {
        kind: "graphql",
        query: PROTECTION_RULES_QUERY,
        variables: { owner: "Acme", name: "Store-Web" },
      },
      [guarded],
    );

    expect(JSON.parse(answer.stdout)).toEqual({
      data: {
        repository: {
          branchProtectionRules: {
            totalCount: 1,
            nodes: [{ pattern: "main" }],
          },
        },
      },
    });
  });

  test("refuses another query", () => {
    expect(answerOf("query { viewer { login } }").exitCode).toBe(2);
  });
});

describe("restAnswer", () => {
  // CI に、secret、Environment、write の `GITHUB_TOKEN`、main の ruleset を持たせたリポジトリ。
  const EXPOSED: FakeRepository = {
    ...WEB,
    ci: {
      ...SAFE_CI,
      secrets: ["NPM_TOKEN"],
      environments: [{ name: "preview", secrets: ["API_KEY"] }],
      tokenWrite: true,
      rulesets: [
        {
          include: ["refs/heads/main"],
          enforcement: "active",
          target: "branch",
        },
      ],
    },
  };

  function bodyOf(path: string, repository = WEB): unknown {
    return JSON.parse(restAnswer(path, [repository]).stdout);
  }

  test.each([
    [
      "owner",
      "repos/acme/store-web",
      {
        full_name: "acme/store-web",
        owner: { login: "acme", type: "Organization" },
      },
    ],
    ["Actions", "repos/acme/store-web/actions/permissions", { enabled: true }],
    [
      "repository secrets",
      "repos/acme/store-web/actions/secrets",
      [{ total_count: 1, secrets: [{ name: "NPM_TOKEN" }] }],
    ],
    [
      "organization secrets",
      "repos/acme/store-web/actions/organization-secrets",
      [{ total_count: 0, secrets: [] }],
    ],
    [
      "environments",
      "repos/acme/store-web/environments",
      [
        {
          total_count: 1,
          environments: [{ name: "preview", deployment_branch_policy: null }],
        },
      ],
    ],
    [
      "environment secrets",
      "repos/acme/store-web/environments/preview/secrets",
      [{ total_count: 1, secrets: [{ name: "API_KEY" }] }],
    ],
    [
      "workflow permissions",
      "repos/acme/store-web/actions/permissions/workflow",
      {
        default_workflow_permissions: "write",
        can_approve_pull_request_reviews: false,
      },
    ],
    [
      "rulesets",
      "repos/acme/store-web/rulesets",
      [[{ id: 1, name: "ruleset-1", target: "branch", enforcement: "active" }]],
    ],
    [
      "ruleset",
      "repos/acme/store-web/rulesets/1",
      {
        id: 1,
        name: "ruleset-1",
        target: "branch",
        enforcement: "active",
        conditions: { ref_name: { include: ["refs/heads/main"], exclude: [] } },
      },
    ],
  ])("answers the CI settings of the override (%s)", (_case, path, json) => {
    expect(bodyOf(path, EXPOSED)).toEqual(json);
  });

  test("answers no rulesets by default", () => {
    expect(bodyOf("repos/acme/store-web/rulesets")).toEqual([[]]);
  });

  test("answers an environment limited to protected branches", () => {
    const guarded = {
      ...WEB,
      ci: {
        ...SAFE_CI,
        environments: [
          { name: "production", secrets: [], protectedBranches: true },
        ],
      },
    };

    expect(bodyOf("repos/acme/store-web/environments", guarded)).toEqual([
      {
        total_count: 1,
        environments: [
          {
            name: "production",
            deployment_branch_policy: {
              protected_branches: true,
              custom_branch_policies: false,
            },
          },
        ],
      },
    ]);
  });

  test("answers not found for an unknown ruleset", () => {
    expect(
      restAnswer("repos/acme/store-web/rulesets/2", [EXPOSED]).exitCode,
    ).toBe(1);
  });

  test("answers a read-only token by default", () => {
    expect(bodyOf("repos/acme/store-web/actions/permissions/workflow")).toEqual(
      {
        default_workflow_permissions: "read",
        can_approve_pull_request_reviews: false,
      },
    );
  });

  test("answers the viewer's own repository with a user owner", () => {
    const own = { ...WEB, fullName: `${VIEWER_LOGIN}/site` };

    expect(bodyOf(`repos/${VIEWER_LOGIN}/site`, own)).toEqual({
      full_name: `${VIEWER_LOGIN}/site`,
      owner: { login: VIEWER_LOGIN, type: "User" },
    });
  });

  test("answers not found like gh for an unknown repository", () => {
    const answer = restAnswer("repos/acme/nope/actions/permissions", [WEB]);

    expect([answer.exitCode, answer.stderr]).toEqual([
      1,
      "gh: Not Found (HTTP 404)\n",
    ]);
  });

  test("answers the secrets of an environment whose name needs encoding", () => {
    const spaced = {
      ...WEB,
      ci: {
        ...SAFE_CI,
        environments: [{ name: "qa env/1", secrets: ["API_KEY"] }],
      },
    };

    expect(
      bodyOf("repos/acme/store-web/environments/qa%20env%2F1/secrets", spaced),
    ).toEqual([{ total_count: 1, secrets: [{ name: "API_KEY" }] }]);
  });

  test("answers not found for the secrets of an unknown environment", () => {
    expect(
      restAnswer("repos/acme/store-web/environments/nope/secrets", [WEB])
        .exitCode,
    ).toBe(1);
  });

  test.each([
    ["unknown path", "repos/acme/store-web/hooks"],
    ["ruleset id that is not a number", "repos/acme/store-web/rulesets/x"],
    ["path without a name", "repos/x"],
    ["path without an owner", "repos/"],
    ["unknown path of an unknown repository", "repos/acme/nope/hooks"],
    [
      "malformed environment name",
      "repos/acme/store-web/environments/%/secrets",
    ],
  ])("refuses another path (%s)", (_case, path) => {
    expect(restAnswer(path, [WEB]).exitCode).toBe(2);
  });

  test("refuses the organization secrets of the viewer's own repository", () => {
    const own = { ...WEB, fullName: `${VIEWER_LOGIN}/site` };

    expect(
      restAnswer(`repos/${VIEWER_LOGIN}/site/actions/organization-secrets`, [
        own,
      ]).exitCode,
    ).toBe(2);
  });
});

const FILE: FakeCommentsFile = {
  since: "2026-12-09T00:00:00.000Z",
  comments: [
    { kind: "issue_comment", id: "IC_1", databaseId: 11, body: "overall" },
    {
      kind: "review_comment",
      id: "RC_1",
      databaseId: 12,
      body: "on a line",
      path: "src/a.ts",
      line: 4,
      diffHunk: "@@ -1 +1 @@\n+x",
    },
  ],
};

const HEAD = "a".repeat(40);

function metaPullRequest(file: FakeCommentsFile | undefined) {
  const answer = commentMetaAnswer({
    number: 7,
    head: HEAD,
    state: "OPEN",
    file,
  });
  return JSON.parse(answer.stdout).data.repository.pullRequest;
}

describe("comment queries", () => {
  test("tells the first query from the second", () => {
    expect([
      isCommentMetaQuery(META_QUERY),
      isCommentContentQuery(CONTENT_QUERY),
      isCommentMetaQuery(CONTENT_QUERY),
    ]).toEqual([true, true, false]);
  });

  test("takes the light query of the head of a pull request for the first query", () => {
    expect(isCommentMetaQuery(HEAD_QUERY)).toBe(true);
  });

  test("answers the light query of the head with nothing that it does not ask for", () => {
    const meta = commentMetaAnswer({
      number: 7,
      head: HEAD,
      state: "OPEN",
      file: FILE,
    });

    expect(JSON.parse(commentHeadAnswer(meta).stdout)).toEqual({
      data: {
        repository: {
          pullRequest: { id: "PR_7", headRefOid: HEAD, state: "OPEN" },
        },
      },
    });
  });

  test("answers the pull request as owned by the viewer", () => {
    const data = JSON.parse(
      commentMetaAnswer({ number: 7, head: HEAD, state: "OPEN", file: FILE })
        .stdout,
    ).data;

    expect([data.viewer.id, data.repository.pullRequest.author.id]).toEqual([
      VIEWER_USER_ID,
      VIEWER_USER_ID,
    ]);
  });

  test("answers the head of the branch", () => {
    expect(metaPullRequest(FILE).headRefOid).toBe(HEAD);
  });

  test("puts the conversation comment under comments", () => {
    expect(
      metaPullRequest(FILE).comments.nodes.map(
        (node: { id: string }) => node.id,
      ),
    ).toEqual(["IC_1"]);
  });

  test("puts the line comment in its own thread", () => {
    expect(
      metaPullRequest(FILE).reviewThreads.nodes.map(
        (thread: { id: string; comments: { nodes: { id: string }[] } }) => [
          thread.id,
          thread.comments.nodes.map((node) => node.id),
        ],
      ),
    ).toEqual([["PRRT_RC_1", ["RC_1"]]]);
  });

  test("writes the comments by the viewer, created at the time of the file", () => {
    const node = metaPullRequest(FILE).comments.nodes[0];

    expect([node.author.id, node.createdAt]).toEqual([
      VIEWER_USER_ID,
      FILE.since,
    ]);
  });

  test("writes the update before the creation by the quiet period and a margin", () => {
    const node = metaPullRequest(FILE).comments.nodes[0];

    expect(Date.parse(FILE.since) - Date.parse(node.updatedAt)).toBe(
      INTAKE_QUIET_PERIOD_MS + 3000,
    );
  });

  test("makes the time of the update of a comment old enough for the server to receive it", () => {
    const node = metaPullRequest(FILE).comments.nodes[0];

    expect(
      isQuiet([{ updatedAt: new Date(node.updatedAt) }], new Date(FILE.since)),
    ).toBe(true);
  });

  test("answers the same update time in both queries", () => {
    const [content] = JSON.parse(
      commentContentAnswer(["IC_1"], [{ file: FILE, head: HEAD }]).stdout,
    ).data.nodes;

    expect(content.updatedAt).toBe(
      metaPullRequest(FILE).comments.nodes[0].updatedAt,
    );
  });

  test("never answers a body, path or diff hunk in the first query", () => {
    const text = commentMetaAnswer({
      number: 7,
      head: HEAD,
      state: "OPEN",
      file: FILE,
    }).stdout;

    expect(/overall|on a line|src\/a\.ts|@@/.test(text)).toBe(false);
  });

  describe("the threads of the reviews that the factory wrote", () => {
    const review = (overrides: Partial<FakeReview> = {}): FakeReview => ({
      id: 7001,
      repository: "acme/web",
      number: 7,
      draft: false,
      body: "body",
      comments: [
        { path: "src/a.ts", body: "first" },
        { path: "src/b.ts", body: "second" },
      ],
      ...overrides,
    });

    function threads(input: {
      reviews: readonly FakeReview[];
      resolved?: ReadonlySet<string>;
      file?: FakeCommentsFile | undefined;
    }) {
      const answer = commentMetaAnswer({
        number: 7,
        head: HEAD,
        state: "OPEN",
        file: input.file,
        reviews: input.reviews,
        ...(input.resolved === undefined ? {} : { resolved: input.resolved }),
      });
      return JSON.parse(answer.stdout).data.repository.pullRequest.reviewThreads
        .nodes;
    }

    test("puts each inline comment of a sent review in a thread of its own", () => {
      expect(
        threads({ reviews: [review()] }).map(
          (thread: { id: string; comments: { nodes: { id: string }[] } }) => [
            thread.id,
            thread.comments.nodes.map((node) => node.id),
          ],
        ),
      ).toEqual([
        ["PRRT_PRRC_7001_0", ["PRRC_7001_0"]],
        ["PRRT_PRRC_7001_1", ["PRRC_7001_1"]],
      ]);
    });

    test("leaves out the comments of a draft", () => {
      expect(threads({ reviews: [review({ draft: true })] })).toEqual([]);
    });

    test("answers the thread as resolved after it was resolved", () => {
      expect(
        threads({
          reviews: [review()],
          resolved: new Set(["PRRT_PRRC_7001_1"]),
        }).map((thread: { isResolved: boolean }) => thread.isResolved),
      ).toEqual([false, true]);
    });

    test("answers a thread of the file as resolved too", () => {
      expect(
        threads({
          reviews: [],
          file: FILE,
          resolved: new Set(["PRRT_RC_1"]),
        }).map((thread: { isResolved: boolean }) => thread.isResolved),
      ).toEqual([true]);
    });

    test("writes the thread with the time of the file", () => {
      expect(
        threads({ reviews: [review()], file: FILE })[1].comments.nodes[0]
          .createdAt,
      ).toBe(FILE.since);
    });
  });

  test("answers no comments without a file", () => {
    expect(metaPullRequest(undefined).comments.nodes).toEqual([]);
  });

  test("answers no pull request when the head is unknown", () => {
    const answer = commentMetaAnswer({
      number: 7,
      head: undefined,
      state: "OPEN",
      file: FILE,
    });

    expect(JSON.parse(answer.stdout).data.repository.pullRequest).toBeNull();
  });

  test("answers the pull request with a head when the head is unknown but the factory wrote a review on it", () => {
    const answer = commentMetaAnswer({
      number: 7,
      head: undefined,
      state: "OPEN",
      file: undefined,
      reviews: [
        {
          id: 7001,
          repository: "acme/web",
          number: 7,
          draft: false,
          body: "body",
          comments: [],
        },
      ],
    });

    expect(
      JSON.parse(answer.stdout).data.repository.pullRequest.headRefOid,
    ).toBe("0".repeat(40));
  });

  test("answers the id that the placed pull request has", () => {
    const answer = commentMetaAnswer({
      number: 7,
      head: HEAD,
      state: "OPEN",
      file: FILE,
      pullRequestId: "PR_placed_7",
    });

    expect(JSON.parse(answer.stdout).data.repository.pullRequest.id).toBe(
      "PR_placed_7",
    );
  });

  test("answers the body of a conversation comment", () => {
    const nodes = JSON.parse(
      commentContentAnswer(["IC_1"], [{ file: FILE, head: HEAD }]).stdout,
    ).data.nodes;

    expect(nodes).toEqual([
      {
        __typename: "IssueComment",
        id: "IC_1",
        updatedAt: commentUpdatedAt(FILE.since),
        isMinimized: false,
        editor: null,
        body: "overall",
      },
    ]);
  });

  test("answers the place of a line comment", () => {
    const [node] = JSON.parse(
      commentContentAnswer(["RC_1"], [{ file: FILE, head: HEAD }]).stdout,
    ).data.nodes;

    expect([node.path, node.line, node.diffHunk]).toEqual([
      "src/a.ts",
      4,
      "@@ -1 +1 @@\n+x",
    ]);
  });

  test("answers the head of the pull request as the commit of a line comment", () => {
    const [node] = JSON.parse(
      commentContentAnswer(["RC_1"], [{ file: FILE, head: HEAD }]).stdout,
    ).data.nodes;

    expect(node.originalCommit).toEqual({ oid: HEAD });
  });

  test("answers no commit when the head is not known", () => {
    const [node] = JSON.parse(
      commentContentAnswer(["RC_1"], [{ file: FILE, head: undefined }]).stdout,
    ).data.nodes;

    expect(node.originalCommit).toBeNull();
  });

  test("answers an unknown id as a deleted node", () => {
    expect(
      JSON.parse(
        commentContentAnswer(["IC_9"], [{ file: FILE, head: HEAD }]).stdout,
      ).data.nodes,
    ).toEqual([null]);
  });

  test("reads the file of the store back", () => {
    expect(parseCommentsFile(JSON.stringify(FILE))).toEqual(FILE);
  });

  test("refuses a file with an unknown field", () => {
    expect(() =>
      parseCommentsFile(JSON.stringify({ ...FILE, extra: 1 })),
    ).toThrow();
  });

  test("keeps the file of a pull request under its number", () => {
    expect(commentsPath("/s", 7)).toBe("/s/comments-7.json");
  });
});

describe("writes", () => {
  const thread = JSON.stringify({
    query: REPLY_TO_THREAD_MUTATION,
    variables: { thread: "PRRT_PRRC_1", body: "<!-- afk-factory -->" },
  });
  const comment = JSON.stringify({
    query: ADD_COMMENT_MUTATION,
    variables: { subject: "PR_7", body: "<!-- afk-factory -->" },
  });

  test("reads a reply in a thread", () => {
    expect(parseMutation(thread)).toEqual({
      kind: "thread_reply",
      thread: "PRRT_PRRC_1",
      body: "<!-- afk-factory -->",
    });
  });

  test("reads a comment on a pull request", () => {
    expect(parseMutation(comment)).toEqual({
      kind: "add_comment",
      subject: "PR_7",
      body: "<!-- afk-factory -->",
    });
  });

  test("reads the closing of an Issue", () => {
    expect(
      parseMutation(
        JSON.stringify({
          query: CLOSE_ISSUE_MUTATION,
          variables: { issue: "I_blog_1" },
        }),
      ),
    ).toEqual({ kind: "close_issue", issue: "I_blog_1" });
  });

  test("reads the resolving of a thread", () => {
    expect(
      parseMutation(
        JSON.stringify({
          query: RESOLVE_THREAD_MUTATION,
          variables: { thread: "PRRT_PRRC_7001_0" },
        }),
      ),
    ).toEqual({ kind: "resolve_thread", thread: "PRRT_PRRC_7001_0" });
  });

  test("refuses the resolving of a thread without its ID", () => {
    expect(
      parseMutation(
        JSON.stringify({ query: RESOLVE_THREAD_MUTATION, variables: {} }),
      ),
    ).toBeUndefined();
  });

  test("finds the pull request of the thread that is resolved", () => {
    expect(
      mutationTarget(
        { kind: "resolve_thread", thread: "PRRT_PRRC_2" },
        new Map([[5, ["PRRC_2"]]]),
      ),
    ).toBe(5);
  });

  test("answers the resolving of a thread with the ID and the state", () => {
    expect(
      JSON.parse(
        mutationAnswer(
          { kind: "resolve_thread", thread: "PRRT_1" },
          { repository: "acme/store-web", number: 5 },
          0,
        ).stdout,
      ),
    ).toEqual({
      data: {
        resolveReviewThread: { thread: { id: "PRRT_1", isResolved: true } },
      },
    });
  });

  test("reads and answers the hiding of a review", () => {
    const mutation = parseMutation(
      JSON.stringify({
        query: HIDE_REVIEW_MUTATION,
        variables: { review: "PRR_1" },
      }),
    );

    expect([
      mutation,
      mutation && mutationTarget(mutation, new Map()),
      mutation &&
        JSON.parse(
          mutationAnswer(mutation, { repository: "", number: 0 }, 0).stdout,
        ),
    ]).toEqual([
      { kind: "hide_review", review: "PRR_1" },
      undefined,
      {
        data: { minimizeComment: { minimizedComment: { isMinimized: true } } },
      },
    ]);
  });

  test("reads the reaction of eyes", () => {
    expect(
      parseMutation(
        JSON.stringify({
          query: ADD_EYES_MUTATION,
          variables: { subject: "IC_1" },
        }),
      ),
    ).toEqual({ kind: "add_eyes", subject: "IC_1" });
  });

  test("refuses the reaction of eyes without its subject", () => {
    expect(
      parseMutation(
        JSON.stringify({ query: ADD_EYES_MUTATION, variables: {} }),
      ),
    ).toBeUndefined();
  });

  test("does not find a pull request for the reaction of eyes", () => {
    expect(
      mutationTarget({ kind: "add_eyes", subject: "IC_1" }, new Map()),
    ).toBeUndefined();
  });

  test("answers the reaction of eyes with the reaction and the subject", () => {
    expect(
      JSON.parse(
        mutationAnswer(
          { kind: "add_eyes", subject: "IC_1" },
          { repository: "", number: 0 },
          0,
        ).stdout,
      ),
    ).toEqual({
      data: {
        addReaction: { reaction: { content: "EYES" }, subject: { id: "IC_1" } },
      },
    });
  });

  test("refuses the closing of an Issue without its ID", () => {
    expect(
      parseMutation(
        JSON.stringify({ query: CLOSE_ISSUE_MUTATION, variables: {} }),
      ),
    ).toBeUndefined();
  });

  test("does not find a pull request for the closing of an Issue", () => {
    expect(
      mutationTarget({ kind: "close_issue", issue: "I_1" }, new Map()),
    ).toBeUndefined();
  });

  test("answers the closing of an Issue with the closed Issue", () => {
    expect(
      JSON.parse(
        mutationAnswer(
          { kind: "close_issue", issue: "I_1" },
          { repository: "acme/blog", number: 14, issue: true },
          0,
        ).stdout,
      ),
    ).toEqual({
      data: { closeIssue: { issue: { id: "I_1", state: "CLOSED" } } },
    });
  });

  test.each([
    ["text that is not JSON", "not json"],
    ["JSON of another shape", "{}"],
    [
      "a mutation that the factory does not write",
      JSON.stringify({
        query: "mutation { closePullRequest }",
        variables: { body: "x" },
      }),
    ],
    [
      "a reply without a body",
      JSON.stringify({
        query: REPLY_TO_THREAD_MUTATION,
        variables: { thread: "PRRT_1" },
      }),
    ],
    [
      "a reply with an empty body",
      JSON.stringify({
        query: REPLY_TO_THREAD_MUTATION,
        variables: { thread: "PRRT_1", body: "" },
      }),
    ],
    [
      "a reply without a thread",
      JSON.stringify({
        query: REPLY_TO_THREAD_MUTATION,
        variables: { body: "x" },
      }),
    ],
    [
      "a comment without a subject",
      JSON.stringify({
        query: ADD_COMMENT_MUTATION,
        variables: { body: "x" },
      }),
    ],
  ])("refuses %s", (_case, stdin) => {
    expect(parseMutation(stdin)).toBeUndefined();
  });

  test("finds the pull request of a comment on it by its ID", () => {
    expect(
      mutationTarget(
        { kind: "add_comment", subject: "PR_7", body: "x" },
        new Map(),
      ),
    ).toBe(7);
  });

  test("does not find a pull request from an ID of another form", () => {
    expect(
      mutationTarget(
        { kind: "add_comment", subject: "X_7", body: "x" },
        new Map(),
      ),
    ).toBeUndefined();
  });

  test("finds the pull request of a thread by the comment in it", () => {
    expect(
      mutationTarget(
        { kind: "thread_reply", thread: "PRRT_PRRC_2", body: "x" },
        new Map([
          [3, ["IC_1"]],
          [5, ["PRRC_2"]],
        ]),
      ),
    ).toBe(5);
  });

  test("does not find the pull request of a thread that no comment is in", () => {
    expect(
      mutationTarget(
        { kind: "thread_reply", thread: "PRRT_PRRC_9", body: "x" },
        new Map([[5, ["PRRC_2"]]]),
      ),
    ).toBeUndefined();
  });

  test("answers a reply in a thread with the ID and the URL of the comment", () => {
    expect(
      JSON.parse(
        mutationAnswer(
          { kind: "thread_reply", thread: "PRRT_1", body: "x" },
          { repository: "acme/store-web", number: 5 },
          12,
        ).stdout,
      ),
    ).toEqual({
      data: {
        addPullRequestReviewThreadReply: {
          comment: {
            id: "PRRC_fake_12",
            databaseId: 12,
            url: "https://github.com/acme/store-web/pull/5#discussion_r12",
          },
        },
      },
    });
  });

  test("answers a comment on a pull request with the ID and the URL of the comment", () => {
    expect(
      JSON.parse(
        mutationAnswer(
          { kind: "add_comment", subject: "PR_5", body: "x" },
          { repository: "acme/store-web", number: 5 },
          13,
        ).stdout,
      ),
    ).toEqual({
      data: {
        addComment: {
          commentEdge: {
            node: {
              id: "IC_fake_13",
              databaseId: 13,
              url: "https://github.com/acme/store-web/pull/5#issuecomment-13",
            },
          },
        },
      },
    });
  });
});

describe("parseGhCall of a label", () => {
  const CREATE = [
    "label",
    "create",
    "--repo",
    "acme/blog",
    "--color",
    "0075CA",
    "--description",
    "A description",
    "--",
    "afk-agent",
  ];

  test("reads the repository and the name of the label to create", () => {
    expect(parseGhCall(CREATE)).toEqual({
      kind: "label_create",
      repository: "acme/blog",
      name: "afk-agent",
    });
  });

  test.each([
    ["no separator before the name", CREATE.filter((arg) => arg !== "--")],
    ["a forced update", [...CREATE.slice(0, 8), "--force", "--", "afk-agent"]],
    ["no repository", ["label", "create", "--", "afk-agent"]],
    ["another sub command", ["label", "delete", ...CREATE.slice(2)]],
  ])("does not read %s", (_case, args) => {
    expect(parseGhCall(args)).toEqual({ kind: "unsupported" });
  });
});

describe("the labels of the repositories", () => {
  test("puts the file in the folder of the state", () => {
    expect(labelsPath("/state")).toBe("/state/labels.jsonl");
  });

  test("finds the label that was recorded", () => {
    expect(
      hasLabel(labelRecord("acme/blog", "afk-agent"), "acme/blog", "afk-agent"),
    ).toBe(true);
  });

  test("finds a label without regard to case", () => {
    expect(
      hasLabel(labelRecord("Acme/Blog", "AFK-agent"), "acme/blog", "afk-agent"),
    ).toBe(true);
  });

  test("does not find the label of another repository", () => {
    expect(
      hasLabel(labelRecord("acme/news", "afk-agent"), "acme/blog", "afk-agent"),
    ).toBe(false);
  });

  test("finds nothing when no label was recorded", () => {
    expect(hasLabel(undefined, "acme/blog", "afk-agent")).toBe(false);
  });
});

describe("labelCreateAnswer", () => {
  test("says that the label was created", () => {
    expect(labelCreateAnswer(false, "acme/blog", "afk-agent")).toEqual({
      exitCode: 0,
      stdout: '✓ Label "afk-agent" created in acme/blog\n',
      stderr: "",
    });
  });

  test("refuses a label that exists, with the text of gh", () => {
    expect(labelCreateAnswer(true, "acme/blog", "afk-agent")).toEqual({
      exitCode: 1,
      stdout: "",
      stderr:
        'label with name "afk-agent" already exists; use `--force` to update its color and description\n',
    });
  });
});

describe("the Issues of a repository", () => {
  const CALL = {
    kind: "graphql",
    query: ISSUES_QUERY,
    variables: { owner: "Acme", name: "Blog", label: "afk-agent" },
  } as const;
  const REPOSITORY: FakeRepository = fakeRepository("acme/blog", undefined);
  const FILE = parseIssuesFile(
    JSON.stringify({
      issues: [
        {
          id: "I_1",
          number: 7,
          title: "Add search",
          body: "Search the posts.",
          labeledAt: "2026-12-09T10:00:00Z",
        },
      ],
    }),
  );

  function answer(
    file: typeof FILE | undefined,
    labelExists = true,
    repositories: readonly FakeRepository[] = [REPOSITORY],
  ) {
    return JSON.parse(
      issuesAnswer(CALL, repositories, file, labelExists).stdout,
    );
  }

  test("tells the Issue query from the others", () => {
    expect(isIssuesQuery(CALL.query)).toBe(true);
  });

  test("does not take the comment query for the Issue query", () => {
    expect(isIssuesQuery(HEAD_QUERY)).toBe(false);
  });

  test("puts the file under issues, owner, and name", () => {
    expect(issuesPath("/state", "acme/blog")).toBe(
      "/state/issues/acme/blog.json",
    );
  });

  test("answers the viewer as the one that reads", () => {
    expect(answer(FILE).data.viewer).toEqual({ id: VIEWER_USER_ID });
  });

  test("answers the repository with the name that it has", () => {
    expect(answer(FILE).data.repository).toMatchObject({
      id: fakeNodeId("acme/blog"),
      nameWithOwner: "acme/blog",
    });
  });

  test("answers an Issue that the viewer labeled", () => {
    expect(answer(FILE).data.repository.issues.nodes).toEqual([
      {
        id: "I_1",
        number: 7,
        url: "https://github.com/acme/blog/issues/7",
        title: "Add search",
        body: "Search the posts.",
        bodyHTML: '<p dir="auto">Search the posts.</p>',
        author: { __typename: "User", id: VIEWER_USER_ID },
        lastEditedAt: null,
        editor: null,
        labels: { nodes: [{ name: "afk-agent" }] },
        timelineItems: {
          pageInfo: { hasPreviousPage: false },
          nodes: [
            {
              __typename: "LabeledEvent",
              createdAt: "2026-12-09T10:00:00Z",
              label: { name: "afk-agent", updatedAt: "2026-12-09T10:00:00Z" },
              actor: { __typename: "User", id: VIEWER_USER_ID },
            },
          ],
        },
        userContentEdits: { totalCount: 0, nodes: [] },
      },
    ]);
  });

  test("answers one page", () => {
    expect(answer(FILE).data.repository.issues.pageInfo).toEqual({
      hasNextPage: false,
      endCursor: null,
    });
  });

  test("answers no Issue for a repository without a file", () => {
    expect(answer(undefined).data.repository.issues.nodes).toEqual([]);
  });

  test("answers the label when the repository has it", () => {
    expect(answer(FILE, true).data.repository.label).toEqual({
      id: "L_afk-agent",
    });
  });

  test("answers no label when the repository lacks it", () => {
    expect(answer(FILE, false).data.repository.label).toBeNull();
  });

  test("answers not found for a repository that is not there", () => {
    expect(issuesAnswer(CALL, [], FILE, true).exitCode).toBe(1);
  });

  test("still answers the viewer for a repository that is not there", () => {
    expect(
      JSON.parse(issuesAnswer(CALL, [], FILE, true).stdout).data.viewer,
    ).toEqual({ id: VIEWER_USER_ID });
  });
});

describe("parseIssuesFile", () => {
  test("reads the Issues", () => {
    expect(
      parseIssuesFile(
        '{"issues":[{"id":"I_1","number":1,"title":"T","body":"B","labeledAt":"2026-12-09T10:00:00Z"}]}',
      ).issues,
    ).toHaveLength(1);
  });

  test("fails on a misspelled key instead of answering nothing", () => {
    expect(() => parseIssuesFile('{"issue":[]}')).toThrow();
  });
});

describe("the state of an Issue", () => {
  test("recognises the query that reads the state of Issues", () => {
    expect(isIssueStatesQuery(ISSUE_STATES_QUERY)).toBe(true);
  });

  test("does not take the query that reads the content of comments for it", () => {
    expect(isIssueStatesQuery(CONTENT_QUERY)).toBe(false);
  });

  test("answers the state of the Issues that it has and null for the others", () => {
    expect(
      JSON.parse(
        issueStatesAnswer(
          ["I_1", "I_2"],
          [{ id: "I_1", repository: "acme/blog", number: 1, state: "CLOSED" }],
        ).stdout,
      ),
    ).toEqual({
      data: {
        nodes: [{ __typename: "Issue", id: "I_1", state: "CLOSED" }, null],
      },
    });
  });

  describe("the changes of an Issue after it was added", () => {
    const CHANGES = {
      lastEditedAt: "2026-12-13T09:00:00.000Z",
      comments: [
        {
          id: "IC_1",
          createdAt: "2026-12-13T09:01:00.000Z",
          author: "other" as const,
          body: "Others can comment.",
        },
        {
          id: "IC_2",
          createdAt: "2026-12-13T09:02:00.000Z",
          author: "viewer" as const,
          body: "The viewer can comment.",
        },
      ],
    };
    const ENTRY = {
      id: "I_1",
      repository: "acme/blog",
      number: 1,
      state: "OPEN" as const,
      changes: CHANGES,
    };

    test("takes the query that asks for the comments of the newest", () => {
      expect(isIssueChangesQuery(CHANGE_QUERY)).toBe(true);
    });

    test("does not take the query that reads the state for it", () => {
      expect(isIssueChangesQuery(ISSUE_STATES_QUERY)).toBe(false);
    });

    test("takes the query that reads the bodies of the comments", () => {
      expect(isIssueCommentBodiesQuery(COMMENT_BODY_QUERY)).toBe(true);
    });

    test("does not take the query that reads the content of the comments of a pull request for it", () => {
      expect(isIssueCommentBodiesQuery(CONTENT_QUERY)).toBe(false);
    });

    test("answers the times and who wrote the comments, and no text", () => {
      const answer = issueChangesAnswer(["I_1"], [ENTRY]).stdout;

      expect(answer).not.toContain("comment.");
    });

    test("answers the time of the last edit and the comments", () => {
      expect(
        JSON.parse(issueChangesAnswer(["I_1"], [ENTRY]).stdout),
      ).toMatchObject({
        data: {
          nodes: [
            {
              id: "I_1",
              lastEditedAt: "2026-12-13T09:00:00.000Z",
              comments: {
                nodes: [
                  { id: "IC_1", author: { id: "U_other" } },
                  { id: "IC_2", author: { id: "U_viewer" } },
                ],
              },
            },
          ],
        },
      });
    });

    test("answers an Issue without changes with no edit and no comment", () => {
      expect(
        JSON.parse(
          issueChangesAnswer(["I_1"], [{ ...ENTRY, changes: undefined }])
            .stdout,
        ),
      ).toMatchObject({
        data: {
          nodes: [{ lastEditedAt: null, comments: { nodes: [] } }],
        },
      });
    });

    test("answers null for an Issue that it does not have", () => {
      expect(
        JSON.parse(issueChangesAnswer(["I_9"], [ENTRY]).stdout),
      ).toMatchObject({ data: { nodes: [null] } });
    });

    test("answers the body of a comment that it has and null for the others", () => {
      expect(
        JSON.parse(issueCommentBodiesAnswer(["IC_2", "IC_9"], [ENTRY]).stdout),
      ).toEqual({
        data: {
          nodes: [
            {
              __typename: "IssueComment",
              id: "IC_2",
              body: "The viewer can comment.",
            },
            null,
          ],
        },
      });
    });
  });

  test("answers a comment on an Issue with the URL of the Issue", () => {
    expect(
      JSON.parse(
        mutationAnswer(
          { kind: "add_comment", subject: "I_1", body: "x" },
          { repository: "acme/blog", number: 14, issue: true },
          3,
        ).stdout,
      ),
    ).toMatchObject({
      data: {
        addComment: {
          commentEdge: {
            node: {
              url: "https://github.com/acme/blog/issues/14#issuecomment-3",
            },
          },
        },
      },
    });
  });

  test("leaves a closed Issue out of the Issues that carry the label", () => {
    const answer = issuesAnswer(
      {
        kind: "graphql",
        query: "issues(labels:",
        variables: { owner: "acme", name: "blog", label: "afk-agent" },
      },
      [fakeRepository("acme/blog", undefined)],
      {
        issues: [
          {
            id: "I_1",
            number: 1,
            title: "t",
            body: "b",
            labeledAt: "2026-12-09T10:00:00Z",
            state: "CLOSED",
          },
        ],
      },
      true,
    );

    expect(JSON.parse(answer.stdout).data.repository.issues.nodes).toEqual([]);
  });
});

describe("isPullRequestStateBatchQuery", () => {
  test("takes the query of the states of the pull requests of a repository", () => {
    expect(isPullRequestStateBatchQuery(pullRequestStateBatchQueryOf(3))).toBe(
      true,
    );
  });

  test("does not take the query of the comments of a pull request", () => {
    expect(isPullRequestStateBatchQuery(META_QUERY)).toBe(false);
  });
});

describe("pullRequestStateBatchAnswer", () => {
  const call = (variables: Record<string, string>) => ({
    kind: "graphql" as const,
    query: "autoMergeRequest { enabledAt }",
    variables,
  });

  test("answers each alias with the state that is saved for its number", () => {
    const answer = pullRequestStateBatchAnswer(
      call({ owner: "acme", name: "web", n0: "7", n1: "8" }),
      { "7": "CLOSED", "8": "MERGED" },
    );

    expect(JSON.parse(answer.stdout)).toMatchObject({
      data: {
        repository: { p0: { state: "CLOSED" }, p1: { state: "MERGED" } },
      },
    });
  });

  test("answers the review decision that is not there as null like GraphQL", () => {
    const answer = pullRequestStateBatchAnswer(call({ n0: "7" }), {});

    expect(JSON.parse(answer.stdout)).toMatchObject({
      data: { repository: { p0: { reviewDecision: null } } },
    });
  });

  test("answers a number that nothing is saved for as an open pull request", () => {
    const answer = pullRequestStateBatchAnswer(call({ n0: "7" }), {});

    expect(JSON.parse(answer.stdout)).toMatchObject({
      data: { repository: { p0: { state: "OPEN" } } },
    });
  });
});
