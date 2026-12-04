import { describe, expect, test } from "bun:test";

import {
  fakeNodeId,
  graphqlAnswer,
  parseGhCall,
  pullRequestUrl,
  repositoryOverridePath,
  stateJson,
  VIEWER_LOGIN,
} from "./fake-gh";

describe("parseGhCall", () => {
  test.each([
    [
      "login check",
      ["auth", "status", "--hostname", "github.com"],
      { kind: "auth_status" },
    ],
    [
      "repository lookup",
      [
        "repo",
        "view",
        "--json",
        "nameWithOwner,isFork,parent",
        "--",
        "acme/store-web",
      ],
      { kind: "repo_view", reference: "acme/store-web" },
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
      { kind: "pr_create", repository: "acme/store-web" },
    ],
    [
      "pull request state",
      ["pr", "view", "7", "-R", "acme/store-web", "--json", "state"],
      { kind: "pr_view", number: 7 },
    ],
    [
      "graphql query",
      ["api", "graphql", "-f", "query=query { x }", "-f", "id=R_1"],
      { kind: "graphql", query: "query { x }", variables: { id: "R_1" } },
    ],
  ] as const)("reads the call the factory makes (%s)", (_case, args, call) => {
    expect(parseGhCall(args)).toEqual(call);
  });

  test.each([
    ["pull request list", ["pr", "list", "-R", "acme/store-web"]],
    ["pull request creation without a repository", ["pr", "create"]],
    ["pull request state with a bad number", ["pr", "view", "x", "--json"]],
    ["repository lookup without a name", ["repo", "view"]],
    ["graphql without a query", ["api", "graphql", "-f", "id=R_1"]],
    ["graphql field without a value", ["api", "graphql", "-f", "query"]],
    ["nothing", []],
  ])("refuses a call it does not imitate (%s)", (_case, args) => {
    expect(parseGhCall(args).kind).toBe("unsupported");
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
    ["merged", "MERGED\n", '{"state":"MERGED"}'],
    ["closed", "CLOSED", '{"state":"CLOSED"}'],
    ["nothing written", undefined, '{"state":"OPEN"}'],
    ["unknown word", "DRAFT", '{"state":"OPEN"}'],
  ])("answers the written state or open (%s)", (_case, saved, json) => {
    expect(stateJson(saved)).toBe(json);
  });
});

const WEB = {
  fullName: "acme/store-web",
  viewerPermission: "ADMIN",
  isArchived: false,
  isPrivate: false,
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

describe("graphqlAnswer", () => {
  test("lists every repository on one page", () => {
    const answer = answerOf(
      "query { viewer { login repositories(first: 100) { nodes { id } } } }",
    );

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
      { kind: "graphql", query: "repositories(", variables: {} },
      [own],
    );

    expect(
      JSON.parse(answer.stdout).data.viewer.repositories.nodes[0].owner,
    ).toEqual({ __typename: "User", login: VIEWER_LOGIN });
  });

  test("finds a repository by its id", () => {
    const answer = answerOf("query { node(id: $id) { id } }", {
      id: fakeNodeId("acme/store-web"),
    });

    expect(JSON.parse(answer.stdout).data.node.nameWithOwner).toBe(
      "acme/store-web",
    );
  });

  test("finds a repository by its name without regard to case", () => {
    const answer = answerOf(
      "query { repository(owner: $owner, name: $name) { id } }",
      {
        owner: "Acme",
        name: "Store-Web",
      },
    );

    expect(JSON.parse(answer.stdout).data.repository.nameWithOwner).toBe(
      "acme/store-web",
    );
  });

  test.each([
    ["unknown id", "query { node(id: $id) { id } }", { id: "R_nope" }],
    [
      "unknown name",
      "query { repository(owner: $owner, name: $name) { id } }",
      { owner: "acme", name: "nope" },
    ],
  ])("answers not found like gh (%s)", (_case, query, variables) => {
    const answer = answerOf(query, variables);

    expect([answer.exitCode, JSON.parse(answer.stdout).errors[0].type]).toEqual(
      [1, "NOT_FOUND"],
    );
  });

  test("refuses another query", () => {
    expect(answerOf("query { viewer { login } }").exitCode).toBe(2);
  });
});
