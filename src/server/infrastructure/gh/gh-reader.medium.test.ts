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

import type { GhFailure } from "@/server/domain/gh-failure";
import { createGhReader } from "@/server/infrastructure/gh/gh-reader";

// テストの上限。負荷の下でも、すぐ終わる偽の gh が間に合う長さにする。
const TIMEOUT_MS = 5000;
const MAX_STDOUT_BYTES = 1_000_000;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-reader-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

type Answer = {
  /** 標準出力にそのまま出す文字列。JSON は呼ぶ側が文字列にして渡す。 */
  readonly stdout?: string;
  readonly exitCode?: number;
  readonly stderr?: string;
};

// 1回だけ答える偽の gh を置き、そのパスを返す。実物の gh とネットワークには出ない。
// 受けた引数は、`args` へ、ヌル文字で区切って書く。
function fakeGh(answer: Answer): string {
  writeFileSync(join(folder, "out"), answer.stdout ?? "");
  writeFileSync(join(folder, "err"), answer.stderr ?? "");
  const path = join(folder, "gh");
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      `dir='${folder}'`,
      'n=$(cat "$dir/count" 2>/dev/null || echo 0)',
      'echo "$((n + 1))" > "$dir/count"',
      'printf \'%s\\0\' "$@" > "$dir/args"',
      'cat "$dir/out"',
      'cat "$dir/err" >&2',
      `exit ${answer.exitCode ?? 0}`,
    ].join("\n"),
    { mode: 0o755 },
  );
  return path;
}

// 終わらない偽の gh。時間切れで止められることを確かめる。
function hangingGh(): string {
  const path = join(folder, "gh");
  writeFileSync(path, ["#!/bin/sh", "sleep 30"].join("\n"), { mode: 0o755 });
  return path;
}

function calls(): number {
  return existsSync(join(folder, "count"))
    ? Number(readFileSync(join(folder, "count"), "utf8"))
    : 0;
}

function argsOf(): string[] {
  return readFileSync(join(folder, "args"), "utf8").split("\0").slice(0, -1);
}

function reader(
  command: string,
  overrides: {
    timeoutMs?: number;
    maxStdoutBytes?: number;
    log?: (message: string) => void;
  } = {},
) {
  return createGhReader({
    command,
    timeoutMs: overrides.timeoutMs ?? TIMEOUT_MS,
    maxStdoutBytes: overrides.maxStdoutBytes ?? MAX_STDOUT_BYTES,
    log: overrides.log ?? (() => undefined),
  });
}

function json(value: unknown): Answer {
  return { stdout: JSON.stringify(value) };
}

const HEAD = "b".repeat(40);

const LABEL = {
  id: "LA_1",
  name: "bug",
  description: "Something is broken",
  color: "d73a4a",
};

function prSummary(overrides: Record<string, unknown> = {}) {
  return {
    number: 7,
    title: "Add the reader",
    state: "OPEN",
    isDraft: false,
    author: { id: "U_1", is_bot: false, login: "alice", name: "Alice" },
    headRefName: "feat/reader",
    baseRefName: "main",
    labels: [LABEL],
    createdAt: "2026-12-09T01:00:00Z",
    updatedAt: "2026-12-09T02:00:00Z",
    url: "https://github.com/acme/web/pull/7",
    ...overrides,
  };
}

function prDetail(overrides: Record<string, unknown> = {}) {
  return {
    ...prSummary(),
    headRefOid: HEAD,
    body: "Reads pull requests.",
    mergeable: "MERGEABLE",
    additions: 12,
    deletions: 3,
    changedFiles: 1,
    files: [
      { path: "src/a.ts", additions: 12, deletions: 3, changeType: "MODIFIED" },
    ],
    comments: [
      {
        id: "IC_1",
        author: { login: "bob" },
        authorAssociation: "NONE",
        body: "Looks good",
        createdAt: "2026-12-09T03:00:00Z",
        url: "https://github.com/acme/web/pull/7#issuecomment-1",
      },
    ],
    reviews: [
      {
        id: "PRR_1",
        author: { login: "carol" },
        authorAssociation: "MEMBER",
        body: "Please fix",
        state: "CHANGES_REQUESTED",
        submittedAt: "2026-12-09T04:00:00Z",
      },
    ],
    statusCheckRollup: [],
    ...overrides,
  };
}

