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

import { createGhComments } from "@/server/infrastructure/gh/gh-comments";

// テストの上限。負荷の下でも、すぐ終わる偽の gh が、何回も呼ばれて間に合う長さにする。
const TIMEOUT_MS = 5000;
const PAGE_CAP = 3;
const MAX_STDOUT_BYTES = 1_000_000;
const HEAD = "a".repeat(40);

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-comments-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

type Answer = {
  readonly json: unknown;
  readonly exitCode?: number;
  readonly stderr?: string;
};

// 呼ばれた順に、答えを1つずつ出す偽の gh を置き、そのパスを返す。実物の gh とネットワークには出ない。
// 受けた引数は、呼び出しごとに `args-<番号>` へ、ヌル文字で区切って書く。
function fakeGh(answers: readonly Answer[]): string {
  answers.forEach((answer, index) => {
    writeFileSync(
      join(folder, `out-${index + 1}`),
      JSON.stringify(answer.json),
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

function comments(
  command: string,
  overrides: {
    pageCap?: number;
    maxStdoutBytes?: number;
    log?: (message: string) => void;
  } = {},
) {
  return createGhComments({
    command,
    timeoutMs: TIMEOUT_MS,
    pageCap: overrides.pageCap ?? PAGE_CAP,
    maxStdoutBytes: overrides.maxStdoutBytes ?? MAX_STDOUT_BYTES,
    log: overrides.log ?? (() => undefined),
  });
}

// 本文を読んだ結果から、読めたコメントと断られたコメントの ID を取り出す。
function idsOf(
  answer: Awaited<
    ReturnType<ReturnType<typeof createGhComments>["readContents"]>
  >,
) {
  return answer.ok
    ? {
        read: answer.value.contents.map((content) => content.id),
        refused: answer.value.refused,
      }
    : undefined;
}

const USER = { __typename: "User", id: "U_me" };

function commentNode(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    databaseId: 1,
    createdAt: "2026-12-09T01:00:00Z",
    updatedAt: "2026-12-09T01:05:00Z",
    lastEditedAt: null,
    isMinimized: false,
    createdViaEmail: false,
    author: USER,
    editor: null,
    ...overrides,
  };
}

function connection(nodes: unknown[], next?: string) {
  return {
    pageInfo:
      next === undefined
        ? { hasNextPage: false, endCursor: null }
        : { hasNextPage: true, endCursor: next },
    nodes,
  };
}

type Lists = {
  comments?: ReturnType<typeof connection>;
  reviews?: ReturnType<typeof connection>;
  reviewThreads?: ReturnType<typeof connection>;
};

// 頼んだ一覧は、答えに必ずある。省いた一覧は、空の一覧にする。
function metaAnswer(lists: Lists, pullRequest: Record<string, unknown> = {}) {
  const empty = connection([]);
  return {
    data: {
      viewer: { id: "U_me" },
      repository: {
        pullRequest: {
          id: "PR_1",
          headRefOid: HEAD,
          state: "OPEN",
          author: USER,
          comments: empty,
          reviews: empty,
          reviewThreads: empty,
          ...lists,
          ...pullRequest,
        },
      },
    },
  };
}

function thread(
  id: string,
  nodes: unknown[],
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    isResolved: false,
    comments: connection(nodes),
    ...overrides,
  };
}

async function readMeta(command: string, number = 7) {
  return comments(command).readPullRequest("acme/web", number);
}

describe("readPullRequest", () => {
  test("reads the pull request and the viewer", async () => {
    const gh = fakeGh([{ json: metaAnswer({ comments: connection([]) }) }]);

    const answer = await readMeta(gh);

    expect(answer).toEqual({
      ok: true,
      value: {
        viewerId: "U_me",
        pullRequest: {
          id: "PR_1",
          author: { kind: "user", id: "U_me" },
          headSha: HEAD,
          state: "OPEN",
        },
        comments: [],
        truncated: false,
      },
    });
  });

  test("reads the conversation comments", async () => {
    const gh = fakeGh([
      {
        json: metaAnswer({
          comments: connection([commentNode("IC_1", { databaseId: 11 })]),
          reviews: connection([]),
          reviewThreads: connection([]),
        }),
      },
    ]);

    const answer = await readMeta(gh);

    expect(answer.ok && answer.value?.comments).toEqual([
      expect.objectContaining({
        kind: "issue_comment",
        id: "IC_1",
        databaseId: 11,
        createdAt: new Date("2026-12-09T01:00:00Z"),
        updatedAt: new Date("2026-12-09T01:05:00Z"),
        author: { kind: "user", id: "U_me" },
        editor: null,
        state: null,
        isMinimized: false,
        createdViaEmail: false,
        thread: null,
      }),
    ]);
  });

  test("reads the reviews with their state", async () => {
    const gh = fakeGh([
      {
        json: metaAnswer({
          reviews: connection([commentNode("PRR_1", { state: "PENDING" })]),
        }),
      },
    ]);

    const answer = await readMeta(gh);

    expect(answer).toMatchObject({
      value: {
        comments: [
          { kind: "review", id: "PRR_1", state: "PENDING", thread: null },
        ],
      },
    });
  });

  test("reads the comments of the review threads with their thread", async () => {
    const gh = fakeGh([
      {
        json: metaAnswer({
          reviewThreads: connection([
            thread("PRRT_1", [commentNode("PRRC_1", { state: "SUBMITTED" })], {
              isResolved: true,
            }),
          ]),
        }),
      },
    ]);

    const answer = await readMeta(gh);

    expect(answer).toMatchObject({
      value: {
        comments: [
          {
            kind: "review_comment",
            id: "PRRC_1",
            state: "SUBMITTED",
            thread: {
              id: "PRRT_1",
              resolved: true,
              authors: [{ kind: "user", id: "U_me" }],
            },
          },
        ],
      },
    });
  });

  test("reads the first comment of a thread as the root of the thread on each comment", async () => {
    const gh = fakeGh([
      {
        json: metaAnswer({
          reviewThreads: connection([
            thread("PRRT_1", [
              commentNode("PRRC_1", { state: "SUBMITTED" }),
              commentNode("PRRC_2", { state: "SUBMITTED" }),
            ]),
          ]),
        }),
      },
    ]);

    const answer = await readMeta(gh);

    expect(
      answer.ok && answer.value?.comments.map((c) => c.thread?.rootId),
    ).toEqual(["PRRC_1", "PRRC_1"]);
  });

  test("reads no root for a thread whose first comment could not be read", async () => {
    const gh = fakeGh([
      {
        json: metaAnswer({
          reviewThreads: connection([
            thread("PRRT_1", [
              null,
              commentNode("PRRC_2", { state: "SUBMITTED" }),
            ]),
          ]),
        }),
      },
    ]);

    const answer = await readMeta(gh);

    expect(
      answer.ok && answer.value?.comments.map((c) => c.thread?.rootId),
    ).toEqual([null]);
  });

  test("reads the authors of every comment of a thread on each of its comments", async () => {
    const gh = fakeGh([
      {
        json: metaAnswer({
          reviewThreads: connection([
            thread("PRRT_1", [
              commentNode("PRRC_1", { state: "SUBMITTED" }),
              commentNode("PRRC_2", {
                state: "SUBMITTED",
                author: { __typename: "User", id: "U_other" },
              }),
              null,
            ]),
          ]),
        }),
      },
    ]);

    const answer = await readMeta(gh);

    expect(answer).toMatchObject({
      value: {
        comments: [
          {
            id: "PRRC_1",
            thread: {
              authors: [
                { kind: "user", id: "U_me" },
                { kind: "user", id: "U_other" },
                { kind: "other" },
              ],
            },
          },
          { id: "PRRC_2" },
        ],
      },
    });
  });

  test.each([
    ["a bot", { __typename: "Bot" }],
    ["an organization", { __typename: "Organization" }],
    ["a deleted user", null],
    ["a user without an ID", { __typename: "User" }],
  ])("reads %s as an author who is not a user", async (_case, author) => {
    const gh = fakeGh([
      {
        json: metaAnswer({
          comments: connection([commentNode("IC_1", { author })]),
        }),
      },
    ]);

    const answer = await readMeta(gh);

    expect(answer).toMatchObject({
      value: { comments: [{ author: { kind: "other" } }] },
    });
  });

  test("asks for the time of the last edit of every kind of comment", async () => {
    const gh = fakeGh([{ json: metaAnswer({}) }]);

    await readMeta(gh);

    const query = argsOf(1).find((arg) => arg.startsWith("query=")) ?? "";
    expect(query.split("lastEditedAt").length - 1).toBe(3);
  });

  test("reads the time of the last edit", async () => {
    const gh = fakeGh([
      {
        json: metaAnswer({
          comments: connection([
            commentNode("IC_1", { lastEditedAt: "2026-12-09T01:03:00Z" }),
            commentNode("IC_2"),
          ]),
        }),
      },
    ]);

    const answer = await readMeta(gh);

    const comments = answer.ok ? answer.value?.comments : undefined;
    expect(comments?.map((comment) => comment.lastEditedAt)).toEqual([
      new Date("2026-12-09T01:03:00Z"),
      null,
    ]);
  });

  test("reads the editor of a comment that someone edited", async () => {
    const gh = fakeGh([
      {
        json: metaAnswer({
          comments: connection([
            commentNode("IC_1", {
              editor: { __typename: "User", id: "U_other" },
            }),
          ]),
        }),
      },
    ]);

    const answer = await readMeta(gh);

    expect(answer).toMatchObject({
      value: { comments: [{ editor: { kind: "user", id: "U_other" } }] },
    });
  });

  test("reads the author of the pull request who is not a user", async () => {
    const gh = fakeGh([
      { json: metaAnswer({}, { author: { __typename: "Bot" } }) },
    ]);

    const answer = await readMeta(gh);

    expect(answer).toMatchObject({
      value: { pullRequest: { author: { kind: "other" } } },
    });
  });

  test("skips the nodes that GitHub could not read", async () => {
    const gh = fakeGh([
      {
        json: metaAnswer({
          comments: connection([null, commentNode("IC_1")]),
          reviews: connection([null]),
          reviewThreads: connection([null, thread("PRRT_1", [null])]),
        }),
      },
    ]);

    const answer = await readMeta(gh);

    expect(answer).toMatchObject({ value: { comments: [{ id: "IC_1" }] } });
  });

  test("asks for no body, path or diff in the first query", async () => {
    const gh = fakeGh([{ json: metaAnswer({}) }]);

    await readMeta(gh);

    const query = argsOf(1).find((arg) => arg.startsWith("query=")) ?? "";
    expect(query).not.toMatch(/\bbody\b|\bdiffHunk\b|\bpath\b|\bbodyText\b/);
  });

  test("passes the number as an integer and the names as raw strings", async () => {
    const gh = fakeGh([{ json: metaAnswer({}) }]);

    await readMeta(gh, 42);

    expect(
      argsOf(1).filter((arg) => /^(owner|name|number)=/.test(arg)),
    ).toEqual(["owner=acme", "name=web", "number=42"]);
  });

  test("passes the number with -F and the names with -f", async () => {
    const gh = fakeGh([{ json: metaAnswer({}) }]);

    await readMeta(gh, 42);

    const args = argsOf(1);
    expect(
      ["owner=acme", "name=web", "number=42"].map(
        (value) => args[args.indexOf(value) - 1],
      ),
    ).toEqual(["-f", "-f", "-F"]);
  });

  test("reads every list in the first round", async () => {
    const gh = fakeGh([{ json: metaAnswer({}) }]);

    await readMeta(gh);

    expect(argsOf(1).filter((arg) => arg.startsWith("with"))).toEqual([
      "withComments=true",
      "withReviews=true",
      "withThreads=true",
    ]);
  });

  test("reads only the lists that have a next page in the next round", async () => {
    const gh = fakeGh([
      {
        json: metaAnswer({
          comments: connection([commentNode("IC_1")], "c1"),
          reviews: connection([]),
          reviewThreads: connection([]),
        }),
      },
      { json: metaAnswer({ comments: connection([commentNode("IC_2")]) }) },
    ]);

    await readMeta(gh);

    expect(
      argsOf(2).filter((arg) => /^(with|commentsAfter)/.test(arg)),
    ).toEqual([
      "withComments=true",
      "withReviews=false",
      "withThreads=false",
      "commentsAfter=c1",
    ]);
  });

  test("passes the cursor with -f", async () => {
    const gh = fakeGh([
      { json: metaAnswer({ reviewThreads: connection([], "t1") }) },
      { json: metaAnswer({ reviewThreads: connection([]) }) },
    ]);

    await readMeta(gh);

    const args = argsOf(2);
    expect(args[args.indexOf("threadsAfter=t1") - 1]).toBe("-f");
  });

  test("joins the pages of every list", async () => {
    const gh = fakeGh([
      {
        json: metaAnswer({
          comments: connection([commentNode("IC_1")], "c1"),
          reviews: connection([commentNode("PRR_1", { state: "COMMENTED" })]),
          reviewThreads: connection([], "t1"),
        }),
      },
      {
        json: metaAnswer({
          comments: connection([commentNode("IC_2")]),
          reviewThreads: connection([
            thread("PRRT_1", [commentNode("PRRC_1", { state: "SUBMITTED" })]),
          ]),
        }),
      },
    ]);

    const answer = await readMeta(gh);

    expect(
      answer.ok && answer.value?.comments.map((comment) => comment.id),
    ).toEqual(["IC_1", "PRR_1", "IC_2", "PRRC_1"]);
  });

  test("tells that it read every page when the last page ends the lists", async () => {
    const gh = fakeGh([
      { json: metaAnswer({ comments: connection([], "c1") }) },
      { json: metaAnswer({ comments: connection([]) }) },
    ]);

    const answer = await readMeta(gh);

    expect(answer).toMatchObject({ value: { truncated: false } });
  });

  test("stops at the page cap and tells that it did not read everything", async () => {
    const gh = fakeGh(
      Array.from({ length: PAGE_CAP + 1 }, (_, index) => ({
        json: metaAnswer({ comments: connection([], `c${index + 1}`) }),
      })),
    );

    const answer = await readMeta(gh);

    expect(answer).toMatchObject({ value: { truncated: true } });
  });

  test.each(["comments", "reviews", "reviewThreads"])(
    "fails when the answer lacks the list of %s that it asked for",
    async (list) => {
      const gh = fakeGh([{ json: metaAnswer({}, { [list]: undefined }) }]);

      const answer = await readMeta(gh);

      expect(answer).toEqual({ ok: false, failure: "gh_unexpected" });
    },
  );

  test("reads a later page that holds only the list that it asked for", async () => {
    const gh = fakeGh([
      {
        json: metaAnswer({ comments: connection([commentNode("IC_1")], "c1") }),
      },
      {
        json: metaAnswer(
          { comments: connection([commentNode("IC_2")]) },
          { reviews: undefined, reviewThreads: undefined },
        ),
      },
    ]);

    const answer = await readMeta(gh);

    expect(answer).toMatchObject({
      value: { comments: [{ id: "IC_1" }, { id: "IC_2" }] },
    });
  });

  test("fails when a later page lacks the list that it asked for", async () => {
    const gh = fakeGh([
      { json: metaAnswer({ comments: connection([], "c1") }) },
      { json: metaAnswer({}, { comments: undefined }) },
    ]);

    const answer = await readMeta(gh);

    expect(answer).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test("does not ask for more pages than the cap", async () => {
    const gh = fakeGh(
      Array.from({ length: PAGE_CAP + 1 }, (_, index) => ({
        json: metaAnswer({ comments: connection([], `c${index + 1}`) }),
      })),
    );

    await readMeta(gh);

    expect(calls()).toBe(PAGE_CAP);
  });

  test("tells that it did not read a thread with more comments than one page", async () => {
    const gh = fakeGh([
      {
        json: metaAnswer({
          reviewThreads: connection([
            {
              ...thread("PRRT_1", [
                commentNode("PRRC_1", { state: "SUBMITTED" }),
              ]),
              comments: connection(
                [commentNode("PRRC_1", { state: "SUBMITTED" })],
                "n1",
              ),
            },
          ]),
        }),
      },
    ]);

    const answer = await readMeta(gh);

    expect(answer).toMatchObject({ value: { truncated: true } });
  });

  test.each([
    [
      "the repository is not found",
      { data: { viewer: { id: "U_me" }, repository: null } },
    ],
    [
      "the pull request is not found",
      { data: { viewer: { id: "U_me" }, repository: { pullRequest: null } } },
    ],
  ])("returns null when %s", async (_case, json) => {
    const gh = fakeGh([{ json }]);

    expect(await readMeta(gh)).toEqual({ ok: true, value: null });
  });

  test("returns null when an organization blocks the token", async () => {
    const gh = fakeGh([
      {
        json: {
          data: { viewer: { id: "U_me" }, repository: { pullRequest: null } },
          errors: [{ type: "FORBIDDEN", message: "SAML enforcement" }],
        },
        exitCode: 1,
      },
    ]);

    expect(await readMeta(gh)).toEqual({ ok: true, value: null });
  });

  test("fails with the rate limit", async () => {
    const gh = fakeGh([
      {
        json: { errors: [{ type: "RATE_LIMITED", message: "slow down" }] },
        exitCode: 1,
      },
    ]);

    expect(await readMeta(gh)).toEqual({
      ok: false,
      failure: "gh_rate_limited",
    });
  });

  test("fails when the answer has an unexpected shape", async () => {
    const gh = fakeGh([{ json: { data: { viewer: { id: "U_me" } } } }]);

    expect(await readMeta(gh)).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test("fails when a comment has an ID that is not a GitHub node ID", async () => {
    const gh = fakeGh([
      {
        json: metaAnswer({
          comments: connection([commentNode("IC_1 -f query=x")]),
        }),
      },
    ]);

    expect(await readMeta(gh)).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test("fails when the head of the pull request moved between the pages", async () => {
    const gh = fakeGh([
      { json: metaAnswer({ comments: connection([], "c1") }) },
      {
        json: metaAnswer(
          { comments: connection([]) },
          { headRefOid: "b".repeat(40) },
        ),
      },
    ]);

    expect(await readMeta(gh)).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test("fails when the pull request changed between the pages", async () => {
    const gh = fakeGh([
      { json: metaAnswer({ comments: connection([], "c1") }) },
      { json: metaAnswer({ comments: connection([]) }, { id: "PR_2" }) },
    ]);

    expect(await readMeta(gh)).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test("fails when the viewer changed between the pages", async () => {
    const other = metaAnswer({ comments: connection([]) });
    other.data.viewer.id = "U_other";
    const gh = fakeGh([
      { json: metaAnswer({ comments: connection([], "c1") }) },
      { json: other },
    ]);

    expect(await readMeta(gh)).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test("gives up when the output is larger than the cap", async () => {
    const gh = fakeGh([
      {
        json: metaAnswer({
          comments: connection([commentNode("IC_1", { databaseId: 1 })]),
        }),
      },
    ]);

    const answer = await comments(gh, { maxStdoutBytes: 100 }).readPullRequest(
      "acme/web",
      7,
    );

    expect(answer).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test("does not call the output that is too large a timeout", async () => {
    const gh = fakeGh([
      {
        json: metaAnswer({
          comments: connection([commentNode("IC_1", { databaseId: 1 })]),
        }),
      },
    ]);

    const answer = await comments(gh, { maxStdoutBytes: 100 }).readPullRequest(
      "acme/web",
      7,
    );

    expect(answer).not.toEqual({ ok: false, failure: "gh_timeout" });
  });

  test("logs that the output was too large, in words that are not about a timeout", async () => {
    const gh = fakeGh([
      {
        json: metaAnswer({
          comments: connection([commentNode("IC_1", { databaseId: 1 })]),
        }),
      },
    ]);
    const logs: string[] = [];

    await comments(gh, {
      maxStdoutBytes: 100,
      log: (message) => logs.push(message),
    }).readPullRequest("acme/web", 7);

    expect(logs).toEqual([
      "Stopped gh: the output of a GraphQL query was larger than 100 bytes",
    ]);
  });

  test("logs nothing for an output within the cap", async () => {
    const gh = fakeGh([{ json: metaAnswer({}) }]);
    const logs: string[] = [];

    await comments(gh, {
      log: (message) => logs.push(message),
    }).readPullRequest("acme/web", 7);

    expect(logs).toEqual([]);
  });

  test.each([
    ["a number that is not an integer", "acme/web", 1.5],
    ["zero", "acme/web", 0],
    ["a negative number", "acme/web", -1],
    ["NaN", "acme/web", Number.NaN],
    ["a number that is not a safe integer", "acme/web", 2 ** 60],
    ["a name that is not an owner and a name", "acme", 7],
    ["a name with a flag in it", "acme/web -f x=y", 7],
  ])("does not call gh for %s", async (_case, fullName, number) => {
    const gh = fakeGh([{ json: metaAnswer({}) }]);

    const answer = await comments(gh).readPullRequest(fullName, number);

    expect([answer, calls()]).toEqual([
      { ok: false, failure: "gh_unexpected" },
      0,
    ]);
  });

  test("fails when gh is missing", async () => {
    const answer = await comments(join(folder, "missing")).readPullRequest(
      "acme/web",
      7,
    );

    expect(answer).toEqual({ ok: false, failure: "gh_missing" });
  });
});

describe("readPullRequestHead", () => {
  const LIGHT = { data: { repository: { pullRequest: null } } };

  function head(overrides: Record<string, unknown> = {}) {
    return {
      data: {
        repository: {
          pullRequest: {
            id: "PR_1",
            headRefOid: HEAD,
            state: "OPEN",
            ...overrides,
          },
        },
      },
    };
  }

  test("reads the id, the state and the head, and nothing else", async () => {
    const gh = fakeGh([{ json: head() }]);

    expect(await comments(gh).readPullRequestHead("acme/web", 7)).toEqual({
      ok: true,
      value: { id: "PR_1", state: "OPEN", headSha: HEAD },
    });
  });

  test("asks for no comment of the pull request, with the repository as variables", async () => {
    const gh = fakeGh([{ json: head() }]);

    await comments(gh).readPullRequestHead("acme/web", 7);

    expect(
      argsOf(1).filter((arg) =>
        /comments|reviews|owner=|name=|number=/.test(arg),
      ),
    ).toEqual(["owner=acme", "name=web", "number=7"]);
  });

  test("calls gh once", async () => {
    const gh = fakeGh([{ json: head() }]);

    await comments(gh).readPullRequestHead("acme/web", 7);

    expect(calls()).toBe(1);
  });

  test("answers null for a pull request that cannot be read", async () => {
    const gh = fakeGh([{ json: LIGHT }]);

    expect(await comments(gh).readPullRequestHead("acme/web", 7)).toEqual({
      ok: true,
      value: null,
    });
  });

  test("answers null for a repository that cannot be read", async () => {
    const gh = fakeGh([{ json: { data: { repository: null } } }]);

    expect(await comments(gh).readPullRequestHead("acme/web", 7)).toEqual({
      ok: true,
      value: null,
    });
  });

  test.each([
    ["an abbreviated head", { headRefOid: "abc" }],
    ["no state", { state: undefined }],
    ["an empty id", { id: "" }],
  ])("fails for %s", async (_case, overrides) => {
    const gh = fakeGh([{ json: head(overrides) }]);

    expect(await comments(gh).readPullRequestHead("acme/web", 7)).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test.each([
    ["a repository name that is malformed", "acme", 7],
    ["a number that is zero", "acme/web", 0],
    ["a number that is not an integer", "acme/web", 1.5],
  ])("fails without calling gh for %s", async (_case, fullName, number) => {
    const gh = fakeGh([{ json: head() }]);

    const answer = await comments(gh).readPullRequestHead(fullName, number);

    expect([answer, calls()]).toEqual([
      { ok: false, failure: "gh_unexpected" },
      0,
    ]);
  });

  test("fails with the rate limit", async () => {
    const gh = fakeGh([
      {
        json: { errors: [{ type: "RATE_LIMITED", message: "slow down" }] },
        exitCode: 1,
      },
    ]);

    expect(await comments(gh).readPullRequestHead("acme/web", 7)).toEqual({
      ok: false,
      failure: "gh_rate_limited",
    });
  });
});

function reviewCommentContent(
  id: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    __typename: "PullRequestReviewComment",
    id,
    updatedAt: "2026-12-09T01:05:00Z",
    isMinimized: false,
    editor: null,
    body: "Rename it.",
    path: "src/a.ts",
    line: 12,
    originalLine: 10,
    startLine: 9,
    diffHunk: "@@ -1 +1 @@\n-a\n+b",
    outdated: false,
    originalCommit: { oid: "abc123" },
    ...overrides,
  };
}

function contentAnswer(nodes: unknown[]) {
  return { data: { nodes } };
}

function issueCommentContent(id: string) {
  return {
    __typename: "IssueComment",
    id,
    updatedAt: "2026-12-09T01:05:00Z",
    isMinimized: false,
    editor: null,
    body: "Still here.",
  };
}

describe("readContents", () => {
  test("reads the body of a conversation comment", async () => {
    const gh = fakeGh([
      {
        json: contentAnswer([
          {
            __typename: "IssueComment",
            id: "IC_1",
            updatedAt: "2026-12-09T01:05:00Z",
            isMinimized: false,
            editor: null,
            body: "Looks wrong.",
          },
        ]),
      },
    ]);

    const answer = await comments(gh).readContents([
      { kind: "issue_comment", id: "IC_1" },
    ]);

    expect(answer).toEqual({
      ok: true,
      value: {
        refused: new Set(),
        contents: [
          {
            kind: "issue_comment",
            id: "IC_1",
            updatedAt: new Date("2026-12-09T01:05:00Z"),
            editor: null,
            isMinimized: false,
            body: "Looks wrong.",
            path: null,
            line: null,
            originalLine: null,
            startLine: null,
            diffHunk: null,
            commitOid: null,
            outdated: false,
          },
        ],
      },
    });
  });

  test("reads the body of a review", async () => {
    const gh = fakeGh([
      {
        json: contentAnswer([
          {
            __typename: "PullRequestReview",
            id: "PRR_1",
            updatedAt: "2026-12-09T01:05:00Z",
            isMinimized: false,
            editor: null,
            body: "Overall.",
          },
        ]),
      },
    ]);

    const answer = await comments(gh).readContents([
      { kind: "review", id: "PRR_1" },
    ]);

    expect(answer).toMatchObject({
      value: {
        contents: [{ kind: "review", id: "PRR_1", body: "Overall." }],
      },
    });
  });

  test("reads the position of a review comment", async () => {
    const gh = fakeGh([
      { json: contentAnswer([reviewCommentContent("PRRC_1")]) },
    ]);

    const answer = await comments(gh).readContents([
      { kind: "review_comment", id: "PRRC_1" },
    ]);

    expect(answer).toMatchObject({
      value: {
        contents: [
          {
            kind: "review_comment",
            body: "Rename it.",
            path: "src/a.ts",
            line: 12,
            originalLine: 10,
            startLine: 9,
            diffHunk: "@@ -1 +1 @@\n-a\n+b",
            commitOid: "abc123",
            outdated: false,
          },
        ],
      },
    });
  });

  test("reads a review comment whose line is gone and whose commit is unknown", async () => {
    const gh = fakeGh([
      {
        json: contentAnswer([
          reviewCommentContent("PRRC_1", {
            line: null,
            startLine: null,
            outdated: true,
            originalCommit: null,
          }),
        ]),
      },
    ]);

    const answer = await comments(gh).readContents([
      { kind: "review_comment", id: "PRRC_1" },
    ]);

    expect(answer).toMatchObject({
      value: {
        contents: [
          { line: null, startLine: null, outdated: true, commitOid: null },
        ],
      },
    });
  });

  test("passes the IDs as a list variable with -f", async () => {
    const gh = fakeGh([{ json: contentAnswer([]) }]);

    await comments(gh).readContents([
      { kind: "issue_comment", id: "IC_1" },
      { kind: "review", id: "PRR_1" },
    ]);

    const args = argsOf(1);
    expect(args.filter((arg) => arg.startsWith("ids[]="))).toEqual([
      "ids[]=IC_1",
      "ids[]=PRR_1",
    ]);
  });

  test("never passes a variable with -F", async () => {
    const gh = fakeGh([{ json: contentAnswer([]) }]);

    await comments(gh).readContents([{ kind: "issue_comment", id: "IC_1" }]);

    expect(argsOf(1)).not.toContain("-F");
  });

  test("does not ask who wrote the comment again", async () => {
    const gh = fakeGh([{ json: contentAnswer([]) }]);

    await comments(gh).readContents([{ kind: "issue_comment", id: "IC_1" }]);

    const query = argsOf(1).find((arg) => arg.startsWith("query=")) ?? "";
    expect(query).not.toMatch(/\bauthor\b/);
  });

  test.each(["editor", "isMinimized"])(
    "asks again for %s of every kind of comment",
    async (field) => {
      const gh = fakeGh([{ json: contentAnswer([]) }]);

      await comments(gh).readContents([{ kind: "issue_comment", id: "IC_1" }]);

      const query = argsOf(1).find((arg) => arg.startsWith("query=")) ?? "";
      expect(query.split(field).length - 1).toBe(3);
    },
  );

  test("reads who edited the body and whether it is minimized", async () => {
    const gh = fakeGh([
      {
        json: contentAnswer([
          {
            __typename: "IssueComment",
            id: "IC_1",
            updatedAt: "2026-12-09T01:05:00Z",
            isMinimized: true,
            editor: { __typename: "User", id: "U_other" },
            body: "Looks wrong.",
          },
        ]),
      },
    ]);

    const answer = await comments(gh).readContents([
      { kind: "issue_comment", id: "IC_1" },
    ]);

    expect(answer).toMatchObject({
      value: {
        contents: [
          {
            isMinimized: true,
            editor: { kind: "user", id: "U_other" },
          },
        ],
      },
    });
  });

  test("skips a comment that was deleted", async () => {
    const gh = fakeGh([
      {
        json: {
          data: {
            nodes: [
              null,
              {
                __typename: "IssueComment",
                id: "IC_2",
                updatedAt: "2026-12-09T01:05:00Z",
                isMinimized: false,
                editor: null,
                body: "Still here.",
              },
            ],
          },
          errors: [
            { type: "NOT_FOUND", message: "Could not resolve to a node" },
          ],
        },
        exitCode: 1,
      },
    ]);

    const answer = await comments(gh).readContents([
      { kind: "issue_comment", id: "IC_1" },
      { kind: "issue_comment", id: "IC_2" },
    ]);

    expect(idsOf(answer)).toEqual({
      read: ["IC_2"],
      refused: new Set(),
    });
  });

  test("skips a node of a kind that was not asked for", async () => {
    const gh = fakeGh([
      { json: contentAnswer([reviewCommentContent("IC_1")]) },
    ]);

    const answer = await comments(gh).readContents([
      { kind: "issue_comment", id: "IC_1" },
    ]);

    expect(answer).toEqual({
      ok: true,
      value: { contents: [], refused: new Set() },
    });
  });

  test("skips a node that was not asked for", async () => {
    const gh = fakeGh([
      { json: contentAnswer([reviewCommentContent("PRRC_9")]) },
    ]);

    const answer = await comments(gh).readContents([
      { kind: "review_comment", id: "PRRC_1" },
    ]);

    expect(answer).toEqual({
      ok: true,
      value: { contents: [], refused: new Set() },
    });
  });

  test("skips a node of a type that it does not know", async () => {
    const gh = fakeGh([
      { json: contentAnswer([{ __typename: "Issue", id: "I_1", title: "x" }]) },
    ]);

    const answer = await comments(gh).readContents([
      { kind: "issue_comment", id: "I_1" },
    ]);

    expect(answer).toEqual({
      ok: true,
      value: { contents: [], refused: new Set() },
    });
  });

  test("reads the IDs in chunks of a hundred", async () => {
    const gh = fakeGh([
      { json: contentAnswer([]) },
      { json: contentAnswer([]) },
    ]);

    await comments(gh).readContents(
      Array.from({ length: 101 }, (_, index) => ({
        kind: "issue_comment" as const,
        id: `IC_${index}`,
      })),
    );

    expect(calls()).toBe(2);
  });

  test("keeps the tail of a long diff and cuts a long body", async () => {
    const gh = fakeGh([
      {
        json: contentAnswer([
          reviewCommentContent("PRRC_1", {
            body: "b".repeat(100_050),
            diffHunk: `${"h".repeat(100_050)}TAIL`,
          }),
        ]),
      },
    ]);

    const answer = await comments(gh).readContents([
      { kind: "review_comment", id: "PRRC_1" },
    ]);

    expect(
      answer.ok && [
        answer.value.contents[0]?.body.length,
        answer.value.contents[0]?.diffHunk?.length,
        answer.value.contents[0]?.diffHunk?.endsWith("TAIL"),
      ],
    ).toEqual([100_000, 100_000, true]);
  });

  test("does not call gh for no comments", async () => {
    const gh = fakeGh([{ json: contentAnswer([]) }]);

    const answer = await comments(gh).readContents([]);

    expect([answer, calls()]).toEqual([
      {
        ok: true,
        value: { contents: [], refused: new Set() },
      },
      0,
    ]);
  });

  test("does not call gh for an ID that is not a GitHub node ID", async () => {
    const gh = fakeGh([{ json: contentAnswer([]) }]);

    const answer = await comments(gh).readContents([
      { kind: "issue_comment", id: "IC_1 -f x=y" },
    ]);

    expect([answer, calls()]).toEqual([
      { ok: false, failure: "gh_unexpected" },
      0,
    ]);
  });

  // 誤りに場所がないので、どれが断られたか分からない。すべてを断られたものとして返す。
  test("tells every comment as refused when a refusal does not say where it is", async () => {
    const gh = fakeGh([
      {
        json: {
          data: { nodes: [null, issueCommentContent("IC_2")] },
          errors: [{ type: "FORBIDDEN", message: "SAML enforcement" }],
        },
        exitCode: 1,
        stderr: "gh: Resource protected by organization SAML enforcement.",
      },
    ]);

    const answer = await comments(gh).readContents([
      { kind: "issue_comment", id: "IC_1" },
      { kind: "issue_comment", id: "IC_2" },
    ]);

    expect(answer).toEqual({
      ok: true,
      value: { contents: [], refused: new Set(["IC_1", "IC_2"]) },
    });
  });

  test("reads the others and tells a refused comment from a deleted one", async () => {
    const gh = fakeGh([
      {
        json: {
          data: { nodes: [null, issueCommentContent("IC_2"), null] },
          errors: [
            { type: "FORBIDDEN", path: ["nodes", 0] },
            { type: "NOT_FOUND", path: ["nodes", 2] },
          ],
        },
        exitCode: 1,
      },
    ]);

    const answer = await comments(gh).readContents([
      { kind: "issue_comment", id: "IC_1" },
      { kind: "issue_comment", id: "IC_2" },
      { kind: "issue_comment", id: "IC_3" },
    ]);

    expect(idsOf(answer)).toEqual({
      read: ["IC_2"],
      refused: new Set(["IC_1"]),
    });
  });

  // 編集した人を断られると null で返る。そのまま読むと、編集がないことと読み違える。
  test("leaves out a comment when GitHub refuses one of its fields", async () => {
    const gh = fakeGh([
      {
        json: {
          data: {
            nodes: [issueCommentContent("IC_1"), issueCommentContent("IC_2")],
          },
          errors: [{ type: "FORBIDDEN", path: ["nodes", 0, "editor"] }],
        },
        exitCode: 1,
      },
    ]);

    const answer = await comments(gh).readContents([
      { kind: "issue_comment", id: "IC_1" },
      { kind: "issue_comment", id: "IC_2" },
    ]);

    expect(idsOf(answer)).toEqual({
      read: ["IC_2"],
      refused: new Set(["IC_1"]),
    });
  });

  test("finds a refused comment in the second chunk", async () => {
    const gh = fakeGh([
      { json: contentAnswer([issueCommentContent("IC_0")]) },
      {
        json: {
          data: { nodes: [null] },
          errors: [{ type: "FORBIDDEN", path: ["nodes", 0] }],
        },
        exitCode: 1,
      },
    ]);

    const answer = await comments(gh).readContents(
      Array.from({ length: 101 }, (_, index) => ({
        kind: "issue_comment" as const,
        id: `IC_${index}`,
      })),
    );

    expect(idsOf(answer)).toEqual({
      read: ["IC_0"],
      refused: new Set(["IC_100"]),
    });
  });

  test("fails with the rate limit", async () => {
    const gh = fakeGh([
      {
        json: { errors: [{ type: "RATE_LIMITED", message: "slow down" }] },
        exitCode: 1,
      },
    ]);

    const answer = await comments(gh).readContents([
      { kind: "issue_comment", id: "IC_1" },
    ]);

    expect(answer).toEqual({ ok: false, failure: "gh_rate_limited" });
  });

  test("fails when the answer has an unexpected shape", async () => {
    const gh = fakeGh([{ json: { data: {} } }]);

    const answer = await comments(gh).readContents([
      { kind: "issue_comment", id: "IC_1" },
    ]);

    expect(answer).toEqual({ ok: false, failure: "gh_unexpected" });
  });
});
