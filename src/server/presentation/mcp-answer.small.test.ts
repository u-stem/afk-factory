import { describe, expect, test } from "bun:test";

import { z } from "zod";

import type { WorkItemDetail } from "@/server/application/get-work-item";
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
const ID = "0192ce07-8c4f-7d66-afec-2482b5c9b03c";
const RUN_ID = "0192ce07-8c4f-7d66-afec-2482b5c9b021";
const STOP_ID = "0192ce07-8c4f-7d66-afec-2482b5c9b022";

const REPORT: InvestigationReport = {
  overview: "What the cache does.",
  conclusion: "The cache is stale.",
  confidence: "medium",
  confidenceReason: "I read the code.",
  findings: [{ title: "Old", body: "It is old.", references: ["src/a.ts:1"] }],
  scope: ["src"],
  unverified: ["Production"],
  nextSteps: ["Refresh"],
  unstructured: false,
  truncated: false,
};

const REVIEW: ReviewReport = {
  outcome: "reviewed",
  stopReason: null,
  summary: "One problem.",
  findings: [
    {
      path: "src/a.ts",
      line: 3,
      label: "must",
      depth: "traced",
      aspect: null,
      title: "Breaks",
      body: "It breaks.",
      checked: ["Read the caller"],
    },
  ],
  unverified: [],
  checked: [],
  ciFailed: false,
  aspects: null,
  headSha: "a".repeat(40),
  mode: "read_only",
  executed: false,
  ranPrCode: null,
  previous: null,
  unstructured: false,
  truncated: false,
};

const run = createListedRunFixture(AT);

const STOP: NonNullable<WorkItemDetail["inputRequest"]> = {
  id: STOP_ID,
  workItemId: ID,
  runId: RUN_ID,
  failureKind: "checks_failed",
  facts: null,
  factsUnreadable: false,
  brief: null,
  agentMessage: "Which one?",
  agentMessageTruncated: false,
  askedAt: AT,
  note: null,
  answeredAt: null,
  answeredEntry: null,
  continuationRunId: null,
  closedAt: null,
  state: "unanswered",
  completable: true,
  stopKind: "decide",
};

const ISSUE: NonNullable<WorkItemDetail["issue"]> = {
  repository: "acme/web",
  number: 7,
  url: "https://github.com/acme/web/issues/7",
  changes: {
    bodyEditedAt: null,
    newComments: 2,
    latestAt: new Date("2026-12-04T10:00:00.000Z"),
  },
};

type Setup = {
  readonly detail?: Partial<WorkItemDetail>;
  readonly runs?: readonly ListedRun[];
  readonly overrides?: Partial<McpUseCases>;
};

// 番号 12 が指すタスクを持ち、任せる設定を入にした入口。書き込みは、呼ばれたことを `calls` に残す。
function setUp({ detail = {}, runs = [], overrides = {} }: Setup = {}) {
  const calls: unknown[] = [];
  const useCases = gateUseCases({
    resultAnswersDelegated: () => true,
    getWorkItem: () => ({ ...WORK_ITEM_DETAIL, ...detail }),
    listRuns: () => runs,
    confirmWorkItem: (id, input) => {
      calls.push(["confirm", id, input]);
      return { ok: true };
    },
    continueWorkItem: async (id, input) => {
      calls.push(["continue", id, input]);
      return { ok: true };
    },
    completeNoChange: async (id, input) => {
      calls.push(["complete", id, input]);
      return { ok: true };
    },
    acknowledgeIssueChanges: (id, input) => {
      calls.push(["acknowledge", id, input]);
      return { ok: true };
    },
    isAlreadyDone: () => false,
    ...overrides,
  });
  return { useCases, calls };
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

async function call(
  useCases: McpUseCases,
  name: string,
  args: Record<string, unknown> = {},
) {
  const response = await createMcp(useCases).request("/mcp", {
    method: "POST",
    headers: {
      Host: "127.0.0.1:23500",
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: { id: 12, ...args } },
    }),
  });
  return reply.parse(await response.json()).result;
}