function checkRun(overrides: Record<string, unknown> = {}) {
  return {
    __typename: "CheckRun",
    name: "build",
    status: "COMPLETED",
    conclusion: "SUCCESS",
    workflowName: "CI",
    ...overrides,
  };
}

function statusContext(overrides: Record<string, unknown> = {}) {
  return {
    __typename: "StatusContext",
    context: "buildkite/web",
    state: "SUCCESS",
    targetUrl: "https://example.com/1",
    ...overrides,
  };
}

function issueSummary(overrides: Record<string, unknown> = {}) {
  return {
    number: 9,
    title: "It crashes",
    state: "OPEN",
    author: { id: "U_2", is_bot: false, login: "dave", name: "Dave" },
    labels: [LABEL],
    createdAt: "2026-12-08T01:00:00Z",
    updatedAt: "2026-12-08T02:00:00Z",
    url: "https://github.com/acme/web/issues/9",
    ...overrides,
  };
}

function issueDetail(overrides: Record<string, unknown> = {}) {
  return {
    ...issueSummary(),
    body: "Steps to reproduce",
    comments: [
      {
        id: "IC_9",
        author: { login: "erin" },
        body: "Same here",
        createdAt: "2026-12-08T03:00:00Z",
      },
    ],
    ...overrides,
  };
}

const PR_NOT_FOUND = {
  exitCode: 1,
  stderr:
    "GraphQL: Could not resolve to a PullRequest with the number of 99. (repository.pullRequest)\n",
};

const ISSUE_NOT_FOUND = {
  exitCode: 1,
  stderr:
    "GraphQL: Could not resolve to an issue or pull request with the number of 99. (repository.issue)\n",
};

const UNEXPECTED = { ok: false, failure: "gh_unexpected" } as const;

describe("listPullRequests", () => {
  const FILTER = { state: "open", limit: 30 } as const;

  test("maps the pull requests", async () => {
    const gh = fakeGh(json([prSummary({ state: "MERGED", isDraft: true })]));

    const answer = await reader(gh).listPullRequests("acme/web", FILTER);

    expect(answer).toEqual({
      ok: true,
      value: [
        {
          number: 7,
          title: "Add the reader",
          state: "merged",
          draft: true,
          author: "alice",
          head: "feat/reader",
          base: "main",
          labels: ["bug"],
          createdAt: "2026-12-09T01:00:00Z",
          updatedAt: "2026-12-09T02:00:00Z",
          url: "https://github.com/acme/web/pull/7",
        },
      ],
    });
  });

  test("returns an empty list", async () => {
    const gh = fakeGh(json([]));

    const answer = await reader(gh).listPullRequests("acme/web", FILTER);

    expect(answer).toEqual({ ok: true, value: [] });
  });

  test("asks gh for the repository, the state and the limit", async () => {
    const gh = fakeGh(json([]));

    await reader(gh).listPullRequests("acme/web", {
      state: "merged",
      limit: 5,
    });

    expect(argsOf()).toEqual([
      "pr",
      "list",
      "-R",
      "acme/web",
      "--state",
      "merged",
      "--limit",
      "5",
      "--json",
      "number,title,state,isDraft,author,headRefName,baseRefName,labels,createdAt,updatedAt,url",
    ]);
  });

  test("treats a missing author as null", async () => {
    const { author: _author, ...withoutAuthor } = prSummary();
    const gh = fakeGh(json([withoutAuthor]));

    const answer = await reader(gh).listPullRequests("acme/web", FILTER);

    expect(answer).toMatchObject({ value: [{ author: null }] });
  });

  test("treats a null author as null", async () => {
    const gh = fakeGh(json([prSummary({ author: null })]));

    const answer = await reader(gh).listPullRequests("acme/web", FILTER);

    expect(answer).toMatchObject({ value: [{ author: null }] });
  });

  test("treats an empty login as null", async () => {
    const gh = fakeGh(json([prSummary({ author: { login: "" } })]));

    const answer = await reader(gh).listPullRequests("acme/web", FILTER);

    expect(answer).toMatchObject({ value: [{ author: null }] });
  });

  test("treats an author without a login as null", async () => {
    const gh = fakeGh(json([prSummary({ author: {} })]));

    const answer = await reader(gh).listPullRequests("acme/web", FILTER);

    expect(answer).toMatchObject({ value: [{ author: null }] });
  });

  test("fails when an entry does not have the expected shape", async () => {
    const gh = fakeGh(json([prSummary({ state: "DRAFTED" })]));

    const answer = await reader(gh).listPullRequests("acme/web", FILTER);

    expect(answer).toEqual(UNEXPECTED);
  });

  test("fails when the output is not JSON", async () => {
    const gh = fakeGh({ stdout: "not json" });

    const answer = await reader(gh).listPullRequests("acme/web", FILTER);

    expect(answer).toEqual(UNEXPECTED);
  });

  test("does not treat a missing number as a missing pull request", async () => {
    const gh = fakeGh(PR_NOT_FOUND);

    const answer = await reader(gh).listPullRequests("acme/web", FILTER);

    expect(answer).toEqual(UNEXPECTED);
  });

  test.each([
    ["a name that is not an owner and a name", "acme"],
    ["a name with a flag in it", "acme/web --json x"],
  ])("does not call gh for %s", async (_case, fullName) => {
    const gh = fakeGh(json([]));

    const answer = await reader(gh).listPullRequests(fullName, FILTER);

    expect([answer, calls()]).toEqual([UNEXPECTED, 0]);
  });

  test.each([
    ["zero", 0],
    ["a negative number", -1],
    ["a number that is not an integer", 1.5],
    ["NaN", Number.NaN],
    ["a number that is not a safe integer", 2 ** 60],
  ])("does not call gh for a limit of %s", async (_case, limit) => {
    const gh = fakeGh(json([]));

    const answer = await reader(gh).listPullRequests("acme/web", {
      state: "all",
      limit,
    });

    expect([answer, calls()]).toEqual([UNEXPECTED, 0]);
  });
});

