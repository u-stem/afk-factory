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

import { createGhReviewReplies } from "@/server/infrastructure/gh/gh-review-replies";

// テストの上限。負荷の下でも、すぐ終わる偽の gh が、何回も呼ばれて間に合う長さにする。
const TIMEOUT_MS = 5000;
const PAGE_CAP = 3;
const MAX_STDOUT_BYTES = 1_000_000;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-review-replies-"));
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
    pageCap?: number;
    maxStdoutBytes?: number;
    log?: (m: string) => void;
  } = {},
) {
  return createGhReviewReplies({
    command,
    timeoutMs: TIMEOUT_MS,
    pageCap: overrides.pageCap ?? PAGE_CAP,
    maxStdoutBytes: overrides.maxStdoutBytes ?? MAX_STDOUT_BYTES,
    log: overrides.log ?? (() => undefined),
  });
}

const AT = "2026-12-10T10:00:00Z";
const ROOT_AT = "2026-12-10T09:00:00Z";

function comment(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    createdAt: AT,
    updatedAt: AT,
    lastEditedAt: null,
    isMinimized: false,
    createdViaEmail: false,
    state: "SUBMITTED",
    authorAssociation: "COLLABORATOR",
    author: { __typename: "User", login: "bob", id: "U_bob" },
    editor: null,
    ...overrides,
  };
}

function thread(
  comments: readonly (ReturnType<typeof comment> | null)[],
  overrides: Record<string, unknown> = {},
) {
  return {
    isResolved: false,
    comments: { pageInfo: { hasNextPage: false }, nodes: comments },
    ...overrides,
  };
}

function page(
  threads: readonly (ReturnType<typeof thread> | null)[],
  overrides: {
    next?: string;
    id?: string;
    viewer?: string;
    state?: string;
    author?: unknown;
  } = {},
) {
  return {
    data: {
      viewer: { id: overrides.viewer ?? "U_me" },
      repository: {
        pullRequest: {
          id: overrides.id ?? "PR_1",
          state: overrides.state ?? "OPEN",
          author:
            "author" in overrides
              ? overrides.author
              : { __typename: "User", id: "U_author" },
          reviewThreads: {
            pageInfo:
              overrides.next === undefined
                ? { hasNextPage: false }
                : { hasNextPage: true, endCursor: overrides.next },
            nodes: threads,
          },
        },
      },
    },
  };
}

const ROOT = comment("root-1", {
  createdAt: ROOT_AT,
  updatedAt: ROOT_AT,
  author: { __typename: "User", login: "me", id: "U_me" },
});