// 失敗の本文の理由。
async function reasonOf(
  useCases: McpUseCases,
  name: string,
  args?: Record<string, unknown>,
): Promise<unknown> {
  const result = await call(useCases, name, args);
  return JSON.parse(result?.content[0]?.text ?? "{}").reason;
}

const waited = async (useCases: McpUseCases) =>
  (await call(useCases, "get_waiting_result"))?.structuredContent;

const digestOf = async (useCases: McpUseCases) =>
  z
    .object({ result: z.object({ digest: z.string() }) })
    .parse(await waited(useCases)).result.digest;

const reported = (kind: WorkItemDetail["kind"], report: Partial<ListedRun>) =>
  setUp({
    detail: { kind, status: "reported", confirmRunId: RUN_ID },
    runs: [run({ id: RUN_ID, result: "succeeded", ...report })],
  });

describe("get_waiting_result", () => {
  test("returns the whole report of an investigation", async () => {
    const { useCases } = reported("investigation", { report: REPORT });

    expect(await waited(useCases)).toMatchObject({
      result: { runId: RUN_ID, kind: "investigation", investigation: REPORT },
      input: null,
      issueChanges: null,
    });
  });

  test("returns the whole report of a review, with its findings", async () => {
    const { useCases } = reported("review", { reviewReport: REVIEW });

    expect(await waited(useCases)).toMatchObject({
      result: { kind: "review", review: REVIEW, investigation: null },
    });
  });

  test.each([
    ["failed", "ci_failed"],
    ["failed_unwatched", "ci_failed"],
    ["pending", "ci_pending"],
  ] as const)(
    "returns the problem of the CI after the merge (%s)",
    async (postMerge, problem) => {
      const { useCases } = setUp({
        detail: {
          kind: "feature",
          status: "merge_checking",
          confirmRunId: RUN_ID,
          postMerge,
        },
        runs: [run({ id: RUN_ID, result: "succeeded", prNumber: 31 })],
      });

      expect(await waited(useCases)).toMatchObject({
        result: { kind: "post_merge", problem, prNumber: 31 },
      });
    },
  );

  test("changes the digest when the report changed", async () => {
    const before = reported("investigation", { report: REPORT });
    const after = reported("investigation", {
      report: { ...REPORT, conclusion: "The cache is fine." },
    });

    expect(await digestOf(after.useCases)).not.toBe(
      await digestOf(before.useCases),
    );
  });

  test("returns the stop that waits for an answer", async () => {
    const { useCases } = setUp({
      detail: { status: "awaiting_input", inputRequest: STOP },
    });

    expect(await waited(useCases)).toEqual({
      result: null,
      input: {
        inputRequestId: STOP_ID,
        stopKind: "decide",
        failureKind: "checks_failed",
        agentMessage: "Which one?",
        agentMessageTruncated: false,
        facts: null,
        askedAt: "2026-12-04T09:00:00.000Z",
        completable: true,
      },
      issueChanges: null,
    });
  });

  test("returns the changes of the original Issue", async () => {
    const { useCases } = setUp({ detail: { issue: ISSUE } });

    expect(await waited(useCases)).toMatchObject({
      issueChanges: {
        latestAt: "2026-12-04T10:00:00.000Z",
        bodyEditedAt: null,
        newComments: 2,
        repository: "acme/web",
        number: 7,
      },
    });
  });

  test("returns when the body of the Issue was edited", async () => {
    const { useCases } = setUp({
      detail: {
        issue: {
          ...ISSUE,
          changes: { bodyEditedAt: AT, newComments: 0, latestAt: AT },
        },
      },
    });

    expect(await waited(useCases)).toMatchObject({
      issueChanges: { bodyEditedAt: "2026-12-04T09:00:00.000Z" },
    });
  });

  test.each<[string, Partial<WorkItemDetail>]>([
    ["nothing waits", {}],
    [
      "the stop was answered",
      {
        status: "awaiting_input",
        inputRequest: { ...STOP, state: "queued" },
      },
    ],
    ["the Issue has no change", { issue: { ...ISSUE, changes: null } }],
  ])("refuses when %s", async (_case, detail) => {
    const { useCases } = setUp({ detail });

    expect(await reasonOf(useCases, "get_waiting_result")).toBe("not_waiting");
  });

  test.each<[string, Partial<McpUseCases>]>([
    ["the item is gone", { getWorkItem: () => undefined }],
    ["the runs are gone", { listRuns: () => undefined }],
  ])("tells that nothing is found when %s", async (_case, overrides) => {
    const { useCases } = setUp({ overrides });

    expect((await call(useCases, "get_waiting_result"))?.content[0]?.text).toBe(
      '{"error":"Not Found"}',
    );
  });
});