describe("readPullRequest", () => {
  test("maps the pull request", async () => {
    const gh = fakeGh(json(prDetail()));

    const answer = await reader(gh).readPullRequest("acme/web", 7);

    expect(answer).toEqual({
      ok: true,
      value: {
        number: 7,
        title: "Add the reader",
        state: "open",
        draft: false,
        author: "alice",
        head: "feat/reader",
        base: "main",
        labels: ["bug"],
        createdAt: "2026-12-09T01:00:00Z",
        updatedAt: "2026-12-09T02:00:00Z",
        url: "https://github.com/acme/web/pull/7",
        headSha: HEAD,
        body: "Reads pull requests.",
        mergeable: "mergeable",
        additions: 12,
        deletions: 3,
        changedFiles: 1,
        files: [{ path: "src/a.ts", additions: 12, deletions: 3 }],
        checks: [],
        comments: [
          {
            author: "bob",
            body: "Looks good",
            createdAt: "2026-12-09T03:00:00Z",
          },
        ],
        reviews: [
          {
            author: "carol",
            state: "changes_requested",
            body: "Please fix",
            submittedAt: "2026-12-09T04:00:00Z",
          },
        ],
      },
    });
  });

  test("asks gh for the number, the repository and the fields", async () => {
    const gh = fakeGh(json(prDetail()));

    await reader(gh).readPullRequest("acme/web", 7);

    expect(argsOf()).toEqual([
      "pr",
      "view",
      "7",
      "-R",
      "acme/web",
      "--json",
      "number,title,state,isDraft,author,headRefName,baseRefName,labels,createdAt,updatedAt,url,headRefOid,body,mergeable,additions,deletions,changedFiles,files,comments,reviews,statusCheckRollup",
    ]);
  });

  test("maps a finished check run", async () => {
    const gh = fakeGh(json(prDetail({ statusCheckRollup: [checkRun()] })));

    const answer = await reader(gh).readPullRequest("acme/web", 7);

    expect(answer).toMatchObject({
      value: {
        checks: [{ name: "build", status: "completed", conclusion: "success" }],
      },
    });
  });

  test("maps a check run that has not finished to a null conclusion", async () => {
    const gh = fakeGh(
      json(
        prDetail({
          statusCheckRollup: [
            checkRun({ status: "IN_PROGRESS", conclusion: "" }),
          ],
        }),
      ),
    );

    const answer = await reader(gh).readPullRequest("acme/web", 7);

    expect(answer).toMatchObject({
      value: {
        checks: [{ name: "build", status: "in_progress", conclusion: null }],
      },
    });
  });

  test("maps a check run without a conclusion to null", async () => {
    const { conclusion: _conclusion, ...withoutConclusion } = checkRun({
      status: "QUEUED",
    });
    const gh = fakeGh(
      json(prDetail({ statusCheckRollup: [withoutConclusion] })),
    );

    const answer = await reader(gh).readPullRequest("acme/web", 7);

    expect(answer).toMatchObject({
      value: { checks: [{ status: "queued", conclusion: null }] },
    });
  });

  test("maps a check run with a null conclusion to null", async () => {
    const gh = fakeGh(
      json(
        prDetail({
          statusCheckRollup: [checkRun({ status: "QUEUED", conclusion: null })],
        }),
      ),
    );

    const answer = await reader(gh).readPullRequest("acme/web", 7);

    expect(answer).toMatchObject({
      value: { checks: [{ status: "queued", conclusion: null }] },
    });
  });

  test("maps a finished status context to a completed check", async () => {
    const gh = fakeGh(
      json(
        prDetail({ statusCheckRollup: [statusContext({ state: "FAILURE" })] }),
      ),
    );

    const answer = await reader(gh).readPullRequest("acme/web", 7);

    expect(answer).toMatchObject({
      value: {
        checks: [
          { name: "buildkite/web", status: "completed", conclusion: "failure" },
        ],
      },
    });
  });

  test("maps a pending status context to a pending check", async () => {
    const gh = fakeGh(
      json(
        prDetail({ statusCheckRollup: [statusContext({ state: "PENDING" })] }),
      ),
    );

    const answer = await reader(gh).readPullRequest("acme/web", 7);

    expect(answer).toMatchObject({
      value: {
        checks: [
          { name: "buildkite/web", status: "pending", conclusion: null },
        ],
      },
    });
  });

  test("maps an expected status context to a pending check", async () => {
    const gh = fakeGh(
      json(
        prDetail({ statusCheckRollup: [statusContext({ state: "EXPECTED" })] }),
      ),
    );

    const answer = await reader(gh).readPullRequest("acme/web", 7);

    expect(answer).toMatchObject({
      value: { checks: [{ status: "pending", conclusion: null }] },
    });
  });

  test("keeps the order of the checks", async () => {
    const gh = fakeGh(
      json(
        prDetail({
          statusCheckRollup: [
            checkRun({ name: "b" }),
            statusContext({ context: "a" }),
          ],
        }),
      ),
    );

    const answer = await reader(gh).readPullRequest("acme/web", 7);

    expect(answer).toMatchObject({
      value: { checks: [{ name: "b" }, { name: "a" }] },
    });
  });

  test("maps a review that was not submitted to a null time", async () => {
    const gh = fakeGh(
      json(
        prDetail({
          reviews: [{ author: { login: "carol" }, body: "", state: "PENDING" }],
        }),
      ),
    );

    const answer = await reader(gh).readPullRequest("acme/web", 7);

    expect(answer).toMatchObject({
      value: { reviews: [{ state: "pending", submittedAt: null }] },
    });
  });

  test("maps a review with an empty time to a null time", async () => {
    const gh = fakeGh(
      json(
        prDetail({
          reviews: [
            {
              author: null,
              body: "",
              state: "COMMENTED",
              submittedAt: "",
            },
          ],
        }),
      ),
    );

    const answer = await reader(gh).readPullRequest("acme/web", 7);

    expect(answer).toMatchObject({
      value: { reviews: [{ author: null, submittedAt: null }] },
    });
  });

  test("lowercases the mergeable state", async () => {
    const gh = fakeGh(json(prDetail({ mergeable: "CONFLICTING" })));

    const answer = await reader(gh).readPullRequest("acme/web", 7);

    expect(answer).toMatchObject({ value: { mergeable: "conflicting" } });
  });

  test("returns null for a number that does not exist", async () => {
    const gh = fakeGh(PR_NOT_FOUND);

    const answer = await reader(gh).readPullRequest("acme/web", 99);

    expect(answer).toEqual({ ok: true, value: null });
  });

  test("fails for a repository that cannot be found", async () => {
    const gh = fakeGh({
      exitCode: 1,
      stderr:
        "GraphQL: Could not resolve to a Repository with the name 'acme/web'. (repository)\n",
    });

    const answer = await reader(gh).readPullRequest("acme/web", 7);

    expect(answer).toEqual(UNEXPECTED);
  });

  test("fails when a field is missing", async () => {
    const { body: _body, ...withoutBody } = prDetail();
    const gh = fakeGh(json(withoutBody));

    const answer = await reader(gh).readPullRequest("acme/web", 7);

    expect(answer).toEqual(UNEXPECTED);
  });

  test("fails for a check of a kind it does not know", async () => {
    const gh = fakeGh(
      json(prDetail({ statusCheckRollup: [{ __typename: "Other" }] })),
    );

    const answer = await reader(gh).readPullRequest("acme/web", 7);

    expect(answer).toEqual(UNEXPECTED);
  });

  test.each([
    ["zero", 0],
    ["a negative number", -1],
    ["a number that is not an integer", 1.5],
    ["NaN", Number.NaN],
    ["a number that is not a safe integer", 2 ** 60],
  ])("does not call gh for a number of %s", async (_case, number) => {
    const gh = fakeGh(json(prDetail()));

    const answer = await reader(gh).readPullRequest("acme/web", number);

    expect([answer, calls()]).toEqual([UNEXPECTED, 0]);
  });

  test("does not call gh for a name that is not an owner and a name", async () => {
    const gh = fakeGh(json(prDetail()));

    const answer = await reader(gh).readPullRequest("acme", 7);

    expect([answer, calls()]).toEqual([UNEXPECTED, 0]);
  });
});

