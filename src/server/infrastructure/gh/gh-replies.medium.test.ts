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
import { z } from "zod";

import type { WriteAnswer } from "@/server/application/ports/github-replies";
import {
  ADD_COMMENT_MUTATION,
  ADD_EYES_MUTATION,
  CLOSE_ISSUE_MUTATION,
  createGhReactions,
  createGhReplies,
  HIDE_REVIEW_MUTATION,
  REPLY_TO_THREAD_MUTATION,
  RESOLVE_THREAD_MUTATION,
} from "@/server/infrastructure/gh/gh-replies";

// テストの上限。負荷の下でも、すぐ終わる偽の gh が間に合う長さにする。
const TIMEOUT_MS = 5000;
// 期限で諦めることを確かめるテストの上限。遅い偽の gh は、これより十分長く眠る。
const DEADLINE_MS = 500;
const MAX_STDOUT_BYTES = 1_000_000;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-replies-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

type Answer = {
  readonly stdout?: string;
  readonly stderr?: string;
  readonly exitCode?: number;
};

// 偽の gh を置き、そのパスを返す。実物の gh とネットワークには出ない。
// 受けた引数は `args` にヌル文字で区切って、標準入力は `stdin` に、渡された環境変数の一部は `env` に書く。
function fakeGh(answer: Answer = {}): string {
  writeFileSync(join(folder, "out"), answer.stdout ?? "");
  writeFileSync(join(folder, "err"), answer.stderr ?? "");
  writeFileSync(join(folder, "exit"), String(answer.exitCode ?? 0));
  const path = join(folder, "gh");
  placeFakeCommand(
    path,
    [
      `dir='${folder}'`,
      'n=$(cat "$dir/count" 2>/dev/null || echo 0)',
      'echo $((n + 1)) > "$dir/count"',
      'printf \'%s\\0\' "$@" > "$dir/args"',
      'cat > "$dir/stdin"',
      'echo "$GH_HOST $GH_PROMPT_DISABLED $LC_ALL" > "$dir/env"',
      'env > "$dir/fullenv"',
      'cat "$dir/out"',
      'cat "$dir/err" >&2',
      'exit "$(cat "$dir/exit")"',
    ].join("\n"),
  );
  return path;
}

function calls(): number {
  return existsSync(join(folder, "count"))
    ? Number(readFileSync(join(folder, "count"), "utf8"))
    : 0;
}

function args(): string[] {
  return readFileSync(join(folder, "args"), "utf8").split("\0").slice(0, -1);
}

const requestSchema = z.object({
  query: z.string(),
  variables: z.record(z.string(), z.string()),
});

function request() {
  return requestSchema.parse(
    JSON.parse(readFileSync(join(folder, "stdin"), "utf8")),
  );
}

function replies(
  command: string,
  overrides: {
    timeoutMs?: number;
    maxStdoutBytes?: number;
    log?: (message: string) => void;
  } = {},
) {
  return createGhReplies({
    command,
    timeoutMs: overrides.timeoutMs ?? TIMEOUT_MS,
    maxStdoutBytes: overrides.maxStdoutBytes ?? MAX_STDOUT_BYTES,
    log: overrides.log ?? (() => undefined),
  });
}

const THREAD_OK = JSON.stringify({
  data: {
    addPullRequestReviewThreadReply: {
      comment: {
        id: "PRRC_posted",
        databaseId: 55,
        url: "https://github.com/acme/web/pull/7#discussion_r55",
      },
    },
  },
});

const COMMENT_OK = JSON.stringify({
  data: {
    addComment: {
      commentEdge: {
        node: {
          id: "IC_posted",
          databaseId: 56,
          url: "https://github.com/acme/web/pull/7#issuecomment-56",
        },
      },
    },
  },
});

const RESOLVE_OK = JSON.stringify({
  data: {
    resolveReviewThread: { thread: { id: "PRRT_1", isResolved: true } },
  },
});