describe("confirm_result", () => {
  async function confirmation() {
    const world = reported("investigation", { report: REPORT });
    const digest = await digestOf(world.useCases);
    return { ...world, args: { runId: RUN_ID, digest } };
  }

  test("confirms the run as the MCP entry", async () => {
    const { useCases, calls, args } = await confirmation();

    await call(useCases, "confirm_result", args);

    expect(calls).toEqual([["confirm", ID, { runId: RUN_ID, entry: "mcp" }]]);
  });

  test.each([
    ["the run is another", { runId: STOP_ID }, "run_changed"],
    ["the digest is of another version", {}, "result_unread"],
  ])("refuses without writing when %s", async (_case, args, reason) => {
    const { useCases, calls } = reported("investigation", { report: REPORT });

    expect([
      await reasonOf(useCases, "confirm_result", {
        runId: RUN_ID,
        digest: "0".repeat(64),
        ...args,
      }),
      calls,
    ]).toEqual([reason, []]);
  });

  test("refuses without writing when nothing waits to be confirmed", async () => {
    const { useCases, calls } = setUp();

    expect([
      await reasonOf(useCases, "confirm_result", {
        runId: RUN_ID,
        digest: "0".repeat(64),
      }),
      calls,
    ]).toEqual(["not_confirmable", []]);
  });

  test("tells that nothing is found for an item that is gone", async () => {
    const { useCases } = setUp({
      overrides: { getWorkItem: () => undefined },
    });

    expect(
      (
        await call(useCases, "confirm_result", {
          runId: RUN_ID,
          digest: "0".repeat(64),
        })
      )?.isError,
    ).toBe(true);
  });

  test.each([
    ["without a digest", { runId: RUN_ID }],
    [
      "with a field that it does not know",
      { runId: RUN_ID, digest: "0".repeat(64), note: "x" },
    ],
  ])("refuses a call %s", async (_case, args) => {
    const { useCases, calls } = setUp();

    await call(useCases, "confirm_result", args);

    expect(calls).toEqual([]);
  });
});

describe("continue_work_item", () => {
  const ARGS = { inputRequestId: STOP_ID, note: "Use B." };

  test("sends the note as the MCP entry", async () => {
    const { useCases, calls } = setUp();

    await call(useCases, "continue_work_item", ARGS);

    expect(calls).toEqual([["continue", ID, { ...ARGS, entry: "mcp" }]]);
  });

  test("returns the errors of a note that is too long", async () => {
    const errors = [{ field: "note", code: "too_long", max: 1 }] as const;
    const { useCases } = setUp({
      overrides: {
        continueWorkItem: async () => ({
          ok: false,
          reason: "invalid",
          errors,
        }),
      },
    });

    expect(
      (await call(useCases, "continue_work_item", ARGS))?.content[0]?.text,
    ).toBe(JSON.stringify({ errors }));
  });

  test("asks whether the same answer was given already when it is refused", async () => {
    const asked: unknown[] = [];
    const { useCases } = setUp({
      overrides: {
        continueWorkItem: async () => ({
          ok: false,
          reason: "not_continuable",
        }),
        isAlreadyDone: (action) => {
          asked.push(action);
          return true;
        },
      },
    });

    await call(useCases, "continue_work_item", ARGS);

    expect(asked).toEqual([{ kind: "continue", ...ARGS }]);
  });

  test("refuses a call without a note", async () => {
    const { useCases, calls } = setUp();

    await call(useCases, "continue_work_item", { inputRequestId: STOP_ID });

    expect(calls).toEqual([]);
  });
});