describe("readPullRequestDiff", () => {
  const DIFF =
    "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n";

  test("returns the diff as it is", async () => {
    const gh = fakeGh({ stdout: DIFF });

    const answer = await reader(gh).readPullRequestDiff("acme/web", 7);

    expect(answer).toEqual({ ok: true, value: DIFF });
  });

  test("returns an empty diff", async () => {
    const gh = fakeGh({ stdout: "" });

    const answer = await reader(gh).readPullRequestDiff("acme/web", 7);

    expect(answer).toEqual({ ok: true, value: "" });
  });

  test("asks gh for the number and the repository", async () => {
    const gh = fakeGh({ stdout: DIFF });

    await reader(gh).readPullRequestDiff("acme/web", 7);

    expect(argsOf()).toEqual(["pr", "diff", "7", "-R", "acme/web"]);
  });

  test("returns null for a number that does not exist", async () => {
    const gh = fakeGh(PR_NOT_FOUND);

    const answer = await reader(gh).readPullRequestDiff("acme/web", 99);

    expect(answer).toEqual({ ok: true, value: null });
  });

  test("fails when the diff is too large for GitHub", async () => {
    const gh = fakeGh({
      exitCode: 1,
      stderr:
        "could not find pull request diff: HTTP 406: Sorry, the diff exceeded the maximum number of lines (20000) (https://api.github.com/repos/acme/web/pulls/7)\n",
    });

    const answer = await reader(gh).readPullRequestDiff("acme/web", 7);

    expect(answer).toEqual(UNEXPECTED);
  });

  test("does not call gh for a number of zero", async () => {
    const gh = fakeGh({ stdout: DIFF });

    const answer = await reader(gh).readPullRequestDiff("acme/web", 0);

    expect([answer, calls()]).toEqual([UNEXPECTED, 0]);
  });

  test("does not call gh for a name that is not an owner and a name", async () => {
    const gh = fakeGh({ stdout: DIFF });

    const answer = await reader(gh).readPullRequestDiff("acme", 7);

    expect([answer, calls()]).toEqual([UNEXPECTED, 0]);
  });
});

