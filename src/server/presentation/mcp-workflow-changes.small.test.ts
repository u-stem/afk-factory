import { describe, expect, test } from "bun:test";

import { z } from "zod";

import type { RepeatableAction } from "@/server/application/is-mcp-action-done";
import type { ListedRun } from "@/server/application/list-runs";
import type {
  ReadWorkflowChanges,
  WorkflowFile,
} from "@/server/application/read-workflow-changes";
import { createListedRunFixture } from "@/server/application/run-fixture.test-support";
import { createMcp, type McpUseCases } from "@/server/presentation/mcp";
import {
  gateUseCases,
  WORK_ITEM_DETAIL,
} from "@/server/presentation/mcp.test-support";

const AT = new Date("2026-12-04T09:00:00.000Z");
const ID = WORK_ITEM_DETAIL.id;
const RUN_ID = "0192ce07-8c4f-7d66-afec-2482b5c9b021";
const HEAD = "b".repeat(40);
const OLD_DIGEST = "0".repeat(64);

const run = createListedRunFixture(AT);

const HELD: ListedRun = run({
  id: RUN_ID,
  result: "paused",
  pauseReason: "ci_files_changed",
  heldSha: HEAD,
});

const FILE: WorkflowFile = {
  path: ".github/workflows/ci.yml",
  change: "modified",
  kind: "file",
  modeChange: null,
  added: 1,
  deleted: 1,
  diff: "-on: push\n+on: pull_request\n",
  hiddenCharacters: 0,
  unread: null,
};

type Setup = {
  readonly status?: "paused" | "running";
  readonly held?: ListedRun;
  readonly files?: readonly WorkflowFile[];
  readonly omitted?: number;
  readonly overrides?: Partial<McpUseCases>;
};

