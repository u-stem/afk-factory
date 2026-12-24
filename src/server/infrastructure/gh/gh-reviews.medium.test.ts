import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import type {
  WriteFailure,
  WriteResult,
} from "@/server/application/ports/github-reviews";
import {
  composeFindingComment,
  matchInlineComments,
} from "@/server/domain/review-post";
import {
  createGhReviews,
  VIEWER_LOGIN_QUERY,
  VIEWER_REVIEWS_QUERY,
} from "@/server/infrastructure/gh/gh-reviews";

// テストの上限。負荷の下でも、すぐ終わる偽の gh が間に合う長さにする。
const TIMEOUT_MS = 5000;
// 期限で諦めることを確かめるテストの上限。遅い偽の gh は、これより十分長く眠る。
const DEADLINE_MS = 500;
const MAX_STDOUT_BYTES = 1_000_000;
const SHA = "a".repeat(40);

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-reviews-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

type Answer = {
  readonly stdout?: string;
  readonly stderr?: string;
  readonly exitCode?: number;
  readonly sleep?: boolean;
};

// 偽の gh を置き、そのパスを返す。実物の gh とネットワークには出ない。
// 呼ばれた順に、`answers` の答えを返す。尽きたら、最後の答えを返す。
// 受けた引数は `args.N` に、標準入力は `stdin.N` に書く(N は呼ばれた順の番号)。
function fakeGh(...answers: readonly Answer[]): string {
  answers.forEach((answer, index) => {
    const n = index + 1;
    writeFileSync(join(folder, `out.${n}`), answer.stdout ?? "");
    writeFileSync(join(folder, `err.${n}`), answer.stderr ?? "");
    writeFileSync(join(folder, `exit.${n}`), String(answer.exitCode ?? 0));
    writeFileSync(
      join(folder, `sleep.${n}`),
      answer.sleep === true ? "1" : "0",
    );
  });
  const path = join(folder, "gh");
  placeFakeCommand(
    path,
    [
      `dir='${folder}'`,
      'n=$(cat "$dir/count" 2>/dev/null || echo 0)',
      "n=$((n + 1))",
      'echo $n > "$dir/count"',
      `last=${answers.length}`,
      'k=$n; if [ "$k" -gt "$last" ]; then k=$last; fi',
      'printf \'%s\\0\' "$@" > "$dir/args.$n"',
      '[ "$(cat "$dir/sleep.$k")" = "1" ] && sleep 30',
      'cat > "$dir/stdin.$n"',
      'cat "$dir/out.$k"',
      'cat "$dir/err.$k" >&2',
      'exit "$(cat "$dir/exit.$k")"',
    ].join("\n"),
  );
  return path;
}

function calls(): number {
  try {
    return Number(readFileSync(join(folder, "count"), "utf8"));
  } catch {
    return 0;
  }
}

function args(call = 1): string[] {
  return readFileSync(join(folder, `args.${call}`), "utf8")
    .split("\0")
    .slice(0, -1);
}

function stdin(call = 1): unknown {
  return JSON.parse(readFileSync(join(folder, `stdin.${call}`), "utf8"));
}

function reviews(
  command: string,
  overrides: {
    timeoutMs?: number;
    maxStdoutBytes?: number;
    pageCap?: number;
    log?: (message: string) => void;
  } = {},
) {
  return createGhReviews({
    command,
    timeoutMs: overrides.timeoutMs ?? TIMEOUT_MS,
    maxStdoutBytes: overrides.maxStdoutBytes ?? MAX_STDOUT_BYTES,
    pageCap: overrides.pageCap ?? 3,
    log: overrides.log ?? (() => undefined),
  });
}

// 先に読む、ログイン名の答え。
const LOGIN = { stdout: JSON.stringify({ data: { viewer: { login: "me" } } }) };

function graphql(node: unknown, login = "me") {
  return JSON.stringify({ data: { viewer: { login }, node } });
}

function reviewNode(
  nodes: readonly unknown[],
  totalCount = nodes.length,
): unknown {
  return { __typename: "PullRequest", reviews: { totalCount, nodes } };
}

function review(overrides: Record<string, unknown> = {}) {
  return {
    id: "PRR_1",
    databaseId: 11,
    state: "COMMENTED",
    body: "text",
    url: "https://github.com/acme/blog/pull/7#pullrequestreview-11",
    author: { login: "me" },
    ...overrides,
  };
}