describe("listIssues", () => {
  const FILTER = { state: "all", limit: 10 } as const;

  test("maps the issues", async () => {
    const gh = fakeGh(json([issueSummary({ state: "CLOSED" })]));

    const answer = await reader(gh).listIssues("acme/web", FILTER);

    expect(answer).toEqual({
      ok: true,
      value: [
        {
          number: 9,
          title: "It crashes",
          state: "closed",
          author: "dave",
          labels: ["bug"],
          createdAt: "2026-12-08T01:00:00Z",
          updatedAt: "2026-12-08T02:00:00Z",
          url: "https://github.com/acme/web/issues/9",
        },
      ],
    });
  });

  test("asks gh for the repository, the state and the limit", async () => {
    const gh = fakeGh(json([]));

    await reader(gh).listIssues("acme/web", { state: "closed", limit: 3 });

    expect(argsOf()).toEqual([
      "issue",
      "list",
      "-R",
      "acme/web",
      "--state",
      "closed",
      "--limit",
      "3",
      "--json",
      "number,title,state,author,labels,createdAt,updatedAt,url",
    ]);
  });

  test("treats a deleted author as null", async () => {
    const gh = fakeGh(json([issueSummary({ author: null })]));

    const answer = await reader(gh).listIssues("acme/web", FILTER);

    expect(answer).toMatchObject({ value: [{ author: null }] });
  });

  test("fails when an entry has a state of a pull request", async () => {
    const gh = fakeGh(json([issueSummary({ state: "MERGED" })]));

    const answer = await reader(gh).listIssues("acme/web", FILTER);

    expect(answer).toEqual(UNEXPECTED);
  });

  test("does not call gh for a limit of zero", async () => {
    const gh = fakeGh(json([]));

    const answer = await reader(gh).listIssues("acme/web", {
      state: "open",
      limit: 0,
    });

    expect([answer, calls()]).toEqual([UNEXPECTED, 0]);
  });

  test("does not call gh for a name that is not an owner and a name", async () => {
    const gh = fakeGh(json([]));

    const answer = await reader(gh).listIssues("acme", FILTER);

    expect([answer, calls()]).toEqual([UNEXPECTED, 0]);
  });
});