// 番号 12 が指すタスクが、CI のファイルの変更で止まっていて、その承認を任せる設定を入にした入口。
function setUp({
  status = "paused",
  held = HELD,
  files = [FILE],
  omitted = 0,
  overrides = {},
}: Setup = {}) {
  const calls: unknown[][] = [];
  const done: RepeatableAction[] = [];
  const read: ReadWorkflowChanges = async () => ({
    ok: true,
    value: { head: HEAD, files, omitted },
  });
  const useCases = gateUseCases({
    workflowApprovalDelegated: () => true,
    getWorkItem: () => ({ ...WORK_ITEM_DETAIL, status }),
    listRuns: () => [held],
    readWorkflowChanges: read,
    approvePush: async (...call) => {
      calls.push(call);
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
  result: z.object({
    content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
    structuredContent: z.record(z.string(), z.unknown()).optional(),
    isError: z.boolean().optional(),
  }),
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
  args: Record<string, unknown>,
) {
  const answer = await rpc(useCases, "tools/call", { name, arguments: args });
  return reply.parse(answer).result;
}

// 失敗の理由。成功なら undefined。
async function reasonOf(
  useCases: McpUseCases,
  name: string,
  args: Record<string, unknown>,
): Promise<string | undefined> {
  const result = await call(useCases, name, args);
  if (result.isError !== true) return undefined;
  return z
    .object({ reason: z.string() })
    .parse(JSON.parse(result.content[0]?.text ?? "")).reason;
}

const read = async (useCases: McpUseCases) =>
  (await call(useCases, "get_waiting_workflow_changes", { id: 12 }))
    .structuredContent;

const digestOf = async (useCases: McpUseCases) =>
  z.object({ digest: z.string() }).parse(await read(useCases)).digest;

const approve = async (useCases: McpUseCases, digest?: string) =>
  reasonOf(useCases, "approve_workflow_changes", {
    id: 12,
    digest: digest ?? (await digestOf(useCases)),
  });

const toolList = z.object({
  result: z.object({
    tools: z.array(z.object({ name: z.string(), description: z.string() })),
  }),
});

async function tools(useCases: McpUseCases) {
  return toolList.parse(await rpc(useCases, "tools/list", {})).result.tools;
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

const TOOLS = ["get_waiting_workflow_changes", "approve_workflow_changes"];
const KEPT = { workflowApprovalDelegated: () => false };

describe("the tools of the approval of workflow changes", () => {
  test("are listed while the approval is delegated", async () => {
    expect(await toolNames(setUp().useCases)).toEqual(
      expect.arrayContaining(TOOLS),
    );
  });

  test.each(TOOLS)("do not list %s while it is kept", async (name) => {
    expect(await toolNames(setUp({ overrides: KEPT }).useCases)).not.toContain(
      name,
    );
  });

  test.each([
    [true, "its push approved with approve_workflow_changes"],
    [false, "changes CI files is approved only by the user on the screen"],
  ])(
    "tell in the instructions who approves a push of CI files: %p",
    async (delegated, words) => {
      expect(
        await instructions({
          workflowApprovalDelegated: () => delegated,
        }),
      ).toContain(words);
    },
  );

  test.each([
    [true, "with approve_workflow_changes"],
    [false, "needs the user's approval on the screen"],
  ])(
    "tell on resume_work_item who can approve: %p",
    async (delegated, words) => {
      const { useCases } = setUp({
        overrides: { workflowApprovalDelegated: () => delegated },
      });

      expect(await descriptionOf(useCases, "resume_work_item")).toContain(
        words,
      );
    },
  );
});

describe("get_waiting_workflow_changes", () => {
  test("returns the changes of the held run with a digest", async () => {
    expect(await read(setUp().useCases)).toEqual({
      runId: RUN_ID,
      head: HEAD,
      files: [FILE],
      omitted: 0,
      approvable: true,
      digest: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  });

  test.each<[string, Setup]>([
    ["a file could not be read", { files: [{ ...FILE, unread: "binary" }] }],
    ["files are left out", { omitted: 1 }],
  ])("says that it cannot be approved here when %s", async (_case, setup) => {
    expect(await read(setUp(setup).useCases)).toMatchObject({
      approvable: false,
    });
  });

  test.each<[string, Setup]>([
    ["the item is not paused", { status: "running" }],
    [
      "the run did not stop for CI files",
      { held: { ...HELD, pauseReason: "user" } },
    ],
    ["the run is not paused", { held: { ...HELD, result: "failed" } }],
    ["the push was allowed", { held: { ...HELD, resumeRequestedAt: AT } }],
    [
      "the run moved while it was read",
      {
        overrides: {
          readWorkflowChanges: async () => ({ ok: false, reason: "conflict" }),
        },
      },
    ],
  ])("fails with not_waiting when %s", async (_case, setup) => {
    const { useCases } = setUp(setup);

    expect(
      await reasonOf(useCases, "get_waiting_workflow_changes", { id: 12 }),
    ).toBe("not_waiting");
  });

  test.each<[string, Partial<McpUseCases>]>([
    ["the item is gone", { getWorkItem: () => undefined }],
    [
      "the run is gone while it was read",
      {
        readWorkflowChanges: async () => ({ ok: false, reason: "not_found" }),
      },
    ],
  ])("is not found when %s", async (_case, overrides) => {
    const { useCases } = setUp({ overrides });

    const result = await call(useCases, "get_waiting_workflow_changes", {
      id: 12,
    });

    expect(result.content[0]?.text).toBe('{"error":"Not Found"}');
  });
});

describe("approve_workflow_changes", () => {
  test("allows the held commit with the MCP entry", async () => {
    const { useCases, calls } = setUp();

    await approve(useCases);

    expect(calls).toEqual([[ID, RUN_ID, { head: HEAD, entry: "mcp" }]]);
  });

  test.each<[string, Setup, string]>([
    ["the digest is old", {}, "result_unread"],
    ["the item does not wait", { status: "running" }, "not_waiting"],
  ])("does not approve when %s", async (_case, setup, reason) => {
    const { useCases, calls } = setUp(setup);

    expect([await approve(useCases, OLD_DIGEST), calls]).toEqual([reason, []]);
  });

  test.each<[string, Setup]>([
    ["a file is not listed", { omitted: 1 }],
    [
      "a file has no diff",
      { files: [FILE, { ...FILE, diff: null, unread: "binary" }] },
    ],
    ["there is no file to read", { files: [] }],
    [
      "a character cannot be seen",
      { files: [{ ...FILE, hiddenCharacters: 1 }] },
    ],
  ])("does not approve when %s", async (_case, setup) => {
    const { useCases, calls } = setUp(setup);

    expect([await approve(useCases), calls]).toEqual([
      "not_approvable_here",
      [],
    ]);
  });

  test("refuses an input with an unknown field", async () => {
    const { useCases, calls } = setUp();

    await call(useCases, "approve_workflow_changes", {
      id: 12,
      digest: await digestOf(useCases),
      force: true,
    });

    expect(calls).toEqual([]);
  });

  test("succeeds again for what this entry allowed", async () => {
    const { useCases } = setUp({
      held: { ...HELD, resumeRequestedAt: AT },
      overrides: { isAlreadyDone: () => true },
    });

    expect(await approve(useCases, OLD_DIGEST)).toBeUndefined();
  });

  test("asks whether this approval was done", async () => {
    const { useCases, done } = setUp({ status: "running" });

    await approve(useCases, OLD_DIGEST);

    expect(done).toEqual([{ kind: "approve_workflow_changes" }]);
  });

  test("says that the work folder is gone when nothing else explains the refusal", async () => {
    const { useCases } = setUp({
      overrides: {
        approvePush: async () => ({ ok: false, reason: "conflict" }),
      },
    });

    expect(await approve(useCases)).toBe("worktree_missing");
  });

  test("gives the reason that holds now when the item moved", async () => {
    let status: "paused" | "running" = "paused";
    const { useCases } = setUp({
      overrides: {
        getWorkItem: () => ({ ...WORK_ITEM_DETAIL, status }),
        approvePush: async () => {
          status = "running";
          return { ok: false, reason: "conflict" };
        },
      },
    });

    expect(await approve(useCases)).toBe("not_waiting");
  });

  test.each<[string, () => Partial<McpUseCases>]>([
    [
      "the approval finds no run",
      () => ({
        approvePush: async () => ({ ok: false, reason: "not_found" }),
      }),
    ],
    [
      "the item is deleted while it is judged again",
      () => {
        let gone = false;
        return {
          getWorkItem: () =>
            gone ? undefined : { ...WORK_ITEM_DETAIL, status: "paused" },
          approvePush: async () => {
            gone = true;
            return { ok: false, reason: "conflict" };
          },
        };
      },
    ],
  ])("is not found when %s", async (_case, overrides) => {
    const { useCases } = setUp({ overrides: overrides() });

    const result = await call(useCases, "approve_workflow_changes", {
      id: 12,
      digest: await digestOf(useCases),
    });

    expect(result.content[0]?.text).toBe('{"error":"Not Found"}');
  });

  test("is not found for an item that is gone", async () => {
    const { useCases } = setUp({ overrides: { getWorkItem: () => undefined } });

    const result = await call(useCases, "approve_workflow_changes", {
      id: 12,
      digest: OLD_DIGEST,
    });

    expect(result.content[0]?.text).toBe('{"error":"Not Found"}');
  });
});
