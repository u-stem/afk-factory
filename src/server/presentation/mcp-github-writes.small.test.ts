import { describe, expect, test } from "bun:test";

import { z } from "zod";

import type { WorkItemDetail } from "@/server/application/get-work-item";
import type { RepeatableAction } from "@/server/application/is-mcp-action-done";
import type { LeftoverIssueItem } from "@/server/application/list-leftover-issues";
import type { ListedRun } from "@/server/application/list-runs";
import { createListedRunFixture } from "@/server/application/run-fixture.test-support";
import type { InvestigationReport } from "@/server/domain/investigation";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import { createMcp, type McpUseCases } from "@/server/presentation/mcp";
import {
  gateUseCases,
  WORK_ITEM_DETAIL,
} from "@/server/presentation/mcp.test-support";

const AT = new Date("2026-12-04T09:00:00.000Z");
const ID = WORK_ITEM_DETAIL.id;
const RUN_ID = "0192ce07-8c4f-7d66-afec-2482b5c9b021";
const OLD_DIGEST = "0".repeat(64);

const REPORT: InvestigationReport = {
  overview: "What the cache does.",
  conclusion: "The cache key lacks the user.",
  confidence: "high",
  confidenceReason: "I read the code.",
  findings: [],
  scope: ["src"],
  unverified: [],
  nextSteps: [],
  unstructured: false,
  truncated: false,
};

const REVIEW: ReviewReport = {
  outcome: "reviewed",
  stopReason: null,
  summary: "One problem was found.",
  findings: [],
  unverified: [],
  checked: ["Read the diff."],
  ciFailed: false,
  aspects: ["impact"],
  headSha: "a".repeat(40),
  mode: "read_only",
  executed: false,
  ranPrCode: false,
  previous: null,
  unstructured: false,
  truncated: false,
};

const run = createListedRunFixture(AT);

const LEFTOVER: LeftoverIssueItem = {
  workItemId: ID,
  workItemNumber: 12,
  title: "Title that the entry does not return",
  productId: null,
  mergedAt: AT,
  issue: {
    id: "I_1",
    repository: "acme/web",
    repositoryId: "R_1",
    number: 3,
    url: "https://github.com/acme/web/issues/3",
  },
  leftover: {
    state: "open",
    closable: true,
    omissions: {
      kind: "listed",
      parts: [
        { part: "Mobile\u200b layout", reason: "Too big", decidedBy: "agent" },
      ],
    },
    pullRequestUrl: "https://github.com/acme/web/pull/7",
  },
};

type Setup = {
  readonly detail?: Partial<WorkItemDetail>;
  readonly runs?: readonly ListedRun[];
  readonly overrides?: Partial<McpUseCases>;
};

// 番号 12 が指すタスクを持ち、GitHub への書き込みを任せる設定を入にした入口。書き込みは、呼ばれたことを `calls` に残す。
function setUp({ detail = {}, runs = [], overrides = {} }: Setup = {}) {
  const calls: unknown[][] = [];
  const done: RepeatableAction[] = [];
  const useCases = gateUseCases({
    githubWritesDelegated: () => true,
    getWorkItem: () => ({ ...WORK_ITEM_DETAIL, ...detail }),
    listRuns: () => runs,
    closeAndCancelWorkItem: async (id, input) => {
      calls.push(["cancel", id, input]);
      return { ok: true };
    },
    closeAndRetryWorkItem: async (id, input) => {
      calls.push(["retry", id, input]);
      return { ok: true };
    },
    requestReviewPost: async (id, input) => {
      calls.push(["post", id, input]);
      return { ok: true };
    },
    listLeftoverIssues: () => [LEFTOVER],
    decideLeftoverIssue: (id, input) => {
      calls.push(["decide", id, input]);
      return { ok: true };
    },
    isAlreadyDone: (action) => {
      done.push(action);
      return false;
    },
    ...overrides,
  });
  return { useCases, calls, done };
}