describe("readIssue", () => {
  test("maps the issue", async () => {
    const gh = fakeGh(json(issueDetail()));

    const answer = await reader(gh).readIssue("acme/web", 9);

    expect(answer).toEqual({
      ok: true,
      value: {
        number: 9,
        title: "It crashes",
        state: "open",
        author: "dave",
        labels: ["bug"],
        createdAt: "2026-12-08T01:00:00Z",
        updatedAt: "2026-12-08T02:00:00Z",
        url: "https://github.com/acme/web/issues/9",
        body: "Steps to reproduce",
        comments: [
          {
            author: "erin",
            body: "Same here",
            createdAt: "2026-12-08T03:00:00Z",
          },
        ],
      },
    });
  });

  test("asks gh for the number, the repository and the fields", async () => {
    const gh = fakeGh(json(issueDetail()));

    await reader(gh).readIssue("acme/web", 9);

    expect(argsOf()).toEqual([
      "issue",
      "view",
      "9",
      "-R",
      "acme/web",
      "--json",
      "number,title,state,author,labels,createdAt,updatedAt,url,body,comments",
    ]);
  });

  test("returns null for a number that does not exist", async () => {
    const gh = fakeGh(ISSUE_NOT_FOUND);

    const answer = await reader(gh).readIssue("acme/web", 99);

    expect(answer).toEqual({ ok: true, value: null });
  });

  test("returns null when gh answers with a pull request", async () => {
    const gh = fakeGh(
      json({
        ...prDetail({ state: "MERGED" }),
        statusCheckRollup: undefined,
      }),
    );

    const answer = await reader(gh).readIssue("acme/web", 7);

    expect(answer).toEqual({ ok: true, value: null });
  });

  test("does not take an issue whose URL only mentions pull", async () => {
    const gh = fakeGh(
      json(issueDetail({ url: "https://github.com/acme/pull/issues/9" })),
    );

    const answer = await reader(gh).readIssue("acme/pull", 9);

    expect(answer).toMatchObject({ ok: true, value: { number: 9 } });
  });

  test("fails when a field is missing", async () => {
    const { comments: _comments, ...withoutComments } = issueDetail();
    const gh = fakeGh(json(withoutComments));

    const answer = await reader(gh).readIssue("acme/web", 9);

    expect(answer).toEqual(UNEXPECTED);
  });

  test("fails when the answer is not an object with a URL", async () => {
    const gh = fakeGh(json([]));

    const answer = await reader(gh).readIssue("acme/web", 9);

    expect(answer).toEqual(UNEXPECTED);
  });

  test("does not call gh for a number of zero", async () => {
    const gh = fakeGh(json(issueDetail()));

    const answer = await reader(gh).readIssue("acme/web", 0);

    expect([answer, calls()]).toEqual([UNEXPECTED, 0]);
  });

  test("does not call gh for a name that is not an owner and a name", async () => {
    const gh = fakeGh(json(issueDetail()));

    const answer = await reader(gh).readIssue("acme", 9);

    expect([answer, calls()]).toEqual([UNEXPECTED, 0]);
  });
});