describe("readReplies", () => {
  test("returns the replies under the first comment of a thread, with the facts that decide who may be trusted", async () => {
    const gh = fakeGh([{ json: page([thread([ROOT, comment("reply-1")])]) }]);

    const answer = await reader(gh).readReplies("acme/blog", 7);

    expect(answer).toEqual({
      ok: true,
      value: {
        viewerId: "U_me",
        pullRequest: { id: "PR_1", state: "OPEN", authorId: "U_author" },
        replies: [
          {
            id: "reply-1",
            rootId: "root-1",
            rootCreatedAt: new Date(ROOT_AT),
            resolved: false,
            createdAt: new Date(AT),
            updatedAt: new Date(AT),
            lastEditedAt: null,
            author: { kind: "user", id: "U_bob", login: "bob" },
            editorId: null,
            state: "SUBMITTED",
            isMinimized: false,
            createdViaEmail: false,
            authorAssociation: "COLLABORATOR",
          },
        ],
        truncated: false,
      },
    });
  });

  test("does not ask for any text of the comments", async () => {
    const gh = fakeGh([{ json: page([]) }]);

    await reader(gh).readReplies("acme/blog", 7);

    const query = argsOf(1).find((arg) => arg.startsWith("query=")) ?? "";
    expect(query).not.toMatch(/\b(body|bodyText|diffHunk|path)\b/);
  });

  test("sends the owner and the name with -f and the number with -F", async () => {
    const gh = fakeGh([{ json: page([]) }]);

    await reader(gh).readReplies("acme/blog", 7);

    const args = argsOf(1);
    expect([
      args[args.indexOf("owner=acme") - 1],
      args[args.indexOf("name=blog") - 1],
      args[args.indexOf("number=7") - 1],
    ]).toEqual(["-f", "-f", "-F"]);
  });

  test("marks a reply of a bot as written by a non user", async () => {
    const gh = fakeGh([
      {
        json: page([
          thread([
            ROOT,
            comment("reply-1", {
              author: { __typename: "Bot", login: "ci-bot" },
            }),
          ]),
        ]),
      },
    ]);

    const answer = await reader(gh).readReplies("acme/blog", 7);

    expect(answer.ok && answer.value?.replies[0]?.author).toEqual({
      kind: "other",
    });
  });

  test("marks a reply with no writer as written by a non user", async () => {
    const gh = fakeGh([
      { json: page([thread([ROOT, comment("reply-1", { author: null })])]) },
    ]);

    const answer = await reader(gh).readReplies("acme/blog", 7);

    expect(answer.ok && answer.value?.replies[0]?.author).toEqual({
      kind: "other",
    });
  });

  test("keeps the id of the user who edited a reply", async () => {
    const gh = fakeGh([
      {
        json: page([
          thread([
            ROOT,
            comment("reply-1", {
              lastEditedAt: AT,
              editor: { __typename: "User", id: "U_x" },
            }),
          ]),
        ]),
      },
    ]);

    const answer = await reader(gh).readReplies("acme/blog", 7);

    expect(answer.ok && answer.value?.replies[0]?.editorId).toBe("U_x");
  });

  test("makes the editor of a reply who is not a user match no one", async () => {
    const gh = fakeGh([
      {
        json: page([
          thread([
            ROOT,
            comment("reply-1", {
              lastEditedAt: AT,
              editor: { __typename: "Bot" },
            }),
          ]),
        ]),
      },
    ]);

    const answer = await reader(gh).readReplies("acme/blog", 7);

    expect(answer.ok && answer.value?.replies[0]?.editorId).toBe("");
  });

  test("tells that a thread is resolved", async () => {
    const gh = fakeGh([
      {
        json: page([thread([ROOT, comment("reply-1")], { isResolved: true })]),
      },
    ]);

    const answer = await reader(gh).readReplies("acme/blog", 7);

    expect(answer.ok && answer.value?.replies[0]?.resolved).toBe(true);
  });

  test("returns no reply for a thread that has only the first comment", async () => {
    const gh = fakeGh([{ json: page([thread([ROOT])]) }]);

    const answer = await reader(gh).readReplies("acme/blog", 7);

    expect(answer.ok && answer.value?.replies).toEqual([]);
  });

  test("skips a thread that cannot be read and a thread whose first comment cannot be read", async () => {
    const gh = fakeGh([
      {
        json: page([
          null,
          thread([null, comment("reply-1")]),
          thread([]),
          thread([ROOT, null, comment("reply-2")]),
        ]),
      },
    ]);

    const answer = await reader(gh).readReplies("acme/blog", 7);

    expect(answer.ok && answer.value?.replies.map((reply) => reply.id)).toEqual(
      ["reply-2"],
    );
  });

  test("says that the author of the pull request is not a user", async () => {
    const gh = fakeGh([{ json: page([], { author: { __typename: "Bot" } }) }]);

    const answer = await reader(gh).readReplies("acme/blog", 7);

    expect(answer.ok && answer.value?.pullRequest.authorId).toBeNull();
  });

  test("says that a user with no id is not a user that can be matched", async () => {
    const gh = fakeGh([{ json: page([], { author: { __typename: "User" } }) }]);

    const answer = await reader(gh).readReplies("acme/blog", 7);

    expect(answer.ok && answer.value?.pullRequest.authorId).toBeNull();
  });

  test("says that a pull request with no author has no user as its author", async () => {
    const gh = fakeGh([{ json: page([], { author: null }) }]);

    const answer = await reader(gh).readReplies("acme/blog", 7);

    expect(answer.ok && answer.value?.pullRequest.authorId).toBeNull();
  });

  test("reads the next page of the threads with the cursor", async () => {
    const gh = fakeGh([
      { json: page([thread([ROOT, comment("reply-1")])], { next: "c1" }) },
      { json: page([thread([ROOT, comment("reply-2")])]) },
    ]);

    const answer = await reader(gh).readReplies("acme/blog", 7);

    expect([
      answer.ok && answer.value?.replies.map((reply) => reply.id),
      argsOf(2).includes("after=c1"),
      argsOf(1).some((arg) => arg.startsWith("after=")),
    ]).toEqual([["reply-1", "reply-2"], true, false]);
  });

  test("stops at the cap of the pages and says that it did not read everything", async () => {
    const gh = fakeGh([
      { json: page([], { next: "c1" }) },
      { json: page([], { next: "c2" }) },
    ]);

    const answer = await reader(gh, { pageCap: 2 }).readReplies("acme/blog", 7);

    expect([answer.ok && answer.value?.truncated, calls()]).toEqual([true, 2]);
  });

  test("says that it did not read every comment of a thread", async () => {
    const gh = fakeGh([
      {
        json: page([
          thread([ROOT, comment("reply-1")], {
            comments: {
              pageInfo: { hasNextPage: true, endCursor: "x" },
              nodes: [ROOT, comment("reply-1")],
            },
          }),
        ]),
      },
    ]);

    const answer = await reader(gh).readReplies("acme/blog", 7);

    expect(answer.ok && answer.value?.truncated).toBe(true);
  });

  test("fails when the pull request is another one on the next page", async () => {
    const gh = fakeGh([
      { json: page([], { next: "c1" }) },
      { json: page([], { id: "PR_2" }) },
    ]);

    expect(await reader(gh).readReplies("acme/blog", 7)).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("fails when the reader is another one on the next page", async () => {
    const gh = fakeGh([
      { json: page([], { next: "c1" }) },
      { json: page([], { viewer: "U_other" }) },
    ]);

    expect(await reader(gh).readReplies("acme/blog", 7)).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("returns null for a pull request that cannot be read", async () => {
    const gh = fakeGh([
      {
        json: {
          data: { viewer: { id: "U_me" }, repository: { pullRequest: null } },
        },
      },
    ]);

    expect(await reader(gh).readReplies("acme/blog", 7)).toEqual({
      ok: true,
      value: null,
    });
  });

  test("returns null for a repository that cannot be read", async () => {
    const gh = fakeGh([
      { json: { data: { viewer: { id: "U_me" }, repository: null } } },
    ]);

    expect(await reader(gh).readReplies("acme/blog", 7)).toEqual({
      ok: true,
      value: null,
    });
  });

  test("fails with the kind of the failure that gh reported", async () => {
    const gh = fakeGh([{ exitCode: 4, stderr: "gh auth login" }]);

    expect(await reader(gh).readReplies("acme/blog", 7)).toEqual({
      ok: false,
      failure: "gh_unauthenticated",
    });
  });

  test("fails when the answer does not have the shape", async () => {
    const gh = fakeGh([{ json: { data: {} } }]);

    expect(await reader(gh).readReplies("acme/blog", 7)).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("does not run gh for a repository name or a number that is not safe", async () => {
    const gh = fakeGh([{ json: page([]) }]);
    const replies = reader(gh);

    const answers = [
      await replies.readReplies("not a name", 7),
      await replies.readReplies("acme/blog", 0),
      await replies.readReplies("acme/blog", 1.5),
    ];

    expect([answers.map((answer) => answer.ok), calls()]).toEqual([
      [false, false, false],
      0,
    ]);
  });

  test("says that the output was too large and stops reading", async () => {
    const lines: string[] = [];
    const gh = fakeGh([{ stdout: "x".repeat(200) }]);

    const answer = await reader(gh, {
      maxStdoutBytes: 100,
      log: (message) => lines.push(message),
    }).readReplies("acme/blog", 7);

    expect([answer, lines]).toEqual([
      { ok: false, failure: "gh_unexpected" },
      ["Stopped gh: the output was larger than 100 bytes"],
    ]);
  });
});

describe("readRole", () => {
  test("returns the name of the role", async () => {
    const gh = fakeGh([
      { json: { permission: "write", role_name: "maintain" } },
    ]);

    expect(await reader(gh).readRole("acme/blog", "bob")).toEqual({
      ok: true,
      value: "maintain",
    });
  });

  test("falls back to the permission when GitHub gives no name of the role", async () => {
    const gh = fakeGh([{ json: { permission: "admin" } }]);

    expect(await reader(gh).readRole("acme/blog", "bob")).toEqual({
      ok: true,
      value: "admin",
    });
  });

  test("reads the path of the collaborator with GET and no input from the text", async () => {
    const gh = fakeGh([{ json: { permission: "read" } }]);

    await reader(gh).readRole("acme/blog", "bob");

    expect(argsOf(1)).toEqual([
      "api",
      "--method",
      "GET",
      "repos/acme/blog/collaborators/bob/permission",
    ]);
  });

  test("returns null when GitHub refuses to tell", async () => {
    const gh = fakeGh([{ exitCode: 1, stderr: "gh: Not Found (HTTP 404)" }]);

    expect(await reader(gh).readRole("acme/blog", "bob")).toEqual({
      ok: true,
      value: null,
    });
  });

  test("fails with the kind of the failure for the limit of the rate", async () => {
    const gh = fakeGh([{ exitCode: 1, stderr: "API rate limit exceeded" }]);

    expect(await reader(gh).readRole("acme/blog", "bob")).toEqual({
      ok: false,
      failure: "gh_rate_limited",
    });
  });

  test("fails when the answer does not have the shape", async () => {
    const gh = fakeGh([{ json: { role: "write" } }]);

    expect(await reader(gh).readRole("acme/blog", "bob")).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("fails when the output is too large", async () => {
    const gh = fakeGh([{ stdout: "x".repeat(200) }]);

    expect(
      await reader(gh, { maxStdoutBytes: 100 }).readRole("acme/blog", "bob"),
    ).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test.each(["", "../etc", "bob/../x", "-bob", "a b", "x".repeat(40)])(
    "does not run gh for the login %p",
    async (login) => {
      const gh = fakeGh([{ json: { permission: "write" } }]);

      const answer = await reader(gh).readRole("acme/blog", login);

      expect([answer.ok, calls()]).toEqual([false, 0]);
    },
  );

  test("does not run gh for a repository name that is not safe", async () => {
    const gh = fakeGh([{ json: { permission: "write" } }]);

    const answer = await reader(gh).readRole("acme", "bob");

    expect([answer.ok, calls()]).toEqual([false, 0]);
  });
});