describe("complete_without_change", () => {
  const ARGS = { inputRequestId: STOP_ID, closeIssue: true };

  test("completes as the MCP entry with the choice for the Issue", async () => {
    const { useCases, calls } = setUp();

    await call(useCases, "complete_without_change", ARGS);

    expect(calls).toEqual([["complete", ID, { ...ARGS, entry: "mcp" }]]);
  });

  test("passes on the refusal of the use case", async () => {
    const { useCases } = setUp({
      overrides: {
        completeNoChange: async () => ({ ok: false, reason: "work_changed" }),
      },
    });

    expect(await reasonOf(useCases, "complete_without_change", ARGS)).toBe(
      "work_changed",
    );
  });

  test("refuses a call without the choice for the Issue", async () => {
    const { useCases, calls } = setUp();

    await call(useCases, "complete_without_change", {
      inputRequestId: STOP_ID,
    });

    expect(calls).toEqual([]);
  });
});

describe("confirm_issue_changes", () => {
  const LATEST = "2026-12-04T10:00:00.000Z";
  const withChanges = () => setUp({ detail: { issue: ISSUE } });

  test("marks the changes as seen up to the time that was read", async () => {
    const { useCases, calls } = withChanges();

    await call(useCases, "confirm_issue_changes", { latestAt: LATEST });

    expect(calls).toEqual([["acknowledge", ID, { seenAt: new Date(LATEST) }]]);
  });

  test("refuses a time later than the latest change that can be read", async () => {
    const { useCases } = withChanges();

    expect(
      await reasonOf(useCases, "confirm_issue_changes", {
        latestAt: "2030-01-01T00:00:00.000Z",
      }),
    ).toBe("result_unread");
  });

  test("succeeds without writing when there is no notice", async () => {
    const { useCases, calls } = setUp();

    const result = await call(useCases, "confirm_issue_changes", {
      latestAt: LATEST,
    });

    expect([result?.structuredContent, calls]).toEqual([{ ok: true }, []]);
  });

  test("tells that nothing is found for an item that is gone", async () => {
    const { useCases } = setUp({
      overrides: { getWorkItem: () => undefined },
    });

    expect(
      (await call(useCases, "confirm_issue_changes", { latestAt: LATEST }))
        ?.isError,
    ).toBe(true);
  });
});

describe("the words for the caller", () => {
  const listed = z.object({
    result: z.object({
      tools: z.array(z.object({ name: z.string(), description: z.string() })),
    }),
  });

  async function descriptionOf(answering: boolean, name: string) {
    const response = await createMcp(
      gateUseCases({ resultAnswersDelegated: () => answering }),
    ).request("/mcp", {
      method: "POST",
      headers: {
        Host: "127.0.0.1:23500",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const { tools } = listed.parse(await response.json()).result;
    return tools.find((tool) => tool.name === name)?.description;
  }

  test.each([
    ["get_work_item", true, "with get_waiting_result"],
    ["get_work_item", false, "the user can read them on the screen"],
    ["add_work_item", true, "with get_waiting_result and confirm_result"],
    ["add_work_item", false, "the result text is never returned by any tool"],
    ["retry_work_item", true, "a retry throws it away"],
    ["retry_work_item", false, "and an item that waits for input"],
    ["resume_work_item", true, "continue_work_item"],
    ["resume_work_item", false, "on the screen or with the CLI"],
    ["cancel_work_item", true, "read it with get_waiting_result first"],
    ["cancel_work_item", false, "only the user can cancel it"],
  ] as const)(
    "says in %s what holds while answering is %p",
    async (name, answering, words) => {
      expect(await descriptionOf(answering, name)).toContain(words);
    },
  );
});