describe("the mutations", () => {
  test("reply in a thread and resolve nothing", () => {
    expect(REPLY_TO_THREAD_MUTATION).toBe(
      "mutation($thread: ID!, $body: String!) { addPullRequestReviewThreadReply(input: {pullRequestReviewThreadId: $thread, body: $body}) { comment { id databaseId url } } }",
    );
  });

  test("comment on a pull request", () => {
    expect(ADD_COMMENT_MUTATION).toBe(
      "mutation($subject: ID!, $body: String!) { addComment(input: {subjectId: $subject, body: $body}) { commentEdge { node { id databaseId url } } } }",
    );
  });
});

describe("the mutation that resolves a thread", () => {
  test("resolves the thread and asks only for the ID and the state", () => {
    expect(RESOLVE_THREAD_MUTATION).toBe(
      "mutation($thread: ID!) { resolveReviewThread(input: {threadId: $thread}) { thread { id isResolved } } }",
    );
  });
});

describe("the mutation that adds the reaction of eyes", () => {
  test("adds EYES to the subject and asks only for the reaction and the ID", () => {
    expect(ADD_EYES_MUTATION).toBe(
      "mutation($subject: ID!) { addReaction(input: {subjectId: $subject, content: EYES}) { reaction { content } subject { id } } }",
    );
  });
});

describe("the mutation that closes an Issue", () => {
  test("closes it as completed and asks only for the ID and the state", () => {
    expect(CLOSE_ISSUE_MUTATION).toBe(
      "mutation($issue: ID!) { closeIssue(input: {issueId: $issue, stateReason: COMPLETED}) { issue { id state } } }",
    );
  });
});

describe("replyToThread", () => {
  test("sends the mutation with the thread and the body, and returns the comment", async () => {
    const answer = await replies(fakeGh({ stdout: THREAD_OK })).replyToThread({
      threadId: "PRRT_1",
      body: "<!-- afk-factory -->\n**💬 質問に回答します**",
    });

    expect(answer).toEqual({
      ok: true,
      comment: {
        nodeId: "PRRC_posted",
        url: "https://github.com/acme/web/pull/7#discussion_r55",
      },
    });
  });

  test("puts the whole request on the standard input", async () => {
    await replies(fakeGh({ stdout: THREAD_OK })).replyToThread({
      threadId: "PRRT_1",
      body: "<!-- afk-factory -->\n**💬 質問に回答します**",
    });

    expect(request()).toEqual({
      query: REPLY_TO_THREAD_MUTATION,
      variables: {
        thread: "PRRT_1",
        body: "<!-- afk-factory -->\n**💬 質問に回答します**",
      },
    });
  });

  test("passes nothing but the endpoint and the input flag on the command line", async () => {
    await replies(fakeGh({ stdout: THREAD_OK })).replyToThread({
      threadId: "PRRT_1",
      body: "text",
    });

    expect(args()).toEqual(["api", "graphql", "--input", "-"]);
  });

  test("pins the environment of gh like the reader does", async () => {
    await replies(fakeGh({ stdout: THREAD_OK })).replyToThread({
      threadId: "PRRT_1",
      body: "text",
    });

    expect(readFileSync(join(folder, "env"), "utf8").trim()).toBe(
      "github.com 1 C",
    );
  });
});

describe("commentOnPullRequest", () => {
  test("sends the mutation with the pull request and the body, and returns the comment", async () => {
    const answer = await replies(
      fakeGh({ stdout: COMMENT_OK }),
    ).commentOnPullRequest({
      pullRequestId: "PR_1",
      body: "<!-- afk-factory -->",
    });

    expect(answer).toEqual({
      ok: true,
      comment: {
        nodeId: "IC_posted",
        url: "https://github.com/acme/web/pull/7#issuecomment-56",
      },
    });
  });

  test("puts the whole request on the standard input", async () => {
    await replies(fakeGh({ stdout: COMMENT_OK })).commentOnPullRequest({
      pullRequestId: "PR_1",
      body: "<!-- afk-factory -->",
    });

    expect(request()).toEqual({
      query: ADD_COMMENT_MUTATION,
      variables: { subject: "PR_1", body: "<!-- afk-factory -->" },
    });
  });
});