describe("failures", () => {
  const savedEnv = {
    GH_TOKEN: process.env.GH_TOKEN,
    GITHUB_TOKEN: process.env.GITHUB_TOKEN,
  };

  beforeEach(() => {
    delete process.env.GH_TOKEN;
    delete process.env.GITHUB_TOKEN;
  });

  afterEach(() => {
    for (const [name, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  test.each<[string, Answer, GhFailure]>([
    [
      "gh asks for a login",
      {
        exitCode: 4,
        stderr: "To get started with GitHub CLI, run: gh auth login\n",
      },
      "gh_unauthenticated",
    ],
    [
      "GitHub answers 401 without a token in the environment",
      { exitCode: 1, stderr: "HTTP 401: Bad credentials\n" },
      "gh_unauthenticated",
    ],
    [
      "GitHub limits the rate",
      { exitCode: 1, stderr: "GraphQL: API rate limit already exceeded\n" },
      "gh_rate_limited",
    ],
    [
      "GitHub cannot be reached",
      { exitCode: 1, stderr: "error connecting to api.github.com\n" },
      "gh_network",
    ],
    [
      "GitHub answers 403",
      { exitCode: 1, stderr: "HTTP 403: Resource not accessible\n" },
      "gh_unexpected",
    ],
    [
      "gh exits with an unknown code",
      { exitCode: 2, stderr: "" },
      "gh_unexpected",
    ],
    [
      "gh exits with 1 for a reason it does not know",
      { exitCode: 1, stderr: "something odd\n" },
      "gh_unexpected",
    ],
  ])("fails when %s", async (_case, answer, failure) => {
    const gh = fakeGh(answer);

    const result = await reader(gh).readPullRequest("acme/web", 7);

    expect(result).toEqual({ ok: false, failure });
  });

  test("fails with a rejected token when the environment has a token", async () => {
    process.env.GH_TOKEN = "token";
    const gh = fakeGh({ exitCode: 1, stderr: "HTTP 401: Bad credentials\n" });

    const result = await reader(gh).listIssues("acme/web", {
      state: "open",
      limit: 1,
    });

    expect(result).toEqual({ ok: false, failure: "gh_token_rejected" });
  });

  test("fails when gh is missing", async () => {
    const result = await reader(join(folder, "missing")).readPullRequestDiff(
      "acme/web",
      7,
    );

    expect(result).toEqual({ ok: false, failure: "gh_missing" });
  });

  test("fails with a timeout when gh does not answer in time", async () => {
    const result = await reader(hangingGh(), { timeoutMs: 100 }).readIssue(
      "acme/web",
      9,
    );

    expect(result).toEqual({ ok: false, failure: "gh_timeout" });
  });

  test("fails with an unexpected failure when the output is too large", async () => {
    const gh = fakeGh(json([prSummary()]));

    const result = await reader(gh, { maxStdoutBytes: 100 }).listPullRequests(
      "acme/web",
      { state: "open", limit: 1 },
    );

    expect(result).toEqual(UNEXPECTED);
  });

  test("logs that the output was too large, in words that are not about a timeout", async () => {
    const gh = fakeGh(json([prSummary()]));
    const logs: string[] = [];

    await reader(gh, {
      maxStdoutBytes: 100,
      log: (message) => logs.push(message),
    }).listPullRequests("acme/web", { state: "open", limit: 1 });

    expect(logs).toEqual([
      "Stopped gh: the output of gh pr list was larger than 100 bytes",
    ]);
  });

  test("logs nothing for an output within the cap", async () => {
    const gh = fakeGh(json([]));
    const logs: string[] = [];

    await reader(gh, { log: (message) => logs.push(message) }).listIssues(
      "acme/web",
      { state: "open", limit: 1 },
    );

    expect(logs).toEqual([]);
  });
});
