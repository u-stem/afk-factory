import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { failedStepLog } from "@/server/domain/ci-job-log";
import { ciProgress } from "@/server/domain/commit-checks";
import type { GhFailure } from "@/server/domain/gh-failure";
import type { GithubActor } from "@/server/domain/github-comment";
import { stripControlCharacters } from "@/server/domain/untrusted-text";
import {
  createGhReviewPullRequests,
  HEAD_CHECKS_QUERY,
  HEAD_CHECKS_WITHOUT_JOBS_QUERY,
} from "@/server/infrastructure/gh/gh-review-pull-requests";

// テストの上限。負荷の下でも、すぐ終わる偽の gh が、何回も呼ばれて間に合う長さにする。
const TIMEOUT_MS = 5000;
const PAGE_CAP = 3;
const MAX_STDOUT_BYTES = 1_000_000;
const HEAD = "a".repeat(40);

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-review-pull-requests-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

type Answer = {
  readonly json?: unknown;
  readonly stdout?: string;
  readonly exitCode?: number;
  readonly stderr?: string;
};

// 呼ばれた順に、答えを1つずつ出す偽の gh を置き、そのパスを返す。実物の gh とネットワークには出ない。
// 受けた引数は、呼び出しごとに `args-<番号>` へ、ヌル文字で区切って書く。
function fakeGh(answers: readonly Answer[]): string {
  answers.forEach((answer, index) => {
    writeFileSync(
      join(folder, `out-${index + 1}`),
      answer.stdout ?? JSON.stringify(answer.json ?? {}),
    );
    writeFileSync(join(folder, `err-${index + 1}`), answer.stderr ?? "");
    writeFileSync(
      join(folder, `exit-${index + 1}`),
      String(answer.exitCode ?? 0),
    );
  });
  const path = join(folder, "gh");
  placeFakeCommand(
    path,
    [
      `dir='${folder}'`,
      'n=$(cat "$dir/count" 2>/dev/null || echo 0)',
      "n=$((n + 1))",
      'echo "$n" > "$dir/count"',
      'printf \'%s\\0\' "$@" > "$dir/args-$n"',
      'cat "$dir/out-$n"',
      'cat "$dir/err-$n" >&2',
      'exit "$(cat "$dir/exit-$n")"',
    ].join("\n"),
  );
  return path;
}

function calls(): number {
  return existsSync(join(folder, "count"))
    ? Number(readFileSync(join(folder, "count"), "utf8"))
    : 0;
}

function argsOf(call: number): string[] {
  return readFileSync(join(folder, `args-${call}`), "utf8")
    .split("\0")
    .slice(0, -1);
}

function reader(
  command: string,
  overrides: {
    timeoutMs?: number;
    pageCap?: number;
    maxStdoutBytes?: number;
    log?: (message: string) => void;
  } = {},
) {
  return createGhReviewPullRequests({
    command,
    timeoutMs: overrides.timeoutMs ?? TIMEOUT_MS,
    pageCap: overrides.pageCap ?? PAGE_CAP,
    maxStdoutBytes: overrides.maxStdoutBytes ?? MAX_STDOUT_BYTES,
    log: overrides.log ?? (() => undefined),
  });
}

const USER = { __typename: "User", id: "U_me" };

function pullRequestNode(
  id: string,
  overrides: Record<string, unknown> = {},
  number = 31,
) {
  return {
    id,
    number,
    url: `https://github.com/acme/blog/pull/${number}`,
    state: "OPEN",
    headRefOid: HEAD,
    labels: { nodes: [{ name: "afk-agent" }] },
    timelineItems: {
      nodes: [
        {
          __typename: "LabeledEvent",
          createdAt: "2026-12-09T10:00:00Z",
          label: { name: "afk-agent", updatedAt: "2026-12-01T00:00:00Z" },
          actor: USER,
        },
      ],
    },
    ...overrides,
  };
}

function page(
  nodes: unknown[],
  options: {
    next?: string;
    repository?: Record<string, unknown> | null;
    viewer?: string;
  } = {},
) {
  return {
    data: {
      viewer: { id: options.viewer ?? "U_me" },
      repository:
        options.repository === null
          ? null
          : {
              id: "R_1",
              nameWithOwner: "acme/blog",
              label: { id: "L_1" },
              pullRequests: {
                pageInfo:
                  options.next === undefined
                    ? { hasNextPage: false, endCursor: null }
                    : { hasNextPage: true, endCursor: options.next },
                nodes,
              },
              ...options.repository,
            },
    },
  };
}

async function read(answers: readonly Answer[], label = "afk-agent") {
  return reader(fakeGh(answers)).readLabeledPullRequests("acme/blog", label);
}