describe("a body that looks like a flag or a file", () => {
  test.each([
    ["a file reference", "@/etc/passwd"],
    ["a file reference in the home folder", "@~/.ssh/id_rsa"],
    ["a standard input reference", "@-"],
    ["a flag", "-f body=@/etc/passwd"],
    ["a long flag", "--input /etc/passwd"],
    ["a field that looks typed", "true"],
    ["a number", "123"],
    ["a placeholder", "{owner}/{repo}"],
  ])("reaches GitHub as it is: %s", async (_name, body) => {
    await replies(fakeGh({ stdout: COMMENT_OK })).commentOnPullRequest({
      pullRequestId: "PR_1",
      body,
    });

    expect(request().variables.body).toBe(body);
  });

  test.each(["@/etc/passwd", "-f body=@/etc/passwd"])(
    "never reaches the command line: %s",
    async (body) => {
      await replies(fakeGh({ stdout: COMMENT_OK })).commentOnPullRequest({
        pullRequestId: "PR_1",
        body,
      });

      expect(args().join(" ")).not.toContain(body);
    },
  );
});

describe("a request that gh is not given", () => {
  test.each([
    ["a destination with a quote", 'PRRT_1"; x'],
    ["a destination with a space", "PRRT 1"],
    ["a destination that is empty", ""],
    ["a destination with a newline", "PRRT_1\nx"],
    ["a destination that is too long", "A".repeat(201)],
  ])("rejects %s without calling gh", async (_name, threadId) => {
    const answer = await replies(fakeGh({ stdout: THREAD_OK })).replyToThread({
      threadId,
      body: "text",
    });

    expect([answer, calls()]).toEqual([{ ok: false, outcome: "rejected" }, 0]);
  });

  test("rejects an empty body without calling gh", async () => {
    const answer = await replies(fakeGh({ stdout: THREAD_OK })).replyToThread({
      threadId: "PRRT_1",
      body: "",
    });

    expect([answer, calls()]).toEqual([{ ok: false, outcome: "rejected" }, 0]);
  });

  test("rejects a body that is too long without calling gh", async () => {
    const answer = await replies(
      fakeGh({ stdout: COMMENT_OK }),
    ).commentOnPullRequest({
      pullRequestId: "PR_1",
      body: "a".repeat(60_001),
    });

    expect([answer, calls()]).toEqual([{ ok: false, outcome: "rejected" }, 0]);
  });
});