describe("readViewerLogin", () => {
  test("reads the login with a query that has no variable", async () => {
    const command = fakeGh(LOGIN);

    await reviews(command).readViewerLogin();

    expect(args(1)).toEqual([
      "api",
      "graphql",
      "-f",
      `query=${VIEWER_LOGIN_QUERY}`,
    ]);
  });

  test("returns the login", async () => {
    const command = fakeGh(LOGIN);

    expect(await reviews(command).readViewerLogin()).toEqual({
      ok: true,
      value: "me",
    });
  });

  test("accepts a login with an underscore", async () => {
    const command = fakeGh({
      stdout: JSON.stringify({ data: { viewer: { login: "octo_corp" } } }),
    });

    expect(await reviews(command).readViewerLogin()).toEqual({
      ok: true,
      value: "octo_corp",
    });
  });

  test("fails with gh_unexpected when the answer has no login", async () => {
    const command = fakeGh({ stdout: JSON.stringify({ data: {} }) });

    expect(await reviews(command).readViewerLogin()).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("fails with gh_unexpected for a login of a wrong shape", async () => {
    const command = fakeGh({ stdout: graphql(null, "bad login") });

    expect(await reviews(command).readViewerLogin()).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("fails with the kind of failure of gh", async () => {
    const command = fakeGh({ stderr: "gh: HTTP 502", exitCode: 1 });

    expect(await reviews(command).readViewerLogin()).toEqual({
      ok: false,
      failure: "gh_network",
    });
  });
});

describe("readViewerReviews", () => {
  test("asks with the id of the pull request as a variable", async () => {
    const command = fakeGh({ stdout: graphql(reviewNode([])) });

    await reviews(command).readViewerReviews("PR_1", "me");

    expect(args(1)).toEqual([
      "api",
      "graphql",
      "-f",
      `query=${VIEWER_REVIEWS_QUERY}`,
      "-f",
      "id=PR_1",
      "-f",
      "login=me",
    ]);
  });

  test("filters the reviews by the author in the query, so that the count is about the viewer", () => {
    expect(VIEWER_REVIEWS_QUERY).toContain(
      "reviews(author: $login, last: 100)",
    );
  });

  test("does not run gh for a login of a wrong shape", async () => {
    const command = fakeGh({ stdout: "" });

    const answer = await reviews(command).readViewerReviews(
      "PR_1",
      "bad login",
    );

    expect([answer, calls()]).toEqual([
      { ok: false, failure: "gh_unexpected" },
      0,
    ]);
  });

  test("passes a login with an underscore of a managed user", async () => {
    const command = fakeGh({ stdout: graphql(reviewNode([])) });

    await reviews(command).readViewerReviews("PR_1", "octo_corp");

    expect(args(1).at(-1)).toBe("login=octo_corp");
  });

  test("returns the reviews of the viewer, with the pending ones", async () => {
    const command = fakeGh({
      stdout: graphql(
        reviewNode([
          review(),
          review({ id: "PRR_2", databaseId: 12, state: "PENDING" }),
        ]),
      ),
    });

    const answer = await reviews(command).readViewerReviews("PR_1", "me");

    expect(answer).toEqual({
      ok: true,
      value: {
        reviews: [
          {
            nodeId: "PRR_1",
            databaseId: 11,
            state: "COMMENTED",
            body: "text",
            url: "https://github.com/acme/blog/pull/7#pullrequestreview-11",
          },
          {
            nodeId: "PRR_2",
            databaseId: 12,
            state: "PENDING",
            body: "text",
            url: "https://github.com/acme/blog/pull/7#pullrequestreview-11",
          },
        ],
        complete: true,
      },
    });
  });

  test("leaves out the reviews of other people and of a deleted user, ignoring the case of the login", async () => {
    const command = fakeGh({
      stdout: graphql(
        reviewNode([
          review({ author: { login: "Octocat" } }),
          review({ id: "PRR_3", author: null }),
          review({ id: "PRR_4", author: { login: "ME" } }),
        ]),
      ),
    });

    const answer = await reviews(command).readViewerReviews("PR_1", "me");

    expect(answer.ok && answer.value?.reviews.map((r) => r.nodeId)).toEqual([
      "PRR_4",
    ]);
  });

  test("says that it did not read every review when there are more", async () => {
    const command = fakeGh({
      stdout: graphql(reviewNode([review()], 150)),
    });

    const answer = await reviews(command).readViewerReviews("PR_1", "me");

    expect(answer.ok && answer.value?.complete).toBe(false);
  });

  test("says that it did not read every review when one could not be read", async () => {
    const command = fakeGh({
      stdout: graphql(reviewNode([review(), null], 2)),
    });

    const answer = await reviews(command).readViewerReviews("PR_1", "me");

    expect(answer.ok && answer.value?.complete).toBe(false);
  });

  test("answers null for a pull request that cannot be found", async () => {
    const command = fakeGh({
      stdout: JSON.stringify({
        data: { viewer: { login: "me" }, node: null },
        errors: [{ type: "NOT_FOUND" }],
      }),
      exitCode: 1,
    });

    expect(await reviews(command).readViewerReviews("PR_1", "me")).toEqual({
      ok: true,
      value: null,
    });
  });

  test("does not run gh for an id of a wrong shape", async () => {
    const command = fakeGh({ stdout: "" });

    const answer = await reviews(command).readViewerReviews("not an id!", "me");

    expect([answer, calls()]).toEqual([
      { ok: false, failure: "gh_unexpected" },
      0,
    ]);
  });

  test("fails with gh_unexpected for an answer of a shape that it cannot read", async () => {
    const command = fakeGh({ stdout: JSON.stringify({ data: {} }) });

    expect(await reviews(command).readViewerReviews("PR_1", "me")).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("fails with the kind of failure of gh", async () => {
    const command = fakeGh({ stderr: "gh: HTTP 502", exitCode: 1 });

    expect(await reviews(command).readViewerReviews("PR_1", "me")).toEqual({
      ok: false,
      failure: "gh_network",
    });
  });
});

describe("readDiff", () => {
  const file = (filename: string, patch?: string) => ({ filename, patch });

  test("reads the lines of the new side of each file", async () => {
    const command = fakeGh({
      stdout: JSON.stringify([
        file("src/a.ts", "@@ -1,2 +1,3 @@\n a\n+b\n c"),
        file("logo.png"),
      ]),
    });

    const answer = await reviews(command).readDiff("acme/blog", 7);

    expect(answer).toEqual({
      ok: true,
      value: new Map([
        ["src/a.ts", new Set([1, 2, 3])],
        ["logo.png", new Set()],
      ]),
    });
  });

  test("asks with the method GET and the page as fields", async () => {
    const command = fakeGh({ stdout: "[]" });

    await reviews(command).readDiff("acme/blog", 7);

    expect(args()).toEqual([
      "api",
      "--method",
      "GET",
      "repos/acme/blog/pulls/7/files",
      "-f",
      "per_page=100",
      "-f",
      "page=1",
    ]);
  });

  test("reads the next page while a page is full, up to the cap of pages", async () => {
    const full = JSON.stringify(
      Array.from({ length: 100 }, (_, i) => file(`f${i}.ts`)),
    );
    const command = fakeGh({ stdout: full });

    await reviews(command, { pageCap: 2 }).readDiff("acme/blog", 7);

    expect(calls()).toBe(2);
  });

  test("stops at a page that is not full", async () => {
    const full = JSON.stringify(
      Array.from({ length: 100 }, (_, i) => file(`f${i}.ts`)),
    );
    const command = fakeGh({ stdout: full }, { stdout: "[]" });

    const answer = await reviews(command).readDiff("acme/blog", 7);

    expect([calls(), answer.ok && answer.value?.size]).toEqual([2, 100]);
  });

  test("answers null for a pull request that GitHub refuses to show", async () => {
    const command = fakeGh({
      stderr: "gh: Not Found (HTTP 404)",
      exitCode: 1,
    });

    expect(await reviews(command).readDiff("acme/blog", 7)).toEqual({
      ok: true,
      value: null,
    });
  });

  test("answers null when the second page is refused", async () => {
    const full = JSON.stringify(
      Array.from({ length: 100 }, (_, i) => file(`f${i}.ts`)),
    );
    const command = fakeGh(
      { stdout: full },
      { stderr: "gh: Not Found (HTTP 404)", exitCode: 1 },
    );

    expect(await reviews(command).readDiff("acme/blog", 7)).toEqual({
      ok: true,
      value: null,
    });
  });

  test("fails with the kind of failure when the limit is hit", async () => {
    const command = fakeGh({
      stderr: "gh: API rate limit exceeded (HTTP 403)",
      exitCode: 1,
    });

    expect(await reviews(command).readDiff("acme/blog", 7)).toEqual({
      ok: false,
      failure: "gh_rate_limited",
    });
  });

  test("fails with gh_unexpected for a body that is not a list of files", async () => {
    const command = fakeGh({ stdout: '{"message":"x"}' });

    expect(await reviews(command).readDiff("acme/blog", 7)).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("fails with gh_unexpected when the output is too large", async () => {
    const log: string[] = [];
    const command = fakeGh({ stdout: "x".repeat(2000) });

    const answer = await reviews(command, {
      maxStdoutBytes: 100,
      log: (message) => log.push(message),
    }).readDiff("acme/blog", 7);

    expect([answer, log]).toEqual([
      { ok: false, failure: "gh_unexpected" },
      ["Stopped gh: the output was larger than 100 bytes"],
    ]);
  });

  test.each([
    ["a name of a wrong shape", "acme", 7],
    ["a number that is not positive", "acme/blog", 0],
    ["a number that is not an integer", "acme/blog", 1.5],
  ])("does not run gh for %s", async (_case, repository, number) => {
    const command = fakeGh();

    const answer = await reviews(command).readDiff(repository, number);

    expect([answer, calls()]).toEqual([
      { ok: false, failure: "gh_unexpected" },
      0,
    ]);
  });
});

describe("readDiffAt", () => {
  const file = (filename: string, patch?: string) => ({ filename, patch });
  const compare = (...files: readonly unknown[]) =>
    JSON.stringify({ status: "ahead", files });

  test("reads the lines of the new side of each file of the compared version", async () => {
    const command = fakeGh({
      stdout: compare(
        file("src/a.ts", "@@ -1,2 +1,3 @@\n a\n+b\n c"),
        file("logo.png"),
      ),
    });

    const answer = await reviews(command).readDiffAt("acme/blog", "main", SHA);

    expect(answer).toEqual({
      ok: true,
      value: new Map([
        ["src/a.ts", new Set([1, 2, 3])],
        ["logo.png", new Set()],
      ]),
    });
  });

  test("compares the base branch with the commit, and asks for the first page only", async () => {
    const command = fakeGh({ stdout: compare() });

    await reviews(command).readDiffAt("acme/blog", "main", SHA);

    expect(args()).toEqual([
      "api",
      "--method",
      "GET",
      `repos/acme/blog/compare/main...${SHA}`,
      "-f",
      "per_page=1",
      "-f",
      "page=1",
    ]);
  });

  test("keeps the slashes of a branch name and encodes the characters that change the meaning of a path", async () => {
    const command = fakeGh({ stdout: compare() });

    await reviews(command).readDiffAt("acme/blog", "release/a#b%c?d{e}", SHA);

    expect(args()[3]).toBe(
      `repos/acme/blog/compare/release/a%23b%25c%3Fd%7Be%7D...${SHA}`,
    );
  });

  test("reads one page even when it is full", async () => {
    const command = fakeGh({
      stdout: compare(
        ...Array.from({ length: 100 }, (_, i) => file(`f${i}.ts`)),
      ),
    });

    await reviews(command).readDiffAt("acme/blog", "main", SHA);

    expect(calls()).toBe(1);
  });

  test("answers null when GitHub cannot compare the commit", async () => {
    const command = fakeGh({
      stderr: "gh: No commit found for SHA: aaaa (HTTP 404)",
      exitCode: 1,
    });

    expect(await reviews(command).readDiffAt("acme/blog", "main", SHA)).toEqual(
      { ok: true, value: null },
    );
  });

  test("fails with the kind of failure when the limit is hit", async () => {
    const command = fakeGh({
      stderr: "gh: API rate limit exceeded (HTTP 403)",
      exitCode: 1,
    });

    expect(await reviews(command).readDiffAt("acme/blog", "main", SHA)).toEqual(
      { ok: false, failure: "gh_rate_limited" },
    );
  });

  test.each([
    ["a body without the files", '{"status":"ahead"}'],
    ["a list instead of a comparison", "[]"],
  ])("fails with gh_unexpected for %s", async (_case, stdout) => {
    const command = fakeGh({ stdout });

    expect(await reviews(command).readDiffAt("acme/blog", "main", SHA)).toEqual(
      { ok: false, failure: "gh_unexpected" },
    );
  });

  test("fails with gh_unexpected when the output is too large", async () => {
    const command = fakeGh({ stdout: "x".repeat(2000) });

    const answer = await reviews(command, { maxStdoutBytes: 100 }).readDiffAt(
      "acme/blog",
      "main",
      SHA,
    );

    expect(answer).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test.each([
    ["a name of a wrong shape", "acme", "main", SHA],
    ["an empty branch name", "acme/blog", "", SHA],
    ["a branch name with two dots", "acme/blog", "a..b", SHA],
    ["a branch name that ends with a dot", "acme/blog", "a.", SHA],
    ["a commit that is not a hash", "acme/blog", "main", "main"],
  ])("does not run gh for %s", async (_case, repository, base, sha) => {
    const command = fakeGh();

    const answer = await reviews(command).readDiffAt(repository, base, sha);

    expect([answer, calls()]).toEqual([
      { ok: false, failure: "gh_unexpected" },
      0,
    ]);
  });
});

const CREATED = JSON.stringify({
  id: 77,
  node_id: "PRR_77",
  html_url: "https://github.com/acme/blog/pull/7#pullrequestreview-77",
  state: "COMMENTED",
  commit_id: SHA,
});

function input(overrides: Record<string, unknown> = {}) {
  return {
    repository: "acme/blog",
    number: 7,
    commitId: SHA,
    body: "<!-- afk-factory -->\ntext",
    draft: false,
    comments: [
      { path: "src/a.ts", line: 3, body: "<!-- afk-factory -->\nlook" },
    ],
    ...overrides,
  };
}

async function created(
  answer: Answer,
  overrides: Record<string, unknown> = {},
): Promise<WriteResult<unknown>> {
  return reviews(fakeGh(answer)).createReview(input(overrides));
}

describe("createReview", () => {
  test("posts the whole request as JSON on the standard input", async () => {
    await created({ stdout: CREATED });

    expect([args(), stdin()]).toEqual([
      [
        "api",
        "--method",
        "POST",
        "repos/acme/blog/pulls/7/reviews",
        "--input",
        "-",
      ],
      {
        commit_id: SHA,
        body: "<!-- afk-factory -->\ntext",
        event: "COMMENT",
        comments: [
          {
            path: "src/a.ts",
            line: 3,
            side: "RIGHT",
            body: "<!-- afk-factory -->\nlook",
          },
        ],
      },
    ]);
  });

  test("sends no event for a draft, so that the review stays pending", async () => {
    await created({ stdout: CREATED }, { draft: true });

    expect(stdin()).not.toHaveProperty("event");
  });

  test("never sends a review that approves or requests changes", async () => {
    await created({ stdout: CREATED });

    expect(stdin()).toHaveProperty("event", "COMMENT");
  });

  test("sends no comments and no commit when there are none", async () => {
    await created({ stdout: CREATED }, { comments: [], commitId: null });

    expect(stdin()).toEqual({
      body: "<!-- afk-factory -->\ntext",
      event: "COMMENT",
    });
  });

  test("returns the review that GitHub wrote", async () => {
    expect(await created({ stdout: CREATED })).toEqual({
      ok: true,
      value: {
        databaseId: 77,
        nodeId: "PRR_77",
        url: "https://github.com/acme/blog/pull/7#pullrequestreview-77",
        state: "COMMENTED",
      },
    });
  });

  test("turns an answer that cannot be read into an outcome that is not known", async () => {
    expect(await created({ stdout: '{"id":"x"}' })).toEqual({
      ok: false,
      outcome: "unknown",
    });
  });

  test.each<[string, string, WriteFailure]>([
    [
      "a pending review that exists",
      '{"message":"Unprocessable Entity","errors":["User can only have one pending review per pull request"]}',
      "pending_exists",
    ],
    [
      "a path that cannot be resolved",
      '{"message":"Unprocessable Entity","errors":["Path could not be resolved"]}',
      "unresolvable",
    ],
    [
      "a line that cannot be resolved",
      '{"errors":[{"field":"line","message":"Line could not be resolved"}]}',
      "unresolvable",
    ],
    [
      "a commit that is refused",
      '{"message":"Unprocessable Entity","errors":["commit_id is not part of the pull request"]}',
      "commit_rejected",
    ],
    [
      "a line that is not part of the diff",
      '{"message":"Unprocessable Entity","errors":["Line must be part of the diff"]}',
      "unresolvable",
    ],
    [
      "a commit whose message also says that a path could not be resolved",
      '{"message":"Unprocessable Entity","errors":["commit_id is not part of the pull request","Path could not be resolved"]}',
      "commit_rejected",
    ],
    [
      "a pending review together with a path that cannot be resolved",
      '{"errors":["Path could not be resolved","User can only have one pending review per pull request"]}',
      "pending_exists",
    ],
    ["another 422", '{"message":"Validation Failed"}', "rejected"],
  ])("tells %s from the answer of GitHub", async (_case, stdout, outcome) => {
    expect(
      await created({
        stdout,
        stderr: "gh: Unprocessable Entity (HTTP 422)",
        exitCode: 1,
      }),
    ).toEqual({ ok: false, outcome });
  });

  test.each<[string, string, WriteFailure]>([
    ["a rate limit", "gh: API rate limit exceeded (HTTP 403)", "rate_limited"],
    [
      "a secondary rate limit",
      "gh: You have exceeded a secondary rate limit (HTTP 403)",
      "rate_limited",
    ],
    ["too many requests", "gh: HTTP 429", "rate_limited"],
    ["a token that is rejected", "gh: Bad credentials (HTTP 401)", "rejected"],
    ["a missing pull request", "gh: Not Found (HTTP 404)", "rejected"],
    ["a refusal", "gh: Forbidden (HTTP 403)", "rejected"],
    [
      "a connection that failed before sending",
      "error connecting to api.github.com",
      "rejected",
    ],
    ["a failure of GitHub", "gh: Bad Gateway (HTTP 502)", "unknown"],
    ["an error that is not known", "something odd", "unknown"],
  ])("turns %s into %s", async (_case, stderr, outcome) => {
    expect(await created({ stderr, exitCode: 1 })).toEqual({
      ok: false,
      outcome,
    });
  });

  test("turns a login that is needed into a refusal", async () => {
    expect(await created({ exitCode: 4 })).toEqual({
      ok: false,
      outcome: "rejected",
    });
  });

  test("turns an exit code that is not known into an outcome that is not known", async () => {
    expect(await created({ exitCode: 2 })).toEqual({
      ok: false,
      outcome: "unknown",
    });
  });

  test("turns a command that does not start into a refusal", async () => {
    expect(
      await reviews(join(folder, "missing")).createReview(input()),
    ).toEqual({ ok: false, outcome: "rejected" });
  });

  test("turns a timeout into an outcome that is not known", async () => {
    const command = fakeGh({ sleep: true });

    expect(
      await reviews(command, { timeoutMs: DEADLINE_MS }).createReview(input()),
    ).toEqual({ ok: false, outcome: "unknown" });
  });

  test("turns an output that is too large into an outcome that is not known", async () => {
    const command = fakeGh({ stdout: CREATED });

    expect(
      await reviews(command, { maxStdoutBytes: 10 }).createReview(input()),
    ).toEqual({ ok: false, outcome: "unknown" });
  });

  test.each([
    ["a name of a wrong shape", { repository: "acme" }],
    ["a number that is not positive", { number: 0 }],
    ["a commit that is not a SHA", { commitId: "main" }],
    ["an empty body", { body: "" }],
    ["a body that is too long", { body: "x".repeat(60_001) }],
    [
      "more than 20 comments",
      {
        comments: Array.from({ length: 21 }, () => ({
          path: "a",
          line: 1,
          body: "x",
        })),
      },
    ],
    [
      "a comment without a path",
      { comments: [{ path: "", line: 1, body: "x" }] },
    ],
    ["a comment on line 0", { comments: [{ path: "a", line: 0, body: "x" }] }],
    [
      "a comment without a body",
      { comments: [{ path: "a", line: 1, body: "" }] },
    ],
    [
      "a comment whose body is too long",
      { comments: [{ path: "a", line: 1, body: "x".repeat(60_001) }] },
    ],
  ])("does not run gh for %s", async (_case, overrides) => {
    const command = fakeGh({ stdout: CREATED });

    const answer = await reviews(command).createReview(input(overrides));

    expect([answer, calls()]).toEqual([{ ok: false, outcome: "rejected" }, 0]);
  });
});

describe("readReviewComments", () => {
  // 1つのレビューの行コメントを読む答え(`reviews/<ID>/comments`)。GitHub の実物と同じ古い形で、行は null、位置は差分の中の位置である。
  const own = (
    id: number,
    nodeId: string,
    path = "src/a.ts",
    body = "text",
  ) => ({
    id,
    node_id: nodeId,
    path,
    line: null,
    original_line: null,
    position: 1,
    original_position: 3,
    start_line: null,
    body,
  });
  const read = (command: string, pageCap = 3) =>
    reviews(command, { pageCap }).readReviewComments("acme/blog", 7, 77);
  const json = (value: unknown) => ({ stdout: JSON.stringify(value) });
  const full = (make: (index: number) => unknown) =>
    json(Array.from({ length: 100 }, (_, i) => make(i)));
  const NOT_FOUND = { stderr: "gh: Not Found (HTTP 404)", exitCode: 1 };

  test("reads the id, the path and the body of each comment of the review", async () => {
    const command = fakeGh(
      json([own(1, "PRRC_1", "src/a.ts", "one"), own(2, "PRRC_2", "src/b.ts")]),
    );

    expect(await read(command)).toEqual({
      ok: true,
      value: [
        { nodeId: "PRRC_1", path: "src/a.ts", body: "one" },
        { nodeId: "PRRC_2", path: "src/b.ts", body: "text" },
      ],
    });
  });

  test("asks only the comments of the review", async () => {
    const command = fakeGh(json([own(1, "PRRC_1")]));

    await read(command);

    expect([calls(), args(1)]).toEqual([
      1,
      [
        "api",
        "--method",
        "GET",
        "repos/acme/blog/pulls/7/reviews/77/comments",
        "-f",
        "per_page=100",
        "-f",
        "page=1",
      ],
    ]);
  });

  test("lets a real answer of GitHub tie two findings on the same line to their own indexes", async () => {
    const comment = (index: number) =>
      composeFindingComment({
        label: "must",
        depth: null,
        title: `Finding ${index}`,
        body: "",
        checked: [],
        postId: "01a26dce-1d1d-770e-a8f5-c0e298346f77",
        index,
      });
    // GitHub の実物の答えと同じ形。行は null で、本文は、書いたままである。
    const real = (id: number, nodeId: string, index: number) => ({
      url: `https://api.github.com/repos/acme/blog/pulls/comments/${id}`,
      pull_request_review_id: 77,
      id,
      node_id: nodeId,
      diff_hunk: "@@ -0,0 +1,9 @@\n+x",
      path: "src/slug.ts",
      commit_id: "a".repeat(40),
      original_commit_id: "a".repeat(40),
      user: { login: "me", id: 1, type: "User" },
      body: comment(index),
      position: 9,
      original_position: 9,
      line: null,
      original_line: null,
      start_line: null,
      side: "RIGHT",
      author_association: "OWNER",
    });
    const command = fakeGh(
      json([real(2, "PRRC_second", 1), real(1, "PRRC_first", 0)]),
    );
    const answer = await read(command);

    expect(
      answer.ok && answer.value !== null
        ? matchInlineComments(
            [
              { index: 0, path: "src/slug.ts", line: 9 },
              { index: 1, path: "src/slug.ts", line: 9 },
            ],
            "01a26dce-1d1d-770e-a8f5-c0e298346f77",
            answer.value,
          )
        : null,
    ).toEqual(
      new Map([
        ["PRRC_first", 0],
        ["PRRC_second", 1],
      ]),
    );
  });

  test("orders the comments by their numeric id", async () => {
    const command = fakeGh(json([own(20, "PRRC_20"), own(10, "PRRC_10")]));

    const answer = await read(command);

    expect(
      answer.ok ? answer.value?.map((comment) => comment.nodeId) : null,
    ).toEqual(["PRRC_10", "PRRC_20"]);
  });

  test("answers an empty list for a review without a line comment", async () => {
    const command = fakeGh(json([]));

    expect(await read(command)).toEqual({ ok: true, value: [] });
  });

  test("reads the next page while a page is full", async () => {
    const command = fakeGh(
      full((i) => own(i + 1, `PRRC_${i}`)),
      json([own(500, "PRRC_x")]),
    );
    const answer = await read(command);

    expect([calls(), answer.ok && answer.value?.length]).toEqual([2, 101]);
  });

  test("stops at the cap of pages", async () => {
    const command = fakeGh(
      full((i) => own(i + 1, `PRRC_${i}`)),
      full((i) => own(i + 101, `PRRC_${i + 100}`)),
      json([]),
    );

    await read(command, 2);

    expect(calls()).toBe(2);
  });

  test("answers null for a review that cannot be found", async () => {
    const command = fakeGh(NOT_FOUND);

    expect(await read(command)).toEqual({ ok: true, value: null });
  });

  test("answers null when the second page is refused", async () => {
    const command = fakeGh(
      full((i) => own(i + 1, `PRRC_${i}`)),
      NOT_FOUND,
    );

    expect(await read(command)).toEqual({ ok: true, value: null });
  });

  test("fails with the kind of failure of gh", async () => {
    const command = fakeGh({
      stderr: "gh: API rate limit exceeded (HTTP 403)",
      exitCode: 1,
    });

    expect(await read(command)).toEqual({
      ok: false,
      failure: "gh_rate_limited",
    });
  });

  test.each([
    ["a comment without a path", '[{"id":1,"node_id":"PRRC_1","body":"x"}]'],
    [
      "a comment without an id",
      '[{"node_id":"PRRC_1","path":"src/a.ts","body":"x"}]',
    ],
    [
      "a comment without a node id of the right shape",
      '[{"id":1,"node_id":"bad id","path":"src/a.ts","body":"x"}]',
    ],
    [
      "a comment without a body",
      '[{"id":1,"node_id":"PRRC_1","path":"src/a.ts"}]',
    ],
  ])("fails with gh_unexpected for %s", async (_case, stdout) => {
    const command = fakeGh({ stdout });

    expect(await read(command)).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test.each([
    ["a name of a wrong shape", "acme", 7, 77],
    ["a number that is not positive", "acme/blog", 0, 77],
    ["a review id that is not positive", "acme/blog", 7, 0],
  ])("does not run gh for %s", async (_case, repository, number, id) => {
    const command = fakeGh();

    const answer = await reviews(command).readReviewComments(
      repository,
      number,
      id,
    );

    expect([answer, calls()]).toEqual([
      { ok: false, failure: "gh_unexpected" },
      0,
    ]);
  });
});

describe("setStatus", () => {
  const status = {
    repository: "acme/blog",
    sha: SHA,
    context: "afk-factory/review",
    state: "success" as const,
    description: "指摘はありません (aaaaaaa)",
  };

  test("posts a success status on the commit", async () => {
    const command = fakeGh({ stdout: '{"id":5}' });

    const answer = await reviews(command).setStatus(status);

    expect([answer, args(), stdin()]).toEqual([
      { ok: true, value: null },
      [
        "api",
        "--method",
        "POST",
        `repos/acme/blog/statuses/${SHA}`,
        "--input",
        "-",
      ],
      {
        state: "success",
        context: "afk-factory/review",
        description: "指摘はありません (aaaaaaa)",
      },
    ]);
  });

  test("posts a pending status on the commit", async () => {
    const command = fakeGh({ stdout: '{"id":5}' });

    await reviews(command).setStatus({
      ...status,
      state: "pending",
      description: "指摘があります (aaaaaaa)",
    });

    expect(stdin()).toEqual({
      state: "pending",
      context: "afk-factory/review",
      description: "指摘があります (aaaaaaa)",
    });
  });

  test("turns an answer that cannot be read into an outcome that is not known", async () => {
    const command = fakeGh({ stdout: "{}" });

    expect(await reviews(command).setStatus(status)).toEqual({
      ok: false,
      outcome: "unknown",
    });
  });

  test("turns a refusal into a refusal", async () => {
    const command = fakeGh({
      stderr: "gh: Forbidden (HTTP 403)",
      exitCode: 1,
    });

    expect(await reviews(command).setStatus(status)).toEqual({
      ok: false,
      outcome: "rejected",
    });
  });

  test.each([
    ["a name of a wrong shape", { repository: "acme" }],
    ["a commit that is not a SHA", { sha: "main" }],
    ["an empty context", { context: "" }],
    ["a description that is too long", { description: "x".repeat(141) }],
  ])("does not run gh for %s", async (_case, overrides) => {
    const command = fakeGh({ stdout: '{"id":5}' });

    const answer = await reviews(command).setStatus({
      ...status,
      ...overrides,
    });

    expect([answer, calls()]).toEqual([{ ok: false, outcome: "rejected" }, 0]);
  });
});