describe("readLabeledPullRequests", () => {
  test("returns the viewer and the repository that gh answered", async () => {
    const answer = await read([{ json: page([]) }]);

    expect(answer).toEqual({
      ok: true,
      value: {
        viewerId: "U_me",
        repository: { id: "R_1", fullName: "acme/blog" },
        labelExists: true,
        pullRequests: [],
        truncated: false,
      },
    });
  });

  test("returns a pull request with its labels and the events of its labels", async () => {
    const answer = await read([{ json: page([pullRequestNode("PR_1")]) }]);

    expect(answer).toEqual({
      ok: true,
      value: expect.objectContaining({
        pullRequests: [
          {
            readable: true,
            id: "PR_1",
            number: 31,
            url: "https://github.com/acme/blog/pull/31",
            state: "open",
            headSha: HEAD,
            labels: ["afk-agent"],
            events: [
              {
                kind: "labeled",
                label: "afk-agent",
                at: new Date("2026-12-09T10:00:00Z"),
                actor: { kind: "user", id: "U_me" },
                labelUpdatedAt: new Date("2026-12-01T00:00:00Z"),
              },
            ],
          },
        ],
      }),
    });
  });

  test("passes the repository and the label as variables, never in the query", async () => {
    await read([{ json: page([]) }]);

    const args = argsOf(1);
    const query = args.find((arg) => arg.startsWith("query=")) ?? "";
    expect({
      leadingArgs: args.slice(0, 3),
      owner: args.includes("owner=acme"),
      name: args.includes("name=blog"),
      label: args.includes("label=afk-agent"),
      queryHasLabel: query.includes("afk-agent"),
      queryHasOwner: query.includes("acme"),
      noRawFields: !args.includes("-F"),
    }).toEqual({
      leadingArgs: ["api", "graphql", "-f"],
      owner: true,
      name: true,
      label: true,
      queryHasLabel: false,
      queryHasOwner: false,
      noRawFields: true,
    });
  });

  test("asks for the open pull requests with the label, the newest update first", async () => {
    await read([{ json: page([]) }]);

    const query = argsOf(1).find((arg) => arg.startsWith("query=")) ?? "";
    expect(query).toContain(
      "pullRequests(labels: [$label], states: OPEN, first: 30, after: $after, orderBy: {field: UPDATED_AT, direction: DESC})",
    );
  });

  test("asks for the label events only, and not for the author or the fork", async () => {
    await read([{ json: page([]) }]);

    const query = argsOf(1).find((arg) => arg.startsWith("query=")) ?? "";
    expect({
      labelEvents: query.includes("itemTypes: [LABELED_EVENT]"),
      author: query.includes("author"),
      fork: query.includes("isCrossRepository"),
    }).toEqual({ labelEvents: true, author: false, fork: false });
  });

  test("reports that the label does not exist", async () => {
    const answer = await read([
      { json: page([], { repository: { label: null } }) },
    ]);

    expect(answer).toEqual({
      ok: true,
      value: expect.objectContaining({ labelExists: false }),
    });
  });

  test("returns null for a repository that cannot be read", async () => {
    const answer = await read([
      {
        json: {
          ...page([], { repository: null }),
          errors: [{ type: "NOT_FOUND" }],
        },
        exitCode: 1,
      },
    ]);

    expect(answer).toEqual({ ok: true, value: null });
  });

  test("reads the next page with the cursor", async () => {
    await read([
      { json: page([pullRequestNode("PR_1")], { next: "CUR_1" }) },
      { json: page([pullRequestNode("PR_2", {}, 32)]) },
    ]);

    expect(argsOf(2)).toContain("after=CUR_1");
  });

  test("joins the pages", async () => {
    const answer = await read([
      { json: page([pullRequestNode("PR_1")], { next: "CUR_1" }) },
      { json: page([pullRequestNode("PR_2", {}, 32)]) },
    ]);

    expect(
      answer.ok && answer.value?.pullRequests.map((pull) => pull.id),
    ).toEqual(["PR_1", "PR_2"]);
  });

  test("keeps a pull request once when two pages hold it", async () => {
    const answer = await read([
      { json: page([pullRequestNode("PR_1")], { next: "CUR_1" }) },
      { json: page([pullRequestNode("PR_1")]) },
    ]);

    expect(answer.ok && answer.value?.pullRequests).toHaveLength(1);
  });

  test("stops at the page cap and says that it did not read everything", async () => {
    const answers = [1, 2, 3, 4].map((n) => ({
      json: page([pullRequestNode(`PR_${n}`, {}, n)], { next: `CUR_${n}` }),
    }));

    const answer = await read(answers);

    expect(answer).toEqual({
      ok: true,
      value: expect.objectContaining({ truncated: true }),
    });
    expect(calls()).toBe(PAGE_CAP);
  });

  test("fails when the viewer differs between pages", async () => {
    const answer = await read([
      { json: page([], { next: "CUR_1" }) },
      { json: page([], { viewer: "U_other" }) },
    ]);

    expect(answer).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test("fails when the repository differs between pages", async () => {
    const answer = await read([
      { json: page([], { next: "CUR_1" }) },
      { json: page([], { repository: { id: "R_2" } }) },
    ]);

    expect(answer).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test.each<[string, unknown, GithubActor | null]>([
    ["a bot", { __typename: "Bot", id: "B_1" }, { kind: "other" }],
    ["a user without an id", { __typename: "User" }, { kind: "other" }],
    ["nobody", null, null],
  ])(
    "reads %s as the actor of a label event",
    async (_case, actor, expected) => {
      const node = pullRequestNode("PR_1", {
        timelineItems: {
          nodes: [
            {
              __typename: "LabeledEvent",
              createdAt: "2026-12-09T10:00:00Z",
              label: { name: "afk-agent", updatedAt: "2026-12-01T00:00:00Z" },
              actor,
            },
          ],
        },
      });

      const answer = await read([{ json: page([node]) }]);

      const [pull] = answer.ok ? (answer.value?.pullRequests ?? []) : [];
      expect(pull?.readable && pull.events[0]?.actor).toEqual(expected);
    },
  );

  test.each([
    ["closed", "closed"],
    ["merged", "merged"],
  ] as const)(
    "reads the state %s of a pull request",
    async (state, expected) => {
      const answer = await read([
        {
          json: page([pullRequestNode("PR_1", { state: state.toUpperCase() })]),
        },
      ]);

      const [pull] = answer.ok ? (answer.value?.pullRequests ?? []) : [];
      expect(pull?.readable && pull.state).toBe(expected);
    },
  );

  test("returns a pull request whose details cannot be read as unreadable", async () => {
    const answer = await read([
      { json: page([pullRequestNode("PR_1", { labels: null })]) },
    ]);

    expect(answer).toEqual({
      ok: true,
      value: expect.objectContaining({
        pullRequests: [
          {
            readable: false,
            id: "PR_1",
            number: 31,
            url: "https://github.com/acme/blog/pull/31",
          },
        ],
      }),
    });
  });

  test("returns a pull request whose head is not a commit id as unreadable", async () => {
    const answer = await read([
      {
        json: page([
          pullRequestNode("PR_1", { headRefOid: "refs/heads/main" }),
        ]),
      },
    ]);

    expect(answer.ok && answer.value?.pullRequests[0]?.readable).toBe(false);
  });

  test("returns a pull request with an event of an unknown kind as unreadable", async () => {
    const node = pullRequestNode("PR_1", {
      timelineItems: { nodes: [{ __typename: "ClosedEvent" }] },
    });

    const answer = await read([{ json: page([node]) }]);

    const [pull] = answer.ok ? (answer.value?.pullRequests ?? []) : [];
    expect(pull?.readable).toBe(false);
  });

  test("skips a pull request with a URL that is not of the repository", async () => {
    const node = pullRequestNode("PR_1", {
      url: "https://github.com/other/blog/pull/31",
    });

    const answer = await read([{ json: page([node]) }]);

    expect(answer.ok && answer.value?.pullRequests).toEqual([]);
  });

  test("accepts a URL that differs from the answered name only in case", async () => {
    const node = pullRequestNode("PR_1", {
      url: "https://github.com/Acme/Blog/pull/31",
    });

    const answer = await read([{ json: page([node]) }]);

    expect(answer.ok && answer.value?.pullRequests).toHaveLength(1);
  });

  test("skips a pull request that cannot even be told apart, and logs how many", async () => {
    const logs: string[] = [];
    const gh = fakeGh([{ json: page([{ id: 1 }, pullRequestNode("PR_1")]) }]);

    const answer = await reader(gh, {
      log: (message) => logs.push(message),
    }).readLabeledPullRequests("acme/blog", "afk-agent");

    expect({
      count: answer.ok && answer.value?.pullRequests.length,
      logs,
    }).toEqual({
      count: 1,
      logs: [
        "Skipped 1 pull request(s) of acme/blog: their shape could not be read",
      ],
    });
  });

  test("fails for an answer in a shape that it does not know", async () => {
    const answer = await read([{ json: { data: { viewer: null } } }]);

    expect(answer).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test("fails for output larger than the limit, and logs it", async () => {
    const logs: string[] = [];
    const gh = fakeGh([{ json: page([pullRequestNode("PR_1")]) }]);

    const answer = await reader(gh, {
      maxStdoutBytes: 100,
      log: (message) => logs.push(message),
    }).readLabeledPullRequests("acme/blog", "afk-agent");

    expect({ answer, logs }).toEqual({
      answer: { ok: false, failure: "gh_unexpected" },
      logs: ["Stopped gh: the output was larger than 100 bytes"],
    });
  });

  test("fails when gh cannot be started", async () => {
    const answer = await reader(
      join(folder, "missing"),
    ).readLabeledPullRequests("acme/blog", "afk-agent");

    expect(answer).toEqual({ ok: false, failure: "gh_missing" });
  });

  test("fails when gh asks for a login", async () => {
    const answer = await read([{ exitCode: 4, stderr: "gh auth login" }]);

    expect(answer).toEqual({ ok: false, failure: "gh_unauthenticated" });
  });

  test("fails when the rate limit is reached", async () => {
    const answer = await read([
      { exitCode: 1, stderr: "API rate limit exceeded" },
    ]);

    expect(answer).toEqual({ ok: false, failure: "gh_rate_limited" });
  });

  test.each([
    ["a full name that is not a full name", "acme", "afk-agent"],
    ["a full name that leaves the folder", "acme/..", "afk-agent"],
    ["a label that starts with a hyphen", "acme/blog", "-agent"],
    ["a label with a line break", "acme/blog", "afk\nagent"],
    ["an empty label", "acme/blog", ""],
    ["a label that is too long", "acme/blog", "a".repeat(51)],
  ])("does not call gh with %s", async (_case, fullName, label) => {
    const gh = fakeGh([{ json: page([]) }]);

    const answer = await reader(gh).readLabeledPullRequests(fullName, label);

    expect({ answer, calls: calls() }).toEqual({
      answer: { ok: false, failure: "gh_unexpected" },
      calls: 0,
    });
  });
});

describe("readPullRequestStates", () => {
  function states(nodes: unknown[]) {
    return { json: { data: { nodes } } };
  }

  test("reads whether each pull request is open, closed or merged", async () => {
    const command = fakeGh([
      states([
        { __typename: "PullRequest", id: "PR_1", state: "OPEN" },
        { __typename: "PullRequest", id: "PR_2", state: "CLOSED" },
        { __typename: "PullRequest", id: "PR_3", state: "MERGED" },
      ]),
    ]);

    const answer = await reader(command).readPullRequestStates([
      "PR_1",
      "PR_2",
      "PR_3",
    ]);

    expect(answer).toEqual({
      ok: true,
      value: new Map([
        ["PR_1", "open"],
        ["PR_2", "closed"],
        ["PR_3", "merged"],
      ]),
    });
  });

  test("passes the IDs as variables with -f, not in the text of the query", async () => {
    const command = fakeGh([states([])]);

    await reader(command).readPullRequestStates(["PR_1", "PR_2"]);

    expect(argsOf(1).filter((arg) => arg.startsWith("ids[]="))).toEqual([
      "ids[]=PR_1",
      "ids[]=PR_2",
    ]);
  });

  test("does not put an ID in the query", async () => {
    const command = fakeGh([states([])]);

    await reader(command).readPullRequestStates(["PR_1"]);

    expect(
      argsOf(1)
        .find((arg) => arg.startsWith("query="))
        ?.includes("PR_1"),
    ).toBe(false);
  });

  test("asks for the state of pull requests only", async () => {
    const command = fakeGh([states([])]);

    await reader(command).readPullRequestStates(["PR_1"]);

    expect(argsOf(1)).toContain(
      "query=query($ids: [ID!]!) { nodes(ids: $ids) { __typename ... on PullRequest { id state } } }",
    );
  });

  test("reads in batches of 50 IDs", async () => {
    const command = fakeGh([states([]), states([]), states([])]);
    const ids = Array.from({ length: 120 }, (_, index) => `PR_${index}`);

    await reader(command).readPullRequestStates(ids);

    expect(calls()).toBe(3);
  });

  test("puts the answers of all batches together", async () => {
    const ids = Array.from({ length: 51 }, (_, index) => `PR_${index}`);
    const command = fakeGh([
      states(
        ids
          .slice(0, 50)
          .map((id) => ({ __typename: "PullRequest", id, state: "OPEN" })),
      ),
      states([{ __typename: "PullRequest", id: "PR_50", state: "CLOSED" }]),
    ]);

    const answer = await reader(command).readPullRequestStates(ids);

    expect(answer.ok && answer.value.size).toBe(51);
  });

  test("does not call gh when there is no ID", async () => {
    const command = fakeGh([]);

    await reader(command).readPullRequestStates([]);

    expect(calls()).toBe(0);
  });

  test("leaves out a node that is not a pull request", async () => {
    const command = fakeGh([
      states([
        { __typename: "Issue", id: "I_1" },
        { __typename: "PullRequest", id: "PR_2", state: "CLOSED" },
      ]),
    ]);

    const answer = await reader(command).readPullRequestStates(["I_1", "PR_2"]);

    expect(answer.ok && [...answer.value.keys()]).toEqual(["PR_2"]);
  });

  test("leaves out a pull request that GitHub could not find", async () => {
    const command = fakeGh([
      {
        exitCode: 1,
        json: {
          data: {
            nodes: [
              null,
              { __typename: "PullRequest", id: "PR_2", state: "OPEN" },
            ],
          },
          errors: [{ type: "NOT_FOUND", path: ["nodes", 0] }],
        },
      },
    ]);

    const answer = await reader(command).readPullRequestStates([
      "PR_1",
      "PR_2",
    ]);

    expect(answer.ok && [...answer.value.keys()]).toEqual(["PR_2"]);
  });

  test("reads the other pull requests when GitHub refuses one", async () => {
    const command = fakeGh([
      {
        exitCode: 1,
        json: {
          data: {
            nodes: [
              null,
              { __typename: "PullRequest", id: "PR_2", state: "MERGED" },
              null,
            ],
          },
          errors: [
            { type: "FORBIDDEN", path: ["nodes", 0] },
            { type: "NOT_FOUND", path: ["nodes", 2] },
          ],
        },
      },
    ]);

    expect(
      await reader(command).readPullRequestStates(["PR_1", "PR_2", "PR_3"]),
    ).toEqual({ ok: true, value: new Map([["PR_2", "merged"]]) });
  });

  test("leaves out a pull request with a state that it does not know", async () => {
    const command = fakeGh([
      states([{ __typename: "PullRequest", id: "PR_1", state: "DRAFT" }]),
    ]);

    const answer = await reader(command).readPullRequestStates(["PR_1"]);

    expect(answer.ok && answer.value.size).toBe(0);
  });

  test("fails for an answer in a shape that it does not know", async () => {
    const command = fakeGh([{ json: { data: {} } }]);

    expect(await reader(command).readPullRequestStates(["PR_1"])).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("fails for an ID that is not a node ID", async () => {
    const command = fakeGh([states([])]);

    expect(await reader(command).readPullRequestStates(["a b"])).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("fails when gh asks for a login", async () => {
    const command = fakeGh([{ exitCode: 4, stderr: "gh auth login" }]);

    expect(await reader(command).readPullRequestStates(["PR_1"])).toEqual({
      ok: false,
      failure: "gh_unauthenticated",
    });
  });
});

describe("readPullRequest", () => {
  function snapshot(overrides: Record<string, unknown> = {}) {
    return {
      json: {
        data: {
          viewer: { id: "U_me", login: "me" },
          node: {
            __typename: "PullRequest",
            id: "PR_1",
            state: "OPEN",
            isCrossRepository: false,
            headRefOid: HEAD,
            baseRefName: "main",
            lastEditedAt: null,
            editor: null,
            author: USER,
            repository: { id: "R_1", nameWithOwner: "acme/blog" },
            labels: { nodes: [{ name: "afk-agent" }] },
            titleEvents: { nodes: [] },
            timelineItems: {
              nodes: [
                {
                  __typename: "LabeledEvent",
                  createdAt: "2026-12-09T10:00:00Z",
                  label: {
                    name: "afk-agent",
                    updatedAt: "2026-12-01T00:00:00Z",
                  },
                  actor: USER,
                },
              ],
            },
            ...overrides,
          },
        },
      },
    };
  }

  test("reads the state, the author, the fork, the head and the repository", async () => {
    const answer = await reader(fakeGh([snapshot()])).readPullRequest("PR_1");

    expect(answer).toEqual({
      ok: true,
      value: {
        viewerId: "U_me",
        viewerLogin: "me",
        id: "PR_1",
        state: "open",
        authorId: "U_me",
        isCrossRepository: false,
        headSha: HEAD,
        baseRefName: "main",
        repositoryId: "R_1",
        repositoryName: "acme/blog",
        bodyEditedByOther: false,
        titleEditedByOther: false,
        labels: ["afk-agent"],
        events: [
          {
            kind: "labeled",
            label: "afk-agent",
            at: new Date("2026-12-09T10:00:00Z"),
            actor: { kind: "user", id: "U_me" },
            labelUpdatedAt: new Date("2026-12-01T00:00:00Z"),
          },
        ],
      },
    });
  });

  test.each<[string, Record<string, unknown>, boolean]>([
    ["never edited", { lastEditedAt: null, editor: null }, false],
    [
      "edited by the viewer",
      { lastEditedAt: "2026-12-09T10:00:00Z", editor: USER },
      false,
    ],
    [
      "edited by another user",
      {
        lastEditedAt: "2026-12-09T10:00:00Z",
        editor: { __typename: "User", id: "U_other" },
      },
      true,
    ],
    [
      "edited by a bot",
      {
        lastEditedAt: "2026-12-09T10:00:00Z",
        editor: { __typename: "Bot", id: "B_1" },
      },
      true,
    ],
    [
      "edited by an account that is gone",
      { lastEditedAt: "2026-12-09T10:00:00Z", editor: null },
      true,
    ],
  ])(
    "tells whether the body was last edited by another: %s",
    async (_case, edit, expected) => {
      const answer = await reader(fakeGh([snapshot(edit)])).readPullRequest(
        "PR_1",
      );

      expect(answer.ok && answer.value?.bodyEditedByOther).toBe(expected);
    },
  );

  test.each<[string, Record<string, unknown>[], boolean]>([
    ["never renamed", [], false],
    [
      "renamed by the viewer",
      [{ __typename: "RenamedTitleEvent", actor: USER }],
      false,
    ],
    [
      "renamed by another user",
      [
        {
          __typename: "RenamedTitleEvent",
          actor: { __typename: "User", id: "U_other" },
        },
      ],
      true,
    ],
    [
      "renamed by a bot",
      [
        {
          __typename: "RenamedTitleEvent",
          actor: { __typename: "Bot", id: "B_1" },
        },
      ],
      true,
    ],
    [
      "renamed by an account that is gone",
      [{ __typename: "RenamedTitleEvent", actor: null }],
      true,
    ],
  ])(
    "tells whether the title was last changed by another: %s",
    async (_case, nodes, expected) => {
      const answer = await reader(
        fakeGh([snapshot({ titleEvents: { nodes } })]),
      ).readPullRequest("PR_1");

      expect(answer.ok && answer.value?.titleEditedByOther).toBe(expected);
    },
  );

  test("asks for the last event that renamed the title", async () => {
    await reader(fakeGh([snapshot()])).readPullRequest("PR_1");

    expect(argsOf(1).join(" ")).toContain(
      "titleEvents: timelineItems(itemTypes: [RENAMED_TITLE_EVENT], last: 1)",
    );
  });

  test("asks for the name of the base branch in the same request", async () => {
    await reader(fakeGh([snapshot()])).readPullRequest("PR_1");

    expect(argsOf(1).join(" ")).toContain("headRefOid baseRefName");
  });

  test("reads the name of the base branch", async () => {
    const answer = await reader(
      fakeGh([snapshot({ baseRefName: "release/1.x" })]),
    ).readPullRequest("PR_1");

    expect(answer.ok && answer.value?.baseRefName).toBe("release/1.x");
  });

  test.each<[string, Record<string, unknown>]>([
    ["missing", { baseRefName: undefined }],
    ["null", { baseRefName: null }],
    ["empty", { baseRefName: "" }],
    ["not a string", { baseRefName: 7 }],
  ])(
    "reads the pull request without a base branch name when it is %s",
    async (_case, override) => {
      const answer = await reader(fakeGh([snapshot(override)])).readPullRequest(
        "PR_1",
      );

      expect(answer.ok && answer.value?.baseRefName).toBeNull();
    },
  );

  test("reads a pull request from a fork", async () => {
    const answer = await reader(
      fakeGh([snapshot({ isCrossRepository: true })]),
    ).readPullRequest("PR_1");

    expect(answer.ok && answer.value?.isCrossRepository).toBe(true);
  });

  test.each<[string, unknown]>([
    ["a bot", { __typename: "Bot", id: "B_1", login: "dependabot" }],
    ["nobody", null],
  ])("reads the author as nobody for %s", async (_case, author) => {
    const answer = await reader(fakeGh([snapshot({ author })])).readPullRequest(
      "PR_1",
    );

    expect(answer.ok && answer.value?.authorId).toBeNull();
  });

  test("passes the ID as a variable, not in the text of the query", async () => {
    await reader(fakeGh([snapshot()])).readPullRequest("PR_1");

    const query = argsOf(1).find((arg) => arg.startsWith("query=")) ?? "";
    expect({
      id: argsOf(1).includes("id=PR_1"),
      queryHasId: query.includes("PR_1"),
    }).toEqual({ id: true, queryHasId: false });
  });

  test("returns null for a node that is not a pull request", async () => {
    const command = fakeGh([
      {
        json: {
          data: {
            viewer: { id: "U_me", login: "me" },
            node: { __typename: "Issue" },
          },
        },
      },
    ]);

    expect(await reader(command).readPullRequest("I_1")).toEqual({
      ok: true,
      value: null,
    });
  });

  test("returns null for a pull request that GitHub could not find", async () => {
    const command = fakeGh([
      {
        exitCode: 1,
        json: {
          data: { viewer: { id: "U_me", login: "me" }, node: null },
          errors: [{ type: "NOT_FOUND" }],
        },
      },
    ]);

    expect(await reader(command).readPullRequest("PR_1")).toEqual({
      ok: true,
      value: null,
    });
  });

  test("fails for a pull request that GitHub refuses", async () => {
    const command = fakeGh([
      {
        exitCode: 1,
        json: {
          data: { viewer: { id: "U_me", login: "me" }, node: null },
          errors: [{ type: "FORBIDDEN", path: ["node"] }],
        },
      },
    ]);

    expect(await reader(command).readPullRequest("PR_1")).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("returns null for a head that is not a commit id", async () => {
    const answer = await reader(
      fakeGh([snapshot({ headRefOid: "refs/heads/main" })]),
    ).readPullRequest("PR_1");

    expect(answer).toEqual({ ok: true, value: null });
  });

  test("fails for an answer in a shape that it does not know", async () => {
    const command = fakeGh([{ json: { data: {} } }]);

    expect(await reader(command).readPullRequest("PR_1")).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("fails for an ID that is not a node ID, without calling gh", async () => {
    const command = fakeGh([snapshot()]);

    expect({
      answer: await reader(command).readPullRequest("a b"),
      calls: calls(),
    }).toEqual({
      answer: { ok: false, failure: "gh_unexpected" },
      calls: 0,
    });
  });

  test("fails when gh asks for a login", async () => {
    const command = fakeGh([{ exitCode: 4, stderr: "gh auth login" }]);

    expect(await reader(command).readPullRequest("PR_1")).toEqual({
      ok: false,
      failure: "gh_unauthenticated",
    });
  });
});

describe("readHeadChecks", () => {
  function headChecks(
    contexts: readonly unknown[] | null,
    overrides: {
      rollupState?: string;
      totalCount?: number;
      node?: unknown;
    } = {},
  ) {
    return {
      json: {
        data: {
          node: overrides.node ?? {
            __typename: "PullRequest",
            id: "PR_1",
            state: "OPEN",
            commits: {
              nodes: [
                {
                  commit: {
                    oid: HEAD,
                    statusCheckRollup:
                      contexts === null
                        ? null
                        : {
                            state: overrides.rollupState ?? "SUCCESS",
                            contexts: {
                              totalCount:
                                overrides.totalCount ?? contexts.length,
                              nodes: contexts,
                            },
                          },
                  },
                },
              ],
            },
          },
        },
      },
    };
  }

  const run = (name: string, status: string, conclusion: string | null) => ({
    __typename: "CheckRun",
    name,
    status,
    conclusion,
  });

  // 誤りの種類ごとの、断られた答え。
  const refused = (...types: readonly string[]) => ({
    exitCode: 1,
    json: { data: { node: null }, errors: types.map((type) => ({ type })) },
  });

  test("fails for a pull request that GitHub refuses, after reading it again only once", async () => {
    const command = fakeGh([refused("FORBIDDEN"), refused("FORBIDDEN")]);

    expect({
      answer: await reader(command).readHeadChecks("PR_1"),
      calls: calls(),
    }).toEqual({ answer: { ok: false, failure: "gh_unexpected" }, calls: 2 });
  });

  test.each([
    ["FORBIDDEN", ["FORBIDDEN"]],
    ["INSUFFICIENT_SCOPES", ["INSUFFICIENT_SCOPES"]],
    ["FORBIDDEN and NOT_FOUND", ["FORBIDDEN", "NOT_FOUND"]],
  ])(
    "reads the checks without the fields of the jobs when GitHub answers %s",
    async (_case, types) => {
      const command = fakeGh([
        refused(...types),
        headChecks(
          [
            run("e2e", "COMPLETED", "FAILURE"),
            {
              __typename: "StatusContext",
              context: "ci/legacy",
              state: "ERROR",
            },
          ],
          { rollupState: "FAILURE" },
        ),
      ]);

      const answer = await reader(command).readHeadChecks("PR_1");

      expect(answer).toEqual({
        ok: true,
        value: {
          state: "open",
          headSha: HEAD,
          checks: [
            { name: "e2e", outcome: "failure", jobRefused: true },
            { name: "ci/legacy", outcome: "error" },
          ],
          omitted: 0,
          rollupPending: false,
        },
      });
      expect([1, 2].map((call) => argsOf(call))).toEqual(
        [HEAD_CHECKS_QUERY, HEAD_CHECKS_WITHOUT_JOBS_QUERY].map((query) => [
          "api",
          "graphql",
          "-f",
          `query=${query}`,
          "-f",
          "id=PR_1",
        ]),
      );
    },
  );

  // レビューの前の CI の終わり待ち(`review-ci-wait.ts`)が、この答えから進み具合を決める。
  test.each([
    ["running", "IN_PROGRESS", null],
    ["finished", "COMPLETED", "FAILURE"],
  ] as const)(
    "tells that the CI is %s when the fields of the jobs are refused",
    async (progress, status, conclusion) => {
      const answer = await reader(
        fakeGh([
          refused("FORBIDDEN"),
          headChecks([run("e2e", status, conclusion)]),
        ]),
      ).readHeadChecks("PR_1");

      expect(answer.ok && answer.value && ciProgress(answer.value)).toBe(
        progress,
      );
    },
  );

  test("returns the failure of the second read when it fails for another reason", async () => {
    const command = fakeGh([
      refused("FORBIDDEN"),
      { exitCode: 1, stderr: "error connecting to api.github.com" },
    ]);

    expect(await reader(command).readHeadChecks("PR_1")).toEqual({
      ok: false,
      failure: "gh_network",
    });
  });

  test.each<[string, Answer, GhFailure]>([
    [
      "the network",
      { exitCode: 1, stderr: "error connecting to api.github.com" },
      "gh_network",
    ],
    ["the login", { exitCode: 4 }, "gh_unauthenticated"],
    ["the rate limit", refused("FORBIDDEN", "RATE_LIMITED"), "gh_rate_limited"],
    ["an unknown error", refused("FORBIDDEN", "INTERNAL"), "gh_unexpected"],
    ["an error without a type", { exitCode: 1, json: {} }, "gh_unexpected"],
  ])(
    "does not read again after a failure of %s",
    async (_case, answer, failure) => {
      const command = fakeGh([answer]);

      expect({
        answer: await reader(command).readHeadChecks("PR_1"),
        calls: calls(),
      }).toEqual({ answer: { ok: false, failure }, calls: 1 });
    },
  );

  test("reads the head commit and the names and outcomes of its checks", async () => {
    const answer = await reader(
      fakeGh([
        headChecks([
          run("test", "COMPLETED", "SUCCESS"),
          run("e2e", "COMPLETED", "FAILURE"),
        ]),
      ]),
    ).readHeadChecks("PR_1");

    expect(answer).toEqual({
      ok: true,
      value: {
        state: "open",
        headSha: HEAD,
        checks: [
          { name: "test", outcome: "success" },
          { name: "e2e", outcome: "failure" },
        ],
        omitted: 0,
        rollupPending: false,
      },
    });
  });

  test.each([
    ["IN_PROGRESS", "in_progress"],
    ["QUEUED", "queued"],
    ["WAITING", "queued"],
    ["PENDING", "queued"],
    ["REQUESTED", "queued"],
    ["SOMETHING_NEW", "unknown"],
  ] as const)("maps the run status %s to %s", async (status, outcome) => {
    const answer = await reader(
      fakeGh([headChecks([run("test", status, null)])]),
    ).readHeadChecks("PR_1");

    expect(answer.ok && answer.value?.checks[0]?.outcome).toBe(outcome);
  });

  test("maps a completed run without a conclusion to unknown", async () => {
    const answer = await reader(
      fakeGh([headChecks([run("test", "COMPLETED", null)])]),
    ).readHeadChecks("PR_1");

    expect(answer.ok && answer.value?.checks[0]?.outcome).toBe("unknown");
  });

  test("maps a conclusion that GitHub added later to unknown", async () => {
    const answer = await reader(
      fakeGh([headChecks([run("test", "COMPLETED", "EXPLODED")])]),
    ).readHeadChecks("PR_1");

    expect(answer.ok && answer.value?.checks[0]?.outcome).toBe("unknown");
  });

  test("reads a commit status by its context and state", async () => {
    const answer = await reader(
      fakeGh([
        headChecks([
          {
            __typename: "StatusContext",
            context: "ci/legacy",
            state: "PENDING",
          },
        ]),
      ]),
    ).readHeadChecks("PR_1");

    expect(answer.ok && answer.value?.checks).toEqual([
      { name: "ci/legacy", outcome: "pending" },
    ]);
  });

  test("says rollupPending when GitHub counts the checks as pending", async () => {
    const answer = await reader(
      fakeGh([
        headChecks([run("test", "COMPLETED", "SUCCESS")], {
          rollupState: "PENDING",
        }),
      ]),
    ).readHeadChecks("PR_1");

    expect(answer.ok && answer.value?.rollupPending).toBe(true);
  });

  test("counts the checks it did not read as omitted", async () => {
    const answer = await reader(
      fakeGh([
        headChecks([run("test", "COMPLETED", "SUCCESS")], { totalCount: 130 }),
      ]),
    ).readHeadChecks("PR_1");

    expect(answer.ok && answer.value?.omitted).toBe(129);
  });

  test("counts a check of a shape it does not know as omitted", async () => {
    const answer = await reader(
      fakeGh([
        headChecks([
          { __typename: "Mystery" },
          run("test", "COMPLETED", "SUCCESS"),
        ]),
      ]),
    ).readHeadChecks("PR_1");

    expect(answer.ok && answer.value?.omitted).toBe(1);
  });

  test("returns no checks for a commit that has none", async () => {
    const answer = await reader(fakeGh([headChecks(null)])).readHeadChecks(
      "PR_1",
    );

    expect(answer.ok && answer.value).toEqual({
      state: "open",
      headSha: HEAD,
      checks: [],
      omitted: 0,
      rollupPending: false,
    });
  });

  test("passes the ID as a variable, not in the text of the query", async () => {
    await reader(fakeGh([headChecks([])])).readHeadChecks("PR_1");

    const query = argsOf(1).find((arg) => arg.startsWith("query=")) ?? "";
    expect({
      id: argsOf(1).includes("id=PR_1"),
      queryHasId: query.includes("PR_1"),
    }).toEqual({ id: true, queryHasId: false });
  });

  test("returns null for a node that is not a pull request", async () => {
    const command = fakeGh([headChecks([], { node: { __typename: "Issue" } })]);

    expect(await reader(command).readHeadChecks("I_1")).toEqual({
      ok: true,
      value: null,
    });
  });

  test("returns null for a pull request without commits", async () => {
    const command = fakeGh([
      headChecks([], {
        node: {
          __typename: "PullRequest",
          id: "PR_1",
          state: "OPEN",
          commits: { nodes: [] },
        },
      }),
    ]);

    expect(await reader(command).readHeadChecks("PR_1")).toEqual({
      ok: true,
      value: null,
    });
  });

  test("returns null for a pull request that GitHub could not find", async () => {
    const command = fakeGh([
      {
        exitCode: 1,
        json: { data: { node: null }, errors: [{ type: "NOT_FOUND" }] },
      },
    ]);

    expect(await reader(command).readHeadChecks("PR_1")).toEqual({
      ok: true,
      value: null,
    });
  });

  test("fails for an answer in a shape that it does not know", async () => {
    const command = fakeGh([{ json: { data: [] } }]);

    expect(await reader(command).readHeadChecks("PR_1")).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("fails for an ID that is not a node ID, without calling gh", async () => {
    const command = fakeGh([headChecks([])]);

    expect({
      answer: await reader(command).readHeadChecks("a b"),
      calls: calls(),
    }).toEqual({
      answer: { ok: false, failure: "gh_unexpected" },
      calls: 0,
    });
  });

  test("fails when gh asks for a login", async () => {
    const command = fakeGh([{ exitCode: 4, stderr: "gh auth login" }]);

    expect(await reader(command).readHeadChecks("PR_1")).toEqual({
      ok: false,
      failure: "gh_unauthenticated",
    });
  });
});

describe("the jobs of readHeadChecks", () => {
  const RUN = {
    __typename: "CheckRun",
    name: "e2e",
    status: "COMPLETED",
    conclusion: "FAILURE",
    databaseId: 81_234_567_890,
    startedAt: "2026-12-09T00:00:00Z",
    completedAt: "2026-12-09T00:05:00Z",
    checkSuite: {
      conclusion: "FAILURE",
      app: { slug: "github-actions" },
      workflowRun: { databaseId: 7 },
    },
  };

  async function read(node: unknown) {
    const command = fakeGh([
      {
        json: {
          data: {
            node: {
              __typename: "PullRequest",
              id: "PR_1",
              state: "OPEN",
              commits: {
                nodes: [
                  {
                    commit: {
                      oid: HEAD,
                      statusCheckRollup: {
                        state: "FAILURE",
                        contexts: { totalCount: 1, nodes: [node] },
                      },
                    },
                  },
                ],
              },
            },
          },
        },
      },
    ]);
    const answer = await reader(command).readHeadChecks("PR_1");
    return answer.ok ? answer.value?.checks : undefined;
  }

  test("reads the job of a check of GitHub Actions", async () => {
    expect(await read(RUN)).toEqual([
      {
        name: "e2e",
        outcome: "failure",
        job: {
          id: 81_234_567_890,
          runId: 7,
          startedAt: new Date("2026-12-09T00:00:00Z"),
          completedAt: new Date("2026-12-09T00:05:00Z"),
        },
      },
    ]);
  });

  test.each([
    [
      "another app",
      { ...RUN, checkSuite: { ...RUN.checkSuite, app: { slug: "deployer" } } },
    ],
    ["no app", { ...RUN, checkSuite: { ...RUN.checkSuite, app: null } }],
    ["no ID", { ...RUN, databaseId: null }],
  ])("reads a check with %s as one without a job", async (_case, node) => {
    expect(await read(node)).toEqual([{ name: "e2e", outcome: "failure" }]);
  });

  test("keeps a job whose run and times cannot be read", async () => {
    expect(
      await read({
        ...RUN,
        startedAt: "soon",
        completedAt: null,
        checkSuite: { ...RUN.checkSuite, workflowRun: null },
      }),
    ).toEqual([
      {
        name: "e2e",
        outcome: "failure",
        job: {
          id: 81_234_567_890,
          runId: null,
          startedAt: null,
          completedAt: null,
        },
      },
    ]);
  });
});

describe("readJobLog", () => {
  const JOB = {
    json: {
      steps: [
        {
          name: "Test",
          conclusion: "failure",
          started_at: "2026-12-09T00:00:00Z",
          completed_at: null,
        },
      ],
    },
  };

  test("reads the steps and the log, without the colors of the terminal", async () => {
    const command = fakeGh([
      JOB,
      { stdout: "2026-12-09T00:00:00.1Z \u001b[31m(fail)\u001b[0m adds\n" },
    ]);

    expect(await reader(command).readJobLog("acme/blog", 9)).toEqual({
      ok: true,
      value: {
        steps: [
          {
            name: "Test",
            conclusion: "failure",
            startedAt: new Date("2026-12-09T00:00:00Z"),
            completedAt: null,
          },
        ],
        text: "2026-12-09T00:00:00.1Z (fail) adds\n",
      },
    });
  });

  const textOf = async (stdout: string) => {
    const answer = await reader(fakeGh([JOB, { stdout }])).readJobLog(
      "acme/blog",
      9,
    );
    return answer.ok ? answer.value?.text : undefined;
  };

  test.each([
    ["an OSC", "\u001b]", "0;title "],
    ["a DCS", "\u001bP", "q "],
    ["an SOS", "\u001bX", "q "],
    ["a PM", "\u001b^", "q "],
    ["an APC", "\u001b_", "q "],
    ["a CSI", "\u001b[", "31"],
    ["a C1 OSC", "\u009d", "0;title "],
    ["a C1 DCS", "\u0090", "q "],
    ["a C1 SOS", "\u0098", "q "],
    ["a C1 PM", "\u009e", "q "],
    ["a C1 APC", "\u009f", "q "],
    ["a C1 CSI", "\u009b", "31"],
  ])(
    "removes only the start of %s that is not closed",
    async (_case, start, rest) => {
      expect(await textOf(`a${start}${rest}\nb\n`)).toBe(`a${rest}\nb\n`);
    },
  );

  test("keeps the reason on the line of a sequence that is not closed, without its colors", async () => {
    expect(
      await textOf(
        "\u001b[31m(fail)\u001b[0m \u001b]0;a\u001b\\\u001b]error: \u001b[1mbroken\u001b[0m x\n",
      ),
    ).toBe("(fail) error: broken x\n");
  });

  test("keeps the words after a CSI that is not in the right form", async () => {
    expect(await textOf("\u001b[落ちた理由 12m\n\u009b落ちた m\n")).toBe(
      "落ちた理由 12m\n落ちた m\n",
    );
  });

  test("removes a title and a link that are closed on their line", async () => {
    expect(
      await textOf(
        "\u001b]0;title\u0007a \u001b]8;;https://example.com\u001b\\b\u001b]8;;\u001b\\\n",
      ),
    ).toBe("a b\n");
  });

  test("keeps the lines inside a sequence that is closed on a later line, for every line break", async () => {
    const breaks = Array.from({ length: 0x10000 }, (_, code) =>
      String.fromCharCode(code),
    ).filter((character) => stripControlCharacters(character) === "\n");

    const text = await textOf(
      breaks.map((end) => `a\u001b]0;title${end}b${end}c\u001b\\d`).join("\n"),
    );

    expect(text).toBe(
      breaks.map((end) => `a0;title${end}b${end}cd`).join("\n"),
    );
    expect(breaks).toContain("\n");
  });

  test("lets the failed step be cut out after a sequence that is not closed", async () => {
    const command = fakeGh([
      {
        json: {
          steps: [
            {
              name: "Test",
              conclusion: "failure",
              started_at: "2026-12-09T00:00:05Z",
              completed_at: "2026-12-09T00:00:06Z",
            },
          ],
        },
      },
      {
        stdout: [
          "2026-12-09T00:00:01.1Z setup \u001b]0;title",
          "2026-12-09T00:00:05.1Z error: broken\u001bPq",
          "2026-12-09T00:00:06.1Z \u001b[31m(fail)\u001b[0m adds",
          "2026-12-09T00:00:09.1Z cleanup",
        ].join("\n"),
      },
    ]);

    const answer = await reader(command).readJobLog("acme/blog", 9);

    expect(
      answer.ok &&
        answer.value &&
        failedStepLog(answer.value.text, answer.value.steps),
    ).toEqual({
      steps: ["Test"],
      lines: ["error: brokenq", "(fail) adds"],
      clipped: false,
    });
  });

  test("only reads, from the paths of the job", async () => {
    await reader(fakeGh([JOB, { stdout: "" }])).readJobLog("acme/blog", 9);

    expect([argsOf(1), argsOf(2)]).toEqual([
      ["api", "--method", "GET", "repos/acme/blog/actions/jobs/9"],
      [
        "api",
        "--allow-escape-sequences",
        "--method",
        "GET",
        "repos/acme/blog/actions/jobs/9/logs",
      ],
    ]);
  });

  test("reads the log of a job whose steps it cannot read", async () => {
    const command = fakeGh([{ json: { steps: "none" } }, { stdout: "a" }]);

    expect(await reader(command).readJobLog("acme/blog", 9)).toEqual({
      ok: true,
      value: { steps: [], text: "a" },
    });
  });

  const REFUSED = { exitCode: 1, stderr: "gh: Not Found (HTTP 404)" };
  const EXPIRED = { exitCode: 1, stderr: "gh: Gone (HTTP 410)" };
  const OFFLINE = { exitCode: 1, stderr: "gh: HTTP 502" };

  test.each([
    ["the job is not found", [REFUSED], 1],
    ["the log has expired", [JOB, EXPIRED], 2],
  ])("returns null when %s", async (_case, answers, count) => {
    const answer = await reader(fakeGh(answers)).readJobLog("acme/blog", 9);

    expect([answer, calls()]).toEqual([{ ok: true, value: null }, count]);
  });

  test.each([
    ["the job", [OFFLINE]],
    ["the log", [JOB, OFFLINE]],
  ])("fails when gh cannot read %s", async (_case, answers) => {
    expect(await reader(fakeGh(answers)).readJobLog("acme/blog", 9)).toEqual({
      ok: false,
      failure: "gh_network",
    });
  });

  test.each([
    ["the job", [{ stdout: "x".repeat(300) }]],
    ["the log", [JOB, { stdout: "x".repeat(300) }]],
  ])("fails when %s is larger than the limit", async (_case, answers) => {
    const logged: string[] = [];

    const answer = await reader(fakeGh(answers), {
      maxStdoutBytes: 200,
      log: (message) => logged.push(message),
    }).readJobLog("acme/blog", 9);

    expect([answer, logged]).toEqual([
      { ok: false, failure: "gh_unexpected" },
      ["Stopped gh: the output was larger than 200 bytes"],
    ]);
  });

  test("fails when gh does not answer in time", async () => {
    const command = join(folder, "gh");
    placeFakeCommand(command, "exec sleep 30");

    expect(
      await reader(command, { timeoutMs: 200 }).readJobLog("acme/blog", 9),
    ).toEqual({ ok: false, failure: "gh_timeout" });
  });

  test.each([
    ["a repository", "acme/..", 9],
    ["a job", "acme/blog", 1.5],
  ])(
    "fails for %s in another form, without calling gh",
    async (_case, name, id) => {
      const answer = await reader(fakeGh([JOB])).readJobLog(name, id);

      expect([answer, calls()]).toEqual([
        { ok: false, failure: "gh_unexpected" },
        0,
      ]);
    },
  );
});