describe("the environment of gh", () => {
  const DEBUG_VARIABLES = ["GH_DEBUG", "DEBUG", "GODEBUG", "GH_FORCE_TTY"];
  const saved = new Map<string, string | undefined>();

  beforeEach(() => {
    for (const name of DEBUG_VARIABLES) saved.set(name, process.env[name]);
    process.env["GH_DEBUG"] = "api";
    process.env["DEBUG"] = "1";
    process.env["GODEBUG"] = "http2debug=2";
    process.env["GH_FORCE_TTY"] = "1";
  });

  afterEach(() => {
    for (const name of DEBUG_VARIABLES) {
      const value = saved.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  function names(): string[] {
    return readFileSync(join(folder, "fullenv"), "utf8")
      .split("\n")
      .map((line) => line.split("=")[0] ?? "");
  }

  test.each(DEBUG_VARIABLES)(
    "does not hand %s to gh for a write",
    async (name) => {
      await replies(fakeGh({ stdout: COMMENT_OK })).commentOnPullRequest({
        pullRequestId: "PR_1",
        body: "text",
      });

      expect(names()).not.toContain(name);
    },
  );

  test("hands the pinned variables to gh for a write", async () => {
    await replies(fakeGh({ stdout: COMMENT_OK })).replyToThread({
      threadId: "PRRT_1",
      body: "text",
    });

    expect(readFileSync(join(folder, "env"), "utf8").trim()).toBe(
      "github.com 1 C",
    );
  });
});

describe("the answer of gh", () => {
  async function outcome(answer: Answer): Promise<WriteAnswer> {
    return replies(fakeGh(answer)).commentOnPullRequest({
      pullRequestId: "PR_1",
      body: "text",
    });
  }

  test.each([
    [
      "a GraphQL error with no comment",
      {
        exitCode: 1,
        stdout: JSON.stringify({
          data: { addComment: null },
          errors: [{ type: "NOT_FOUND", message: "x" }],
        }),
      },
    ],
    [
      "a rejected token",
      { exitCode: 1, stderr: "gh: Bad credentials (HTTP 401)" },
    ],
    [
      "a refusal by HTTP 403",
      { exitCode: 1, stderr: "gh: Forbidden (HTTP 403)" },
    ],
    ["a login that is required", { exitCode: 4, stderr: "gh auth login" }],
    [
      "a connection that was refused",
      {
        exitCode: 1,
        stderr: "dial tcp 1.2.3.4:443: connect: connection refused",
      },
    ],
    [
      "a name that does not resolve",
      { exitCode: 1, stderr: "dial tcp: lookup api.github.com: no such host" },
    ],
    [
      "gh that cannot reach GitHub",
      { exitCode: 1, stderr: "error connecting to api.github.com" },
    ],
  ])("reads %s as a refusal", async (_name, answer) => {
    expect(await outcome(answer)).toEqual({ ok: false, outcome: "rejected" });
  });

  test.each(["FORBIDDEN", "NOT_FOUND", "UNPROCESSABLE", "INSUFFICIENT_SCOPES"])(
    "reads a GraphQL error of the type %s, with no comment, as a refusal",
    async (type) => {
      expect(
        await outcome({
          exitCode: 1,
          stdout: JSON.stringify({ errors: [{ type, message: "x" }] }),
        }),
      ).toEqual({ ok: false, outcome: "rejected" });
    },
  );

  test("reads several GraphQL errors that are all of a refusing type as a refusal", async () => {
    expect(
      await outcome({
        exitCode: 1,
        stdout: JSON.stringify({
          errors: [{ type: "FORBIDDEN" }, { type: "UNPROCESSABLE" }],
        }),
      }),
    ).toEqual({ ok: false, outcome: "rejected" });
  });

  test.each([
    ["a type that is not on the list", [{ type: "INTERNAL" }]],
    ["a type of a server error", [{ type: "SERVICE_UNAVAILABLE" }]],
    ["an error with no type", [{ message: "something" }]],
    ["an error whose type is not a string", [{ type: 5 }]],
    [
      "a refusing type among a type that is not on the list",
      [{ type: "FORBIDDEN" }, { type: "INTERNAL" }],
    ],
    ["a type in other letters", [{ type: "forbidden" }]],
  ])(
    "reads a GraphQL error of %s, with no comment, as an outcome that is unknown",
    async (_name, errors) => {
      expect(
        await outcome({ exitCode: 1, stdout: JSON.stringify({ errors }) }),
      ).toEqual({ ok: false, outcome: "unknown" });
    },
  );

  test.each([
    [
      "a GraphQL error of a rate limit",
      {
        exitCode: 1,
        stdout: JSON.stringify({ errors: [{ type: "RATE_LIMITED" }] }),
      },
    ],
    [
      "a rate limit among other GraphQL errors",
      {
        exitCode: 1,
        stdout: JSON.stringify({
          errors: [{ type: "FORBIDDEN" }, { type: "RATE_LIMITED" }],
        }),
      },
    ],
    [
      "a primary rate limit by HTTP 403",
      {
        exitCode: 1,
        stderr: "gh: API rate limit exceeded for user ID 1. (HTTP 403)",
      },
    ],
    [
      "a rate limit in the message",
      { exitCode: 1, stderr: "gh: API rate limit exceeded" },
    ],
    [
      "a secondary rate limit by HTTP 403",
      {
        exitCode: 1,
        stderr: "gh: You have exceeded a secondary rate limit (HTTP 403)",
      },
    ],
    [
      "a rate limit by HTTP 429 with its text",
      { exitCode: 1, stderr: "gh: rate limit exceeded (HTTP 429)" },
    ],
    [
      "HTTP 429 without any text of a rate limit",
      { exitCode: 1, stderr: "gh: Too Many Requests (HTTP 429)" },
    ],
  ])("reads %s as a rate limit", async (_name, answer) => {
    expect(await outcome(answer)).toEqual({
      ok: false,
      outcome: "rate_limited",
    });
  });

  test.each([
    [
      "an error of GitHub",
      { exitCode: 1, stderr: "gh: Bad Gateway (HTTP 502)" },
    ],
    [
      "a timeout of the connection",
      { exitCode: 1, stderr: "dial tcp: i/o timeout" },
    ],
    [
      "a TLS timeout",
      { exitCode: 1, stderr: "net/http: TLS handshake timeout" },
    ],
    [
      "a reset connection",
      { exitCode: 1, stderr: "read tcp: connection reset by peer" },
    ],
    ["a failure with no message", { exitCode: 1 }],
    ["an unknown exit code", { exitCode: 2 }],
    ["a success that is not JSON", { exitCode: 0, stdout: "ok" }],
    ["a success of another shape", { exitCode: 0, stdout: "{}" }],
    [
      "a success with no comment",
      { exitCode: 0, stdout: '{"data":{"addComment":null}}' },
    ],
    [
      "a comment of an ID that is not a node ID",
      {
        exitCode: 0,
        stdout: JSON.stringify({
          data: {
            addComment: {
              commentEdge: { node: { id: "a b", databaseId: 1, url: "u" } },
            },
          },
        }),
      },
    ],
    [
      "a GraphQL error that came with the comment",
      {
        exitCode: 1,
        stdout: JSON.stringify({
          errors: [{ type: "X" }],
          data: {
            addComment: {
              commentEdge: { node: { id: "IC_1", databaseId: 1, url: "u" } },
            },
          },
        }),
      },
    ],
  ])("reads %s as an outcome that is unknown", async (_name, answer) => {
    expect(await outcome(answer)).toEqual({ ok: false, outcome: "unknown" });
  });
});

describe("a gh that does not answer in time", () => {
  test("reads a timeout as an outcome that is unknown", async () => {
    const path = join(folder, "slow");
    // 眠りが終わっても、空の出力で同じ結果になる。止めなければ、テストの上限を超えて落ちるよう、長く眠る。
    placeFakeCommand(path, "sleep 60");

    expect(
      await replies(path, { timeoutMs: DEADLINE_MS }).commentOnPullRequest({
        pullRequestId: "PR_1",
        body: "text",
      }),
    ).toEqual({ ok: false, outcome: "unknown" });
  });

  test("reads an answer that is too large as an outcome that is unknown", async () => {
    expect(
      await replies(fakeGh({ stdout: COMMENT_OK }), {
        maxStdoutBytes: 10,
      }).commentOnPullRequest({ pullRequestId: "PR_1", body: "text" }),
    ).toEqual({ ok: false, outcome: "unknown" });
  });

  test("logs a fixed line for an answer that is too large, without the body", async () => {
    const lines: string[] = [];
    await replies(fakeGh({ stdout: COMMENT_OK }), {
      maxStdoutBytes: 10,
      log: (message) => lines.push(message),
    }).commentOnPullRequest({ pullRequestId: "PR_1", body: "SECRET BODY" });

    expect(lines).toEqual([
      "Stopped gh: the output of a GraphQL mutation was larger than 10 bytes",
    ]);
  });

  test("reads a gh that cannot start as a refusal, because nothing was sent", async () => {
    expect(
      await replies(join(folder, "missing")).commentOnPullRequest({
        pullRequestId: "PR_1",
        body: "text",
      }),
    ).toEqual({ ok: false, outcome: "rejected" });
  });
});

describe("resolveThread", () => {
  test("sends the mutation with the thread and answers that it was resolved", async () => {
    const answer = await replies(fakeGh({ stdout: RESOLVE_OK })).resolveThread({
      threadId: "PRRT_1",
    });

    expect([answer, request()]).toEqual([
      { ok: true },
      { query: RESOLVE_THREAD_MUTATION, variables: { thread: "PRRT_1" } },
    ]);
  });

  test("does not say resolved when the thread is still open in the answer", async () => {
    const answer = await replies(
      fakeGh({
        stdout: JSON.stringify({
          data: {
            resolveReviewThread: {
              thread: { id: "PRRT_1", isResolved: false },
            },
          },
        }),
      }),
    ).resolveThread({ threadId: "PRRT_1" });

    expect(answer).toEqual({ ok: false, outcome: "unknown" });
  });

  test("answers gone when every error says that the thread is not found", async () => {
    const answer = await replies(
      fakeGh({
        exitCode: 1,
        stdout: JSON.stringify({
          data: { resolveReviewThread: null },
          errors: [{ type: "NOT_FOUND", message: "x" }],
        }),
      }),
    ).resolveThread({ threadId: "PRRT_1" });

    expect(answer).toEqual({ ok: false, outcome: "gone" });
  });

  test("answers rejected when a not-found error comes with another refusal", async () => {
    const answer = await replies(
      fakeGh({
        exitCode: 1,
        stdout: JSON.stringify({
          errors: [{ type: "NOT_FOUND" }, { type: "FORBIDDEN" }],
        }),
      }),
    ).resolveThread({ threadId: "PRRT_1" });

    expect(answer).toEqual({ ok: false, outcome: "rejected" });
  });

  test("answers rejected for a refusal by HTTP", async () => {
    const answer = await replies(
      fakeGh({ exitCode: 1, stderr: "gh: Forbidden (HTTP 403)" }),
    ).resolveThread({ threadId: "PRRT_1" });

    expect(answer).toEqual({ ok: false, outcome: "rejected" });
  });

  test("answers rate_limited for a rate limit", async () => {
    const answer = await replies(
      fakeGh({
        exitCode: 1,
        stdout: JSON.stringify({ errors: [{ type: "RATE_LIMITED" }] }),
      }),
    ).resolveThread({ threadId: "PRRT_1" });

    expect(answer).toEqual({ ok: false, outcome: "rate_limited" });
  });

  test("answers unknown for an answer that cannot be read", async () => {
    const answer = await replies(fakeGh({ stdout: "not json" })).resolveThread({
      threadId: "PRRT_1",
    });

    expect(answer).toEqual({ ok: false, outcome: "unknown" });
  });

  test("answers rejected when gh asks for a login", async () => {
    const answer = await replies(
      fakeGh({ exitCode: 4, stderr: "gh auth login" }),
    ).resolveThread({ threadId: "PRRT_1" });

    expect(answer).toEqual({ ok: false, outcome: "rejected" });
  });

  test("answers rejected when gh cannot start, because nothing was sent", async () => {
    const answer = await replies(join(folder, "missing")).resolveThread({
      threadId: "PRRT_1",
    });

    expect(answer).toEqual({ ok: false, outcome: "rejected" });
  });

  test("rejects a thread of a wrong shape without calling gh", async () => {
    const answer = await replies(fakeGh({ stdout: RESOLVE_OK })).resolveThread({
      threadId: 'PRRT_1"; x',
    });

    expect([answer, calls()]).toEqual([{ ok: false, outcome: "rejected" }, 0]);
  });
});

describe("addEyes", () => {
  const EYES_OK = JSON.stringify({
    data: {
      addReaction: {
        reaction: { content: "EYES" },
        subject: { id: "IC_1" },
      },
    },
  });

  function reactions(command: string, timeoutMs = TIMEOUT_MS) {
    return createGhReactions({
      command,
      timeoutMs,
      maxStdoutBytes: MAX_STDOUT_BYTES,
      log: () => undefined,
    });
  }

  test("sends the mutation with the subject and answers that it was added", async () => {
    const answer = await reactions(fakeGh({ stdout: EYES_OK })).addEyes({
      subjectId: "IC_1",
    });

    expect([answer, request()]).toEqual([
      { ok: true },
      { query: ADD_EYES_MUTATION, variables: { subject: "IC_1" } },
    ]);
  });

  test("passes nothing but the endpoint and the input flag on the command line", async () => {
    await reactions(fakeGh({ stdout: EYES_OK })).addEyes({ subjectId: "IC_1" });

    expect(args()).toEqual(["api", "graphql", "--input", "-"]);
  });

  test("does not say added when the reaction in the answer is another one", async () => {
    const answer = await reactions(
      fakeGh({
        stdout: JSON.stringify({
          data: {
            addReaction: {
              reaction: { content: "THUMBS_UP" },
              subject: { id: "IC_1" },
            },
          },
        }),
      }),
    ).addEyes({ subjectId: "IC_1" });

    expect(answer).toEqual({ ok: false, outcome: "unknown" });
  });

  test("answers rejected when every error says that the subject is not found", async () => {
    const answer = await reactions(
      fakeGh({
        exitCode: 1,
        stdout: JSON.stringify({
          data: { addReaction: null },
          errors: [{ type: "NOT_FOUND", message: "x" }],
        }),
      }),
    ).addEyes({ subjectId: "IC_1" });

    expect(answer).toEqual({ ok: false, outcome: "rejected" });
  });

  test("answers rate_limited for a rate limit", async () => {
    const answer = await reactions(
      fakeGh({
        exitCode: 1,
        stdout: JSON.stringify({ errors: [{ type: "RATE_LIMITED" }] }),
      }),
    ).addEyes({ subjectId: "IC_1" });

    expect(answer).toEqual({ ok: false, outcome: "rate_limited" });
  });

  test("answers unknown for an answer that cannot be read", async () => {
    const answer = await reactions(fakeGh({ stdout: "not json" })).addEyes({
      subjectId: "IC_1",
    });

    expect(answer).toEqual({ ok: false, outcome: "unknown" });
  });

  test("answers rejected when gh cannot start, because nothing was sent", async () => {
    const answer = await reactions(join(folder, "missing")).addEyes({
      subjectId: "IC_1",
    });

    expect(answer).toEqual({ ok: false, outcome: "rejected" });
  });

  test("rejects a subject of a wrong shape without calling gh", async () => {
    const answer = await reactions(fakeGh({ stdout: EYES_OK })).addEyes({
      subjectId: 'IC_1"; x',
    });

    expect([answer, calls()]).toEqual([{ ok: false, outcome: "rejected" }, 0]);
  });
});

describe("hideReview", () => {
  const hideAnswer = (isMinimized: boolean) =>
    JSON.stringify({
      data: { minimizeComment: { minimizedComment: { isMinimized } } },
    });

  test("sends the mutation with the review and answers that it was hidden", async () => {
    const answer = await replies(
      fakeGh({ stdout: hideAnswer(true) }),
    ).hideReview({ reviewId: "PRR_1" });

    expect([answer, request()]).toEqual([
      { ok: true },
      { query: HIDE_REVIEW_MUTATION, variables: { review: "PRR_1" } },
    ]);
  });

  test("does not say hidden when the review is still shown in the answer", async () => {
    const answer = await replies(
      fakeGh({ stdout: hideAnswer(false) }),
    ).hideReview({ reviewId: "PRR_1" });

    expect(answer).toEqual({ ok: false, outcome: "unknown" });
  });

  test("answers gone when the review is not found", async () => {
    const answer = await replies(
      fakeGh({
        exitCode: 1,
        stdout: JSON.stringify({
          data: { minimizeComment: null },
          errors: [{ type: "NOT_FOUND", message: "x" }],
        }),
      }),
    ).hideReview({ reviewId: "PRR_1" });

    expect(answer).toEqual({ ok: false, outcome: "gone" });
  });

  test("rejects a review of a wrong shape without calling gh", async () => {
    const answer = await replies(
      fakeGh({ stdout: hideAnswer(true) }),
    ).hideReview({ reviewId: 'PRR_1"; x' });

    expect([answer, calls()]).toEqual([{ ok: false, outcome: "rejected" }, 0]);
  });
});