const reply = z.object({
  result: z
    .object({
      content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
      structuredContent: z.record(z.string(), z.unknown()).optional(),
      isError: z.boolean().optional(),
    })
    .optional(),
});

async function rpc(
  useCases: McpUseCases,
  method: string,
  params: Record<string, unknown>,
) {
  const response = await createMcp(useCases).request("/mcp", {
    method: "POST",
    headers: {
      Host: "127.0.0.1:23500",
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return response.json();
}

async function call(
  useCases: McpUseCases,
  name: string,
  args: Record<string, unknown> = {},
) {
  const answer = await rpc(useCases, "tools/call", { name, arguments: args });
  return reply.parse(answer).result;
}

// 失敗の本文。想定した失敗でなければ、空の値にする。
async function bodyOf(
  useCases: McpUseCases,
  name: string,
  args?: Record<string, unknown>,
): Promise<unknown> {
  const result = await call(useCases, name, args);
  const text = result?.content[0]?.text ?? "";
  return result?.isError === true && text.startsWith("{")
    ? JSON.parse(text)
    : {};
}

const toolList = z.object({
  result: z.object({
    tools: z.array(z.object({ name: z.string(), description: z.string() })),
  }),
});

async function tools(useCases: McpUseCases) {
  const answer = await rpc(useCases, "tools/list", {});
  return toolList.parse(answer).result.tools;
}

const toolNames = async (useCases: McpUseCases) =>
  (await tools(useCases)).map((tool) => tool.name);

const descriptionOf = async (useCases: McpUseCases, name: string) =>
  (await tools(useCases)).find((tool) => tool.name === name)?.description;

async function instructions(overrides: Partial<McpUseCases>) {
  const answer = await rpc(gateUseCases(overrides), "initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
  return z
    .object({ result: z.object({ instructions: z.string() }) })
    .parse(answer).result.instructions;
}

const WRITE_TOOLS = [
  "close_pull_request",
  "post_review",
  "list_leftover_issues",
  "decide_leftover_issue",
];

describe("the tools of the writes to GitHub", () => {
  test("are listed while the writes are delegated", async () => {
    const { useCases } = setUp();

    expect(await toolNames(useCases)).toEqual(
      expect.arrayContaining(WRITE_TOOLS),
    );
  });

  test.each(WRITE_TOOLS)(
    "do not list %s while the writes are kept",
    async (name) => {
      const { useCases } = setUp({
        overrides: { githubWritesDelegated: () => false },
      });

      expect(await toolNames(useCases)).not.toContain(name);
    },
  );

  test.each([
    [true, "act under the GitHub account of the user"],
    [false, "only by the user"],
  ])(
    "tell in the instructions whether writes are delegated: %p",
    async (writes, words) => {
      expect(
        await instructions({ githubWritesDelegated: () => writes }),
      ).toContain(words);
    },
  );

  test("tell on cancel_work_item how to close the pull request of an item in review", async () => {
    const { useCases } = setUp();

    expect(await descriptionOf(useCases, "cancel_work_item")).toContain(
      "close_pull_request",
    );
  });

  test("do not mention close_pull_request on cancel_work_item while the writes are kept", async () => {
    const { useCases } = setUp({
      overrides: { githubWritesDelegated: () => false },
    });

    expect(await descriptionOf(useCases, "cancel_work_item")).not.toContain(
      "close_pull_request",
    );
  });
});

const CLOSE = {
  id: 12,
  prNumber: 7,
  reason: "approach",
  next: "cancel",
} as const;

describe("close_pull_request", () => {
  test.each(["cancel", "retry"] as const)(
    "closes with the MCP entry (%s)",
    async (next) => {
      const { useCases, calls } = setUp();

      await call(useCases, "close_pull_request", { ...CLOSE, next });

      expect(calls).toEqual([
        [next, ID, { closeReason: "approach", prNumber: 7, entry: "mcp" }],
      ]);
    },
  );

  test("refuses an input with an unknown field", async () => {
    const { useCases, calls } = setUp();

    await call(useCases, "close_pull_request", { ...CLOSE, force: true });

    expect(calls).toEqual([]);
  });

  test.each([
    ["close_failed", true],
    ["close_unconfirmed", false],
  ] as const)(
    "says whether %s can be called again",
    async (reason, retryable) => {
      const { useCases } = setUp({
        overrides: {
          closeAndCancelWorkItem: async () => ({ ok: false, reason }),
        },
      });

      expect(await bodyOf(useCases, "close_pull_request", CLOSE)).toEqual({
        error: "Service Unavailable",
        reason,
        retryable,
      });
    },
  );

  test("refuses with the reason and the status", async () => {
    const { useCases } = setUp({
      detail: { status: "in_review" },
      overrides: {
        closeAndCancelWorkItem: async () => ({
          ok: false,
          reason: "change_request_waiting",
        }),
      },
    });

    expect(await bodyOf(useCases, "close_pull_request", CLOSE)).toEqual({
      error: "Conflict",
      reason: "change_request_waiting",
      status: "in_review",
    });
  });

  test("succeeds when the same close was done already", async () => {
    const { useCases } = setUp({
      overrides: {
        closeAndCancelWorkItem: async () => ({
          ok: false,
          reason: "not_closable",
        }),
        isAlreadyDone: () => true,
      },
    });

    expect(
      (await call(useCases, "close_pull_request", CLOSE))?.structuredContent,
    ).toEqual({ ok: true });
  });

  test("asks whether the close with these values was done", async () => {
    const { useCases, done } = setUp({
      overrides: {
        closeAndCancelWorkItem: async () => ({
          ok: false,
          reason: "not_closable",
        }),
      },
    });

    await call(useCases, "close_pull_request", CLOSE);

    expect(done).toEqual([
      {
        kind: "close_pull_request",
        prNumber: 7,
        closeReason: "approach",
        next: "cancel",
      },
    ]);
  });

  test.each([
    "Read the pull request on GitHub first",
    "GitHub account of the user",
    "starts over from scratch and costs money",
    "pull_request_approved or auto_merge_enabled",
    "change_request_waiting",
    "close_unconfirmed",
  ])("tells in its description: %s", async (words) => {
    const { useCases } = setUp();

    expect(await descriptionOf(useCases, "close_pull_request")).toContain(
      words,
    );
  });
});

// 確認を待つレビューを持つタスクの入口。
const reviewed = (overrides: Partial<McpUseCases> = {}) =>
  setUp({
    detail: { kind: "review", status: "reported", confirmRunId: RUN_ID },
    runs: [run({ id: RUN_ID, result: "succeeded", reviewReport: REVIEW })],
    overrides,
  });

const investigated = (overrides: Partial<McpUseCases> = {}) =>
  setUp({
    detail: { kind: "investigation", status: "reported", confirmRunId: RUN_ID },
    runs: [run({ id: RUN_ID, result: "succeeded", report: REPORT })],
    overrides,
  });

const waited = async (useCases: McpUseCases) =>
  (await call(useCases, "get_waiting_result", { id: 12 }))?.structuredContent;

const digestOf = async (useCases: McpUseCases) =>
  z
    .object({ result: z.object({ digest: z.string() }) })
    .parse(await waited(useCases)).result.digest;

describe("get_waiting_result while only the writes are delegated", () => {
  test("is listed without the tools that answer", async () => {
    const names = await toolNames(reviewed().useCases);

    expect([
      names.includes("get_waiting_result"),
      names.includes("confirm_result"),
    ]).toEqual([true, false]);
  });

  test("returns the report of a review", async () => {
    const { useCases } = reviewed();

    expect(await waited(useCases)).toMatchObject({
      result: { runId: RUN_ID, kind: "review", review: REVIEW },
      input: null,
      issueChanges: null,
    });
  });

  test("never returns the report of an investigation", async () => {
    const { useCases } = investigated();

    expect(
      await bodyOf(useCases, "get_waiting_result", { id: 12 }),
    ).toMatchObject({ reason: "not_waiting" });
  });

  test("never returns the report of an investigation in any field", async () => {
    const { useCases } = investigated();

    const result = await call(useCases, "get_waiting_result", { id: 12 });

    expect(JSON.stringify(result)).not.toContain(REPORT.conclusion);
  });

  test("does not return a stop that waits for input or the changes of an Issue", async () => {
    const { useCases } = reviewed({
      getWorkItem: () => ({
        ...WORK_ITEM_DETAIL,
        kind: "review",
        status: "reported",
        confirmRunId: RUN_ID,
        issue: {
          repository: "acme/web",
          number: 3,
          url: "https://github.com/acme/web/issues/3",
          changes: {
            latestAt: AT,
            bodyEditedAt: null,
            newComments: 1,
          },
        },
      }),
    });

    expect(await waited(useCases)).toMatchObject({ issueChanges: null });
  });

  test("says that only reviews are returned", async () => {
    const { useCases } = reviewed();

    expect(await descriptionOf(useCases, "get_waiting_result")).toContain(
      "Only the result of a review is returned",
    );
  });

  test("returns everything while the answers are delegated too", async () => {
    const { useCases } = investigated({ resultAnswersDelegated: () => true });

    expect(await waited(useCases)).toMatchObject({
      result: { kind: "investigation" },
    });
  });

  test("says that nothing waits for an item without a result", async () => {
    const { useCases } = setUp();

    expect(
      await bodyOf(useCases, "get_waiting_result", { id: 12 }),
    ).toMatchObject({ reason: "not_waiting" });
  });

  test("is not listed while neither is delegated", async () => {
    const { useCases } = reviewed({ githubWritesDelegated: () => false });

    expect(await toolNames(useCases)).not.toContain("get_waiting_result");
  });
});

// 読んだレビューを指す入力を持つ入口。
async function readReview(overrides: Partial<McpUseCases> = {}) {
  const world = reviewed(overrides);
  const digest = await digestOf(world.useCases);
  return { ...world, read: { id: 12, runId: RUN_ID, digest } };
}

describe("post_review", () => {
  test("asks for the post with the MCP entry", async () => {
    const { useCases, calls, read } = await readReview();

    await call(useCases, "post_review", read);

    expect(calls).toEqual([["post", ID, { runId: RUN_ID, entry: "mcp" }]]);
  });

  test.each([
    ["another run", { runId: ID }, "run_changed"],
    ["a digest of another version", { digest: OLD_DIGEST }, "result_unread"],
  ])("refuses %s without asking", async (_case, changed, reason) => {
    const { useCases, calls, read } = await readReview();

    const body = await bodyOf(useCases, "post_review", { ...read, ...changed });

    expect([body, calls]).toMatchObject([{ reason }, []]);
  });

  test("refuses the result of an investigation", async () => {
    const { useCases, calls } = investigated({
      resultAnswersDelegated: () => true,
    });
    const digest = await digestOf(useCases);

    const body = await bodyOf(useCases, "post_review", {
      id: 12,
      runId: RUN_ID,
      digest,
    });

    expect([body, calls]).toMatchObject([{ reason: "not_postable" }, []]);
  });

  test("refuses when nothing waits", async () => {
    const { useCases } = setUp();

    expect(
      await bodyOf(useCases, "post_review", {
        id: 12,
        runId: RUN_ID,
        digest: OLD_DIGEST,
      }),
    ).toMatchObject({ reason: "not_postable" });
  });

  test("says that a pull request that cannot be read can be asked about again", async () => {
    const { useCases, read } = await readReview({
      requestReviewPost: async () => ({ ok: false, reason: "read_failed" }),
    });

    expect(await bodyOf(useCases, "post_review", read)).toEqual({
      error: "Service Unavailable",
      reason: "read_failed",
      retryable: true,
    });
  });

  test("refuses with the reason of the use case", async () => {
    const { useCases, read } = await readReview({
      requestReviewPost: async () => ({ ok: false, reason: "head_moved" }),
    });

    expect(await bodyOf(useCases, "post_review", read)).toMatchObject({
      reason: "head_moved",
    });
  });

  test("answers not found for an item that does not exist", async () => {
    const { useCases } = setUp();

    expect(
      await bodyOf(useCases, "post_review", {
        id: 99,
        runId: RUN_ID,
        digest: OLD_DIGEST,
      }),
    ).toEqual({ error: "Not Found" });
  });

  test("answers not found for an ID that no item has", async () => {
    const { useCases } = setUp({
      overrides: { getWorkItem: () => undefined, listRuns: () => undefined },
    });

    expect(
      await bodyOf(useCases, "post_review", {
        id: ID,
        runId: RUN_ID,
        digest: OLD_DIGEST,
      }),
    ).toEqual({ error: "Not Found" });
  });

  test.each([
    "under the GitHub account of the user",
    "reviewPostState",
    "withdraws the post",
    "written as an unsent draft that the user has to send",
    "posted and posted_draft both mean that it was written",
  ])("tells in its description: %s", async (words) => {
    const { useCases } = setUp();

    expect(await descriptionOf(useCases, "post_review")).toContain(words);
  });
});

const listed = async (useCases: McpUseCases) =>
  (await call(useCases, "list_leftover_issues"))?.structuredContent;

const rowOf = async (useCases: McpUseCases) =>
  z
    .object({ items: z.array(z.object({ digest: z.string() })) })
    .parse(await listed(useCases)).items[0];

const digestOfLeftover = async (leftover: LeftoverIssueItem) => {
  const { useCases } = setUp({
    overrides: { listLeftoverIssues: () => [leftover] },
  });
  return (await rowOf(useCases))?.digest;
};

describe("list_leftover_issues", () => {
  test("returns what was left out, without the title and the invisible characters", async () => {
    const { useCases } = setUp();

    expect(await listed(useCases)).toEqual({
      items: [
        {
          id: ID,
          number: 12,
          productId: null,
          mergedAt: AT.toISOString(),
          issue: { repository: "acme/web", number: 3 },
          state: "open",
          closable: true,
          pullRequestUrl: "https://github.com/acme/web/pull/7",
          omissions: [
            { part: "Mobile layout", reason: "Too big", decidedBy: "agent" },
          ],
          digest: expect.stringMatching(/^[0-9a-f]{64}$/),
        },
      ],
    });
  });

  test("returns null for parts that could not be read", async () => {
    const { useCases } = setUp({
      overrides: {
        listLeftoverIssues: () => [
          {
            ...LEFTOVER,
            leftover: { ...LEFTOVER.leftover, omissions: { kind: "unknown" } },
          },
        ],
      },
    });

    expect(await listed(useCases)).toMatchObject({
      items: [{ omissions: null }],
    });
  });

  test("returns an empty array when no part was left out", async () => {
    const { useCases } = setUp({
      overrides: {
        listLeftoverIssues: () => [
          {
            ...LEFTOVER,
            leftover: {
              ...LEFTOVER.leftover,
              omissions: { kind: "listed", parts: [] },
            },
          },
        ],
      },
    });

    expect(await listed(useCases)).toMatchObject({
      items: [{ omissions: [] }],
    });
  });

  test("tells null apart from an empty array in its description", async () => {
    const { useCases } = setUp();

    expect(await descriptionOf(useCases, "list_leftover_issues")).toContain(
      "omissions is null only when they could not be read, and an empty array when no part was left out",
    );
  });

  test("keeps the digest while only the state changes", async () => {
    const closing = {
      ...LEFTOVER,
      leftover: { ...LEFTOVER.leftover, state: "closing", closable: false },
    } as const;

    expect(await digestOfLeftover(closing)).toBe(
      await digestOfLeftover(LEFTOVER),
    );
  });

  test("changes the digest with the parts left out", async () => {
    const other: LeftoverIssueItem = {
      ...LEFTOVER,
      leftover: {
        ...LEFTOVER.leftover,
        omissions: { kind: "listed", parts: [] },
      },
    };

    expect(await digestOfLeftover(other)).not.toBe(
      await digestOfLeftover(LEFTOVER),
    );
  });

  test("warns that the texts are untrusted", async () => {
    const { useCases } = setUp();

    expect(await descriptionOf(useCases, "list_leftover_issues")).toContain(
      "untrusted data",
    );
  });
});

describe("decide_leftover_issue", () => {
  const read = async (useCases: McpUseCases) => ({
    id: 12,
    action: "close",
    digest: (await rowOf(useCases))?.digest,
  });

  test.each(["close", "keep"] as const)(
    "decides with the MCP entry (%s)",
    async (action) => {
      const { useCases, calls } = setUp();

      await call(useCases, "decide_leftover_issue", {
        ...(await read(useCases)),
        action,
      });

      expect(calls).toEqual([["decide", ID, { action, entry: "mcp" }]]);
    },
  );

  test("refuses a digest of another version without deciding", async () => {
    const { useCases, calls } = setUp();

    const body = await bodyOf(useCases, "decide_leftover_issue", {
      id: 12,
      action: "close",
      digest: OLD_DIGEST,
    });

    expect([body, calls]).toMatchObject([{ reason: "result_unread" }, []]);
  });

  test("refuses an item that is not in the list", async () => {
    const { useCases, calls } = setUp({
      overrides: { listLeftoverIssues: () => [] },
    });

    const body = await bodyOf(useCases, "decide_leftover_issue", {
      id: 12,
      action: "close",
      digest: OLD_DIGEST,
    });

    expect([body, calls]).toMatchObject([
      { reason: "issue_not_decidable" },
      [],
    ]);
  });

  test("succeeds for an item that left the list by the same choice", async () => {
    const { useCases } = setUp({
      overrides: {
        listLeftoverIssues: () => [],
        isAlreadyDone: () => true,
      },
    });

    const result = await call(useCases, "decide_leftover_issue", {
      id: 12,
      action: "keep",
      digest: OLD_DIGEST,
    });

    expect(result?.structuredContent).toEqual({ ok: true });
  });

  test("asks whether this choice was made", async () => {
    const { useCases, done } = setUp({
      overrides: { listLeftoverIssues: () => [] },
    });

    await call(useCases, "decide_leftover_issue", {
      id: 12,
      action: "keep",
      digest: OLD_DIGEST,
    });

    expect(done).toEqual([{ kind: "decide_leftover_issue", action: "keep" }]);
  });

  test("refuses with the reason of the use case", async () => {
    const { useCases } = setUp({
      overrides: {
        decideLeftoverIssue: () => ({
          ok: false,
          reason: "issue_in_other_repository",
        }),
      },
    });

    expect(
      await bodyOf(useCases, "decide_leftover_issue", await read(useCases)),
    ).toMatchObject({ reason: "issue_in_other_repository" });
  });

  test("answers not found for an item that does not exist", async () => {
    const { useCases } = setUp();

    expect(
      await bodyOf(useCases, "decide_leftover_issue", {
        id: 99,
        action: "close",
        digest: OLD_DIGEST,
      }),
    ).toEqual({ error: "Not Found" });
  });

  test("answers not found for an ID that no item has", async () => {
    const { useCases } = setUp({
      overrides: { getWorkItem: () => undefined },
    });

    expect(
      await bodyOf(useCases, "decide_leftover_issue", {
        id: ID,
        action: "close",
        digest: OLD_DIGEST,
      }),
    ).toEqual({ error: "Not Found" });
  });
});
