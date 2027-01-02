import { describe, expect, test } from "bun:test";

import type { AgentApiCallRepository } from "@/server/application/ports/agent-api-call-repository";
import type { Run } from "@/server/application/ports/run-repository";
import type { WorkLogSource } from "@/server/application/ports/work-log-reader";
import { createReadWorkLog } from "@/server/application/read-work-log";
import type { AgentApiCall } from "@/server/domain/agent-telemetry";
import type { WorkItem } from "@/server/domain/work-item";

const AT = new Date("2026-12-03T09:00:00.000Z");

const RUN: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-12",
  startedAt: AT,
  startSha: null,
  phase: "preparing",
  fixCount: 0,
  result: "running",
  failureKind: null,
  failureDetail: null,
  failedCheck: null,
  finishedAt: null,
  activeMs: 0,
  costUsd: 0,
  sessionId: null,
  prNumber: null,
  prUrl: null,
  extensions: null,
  pauseReason: null,
  pausedAt: null,
  resumeAt: null,
  resumeRequestedAt: null,
  pausedMs: 0,
  defaultBranch: null,
  heldSha: null,
  heldAt: null,
  pushAllowedSha: null,
  pushAllowedAt: null,
  pushAllowedEntry: null,
  closeReason: null,
  closeEntry: null,
  humanCommitCount: null,
  originRunId: null,
  continuesRunId: null,
  baseSha: null,
  pushedSha: null,
  report: null,
  reportUnreadable: false,
  reviewReport: null,
  reviewReportUnreadable: false,
  changeSummary: null,
  autoReviewReasons: null,
  targetSha: null,
  conflictHeadSha: null,
  placeKind: null,
};

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 12,
  title: "Add search",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
  status: "todo",
  createdAt: AT,
  updatedAt: AT,
  position: 0,
  effectiveProductId: null,
};

const SOURCE: WorkLogSource = {
  lines: [
    {
      kind: "launch",
      entryId: "0:0",
      at: null,
      label: null,
      marked: false,
      launchKey: null,
    },
    {
      kind: "text",
      entryId: "40:0",
      at: null,
      text: "Working.",
      nested: false,
    },
  ],
  headCut: true,
};

function readWorkLog(
  options: {
    readonly item?: WorkItem | undefined;
    readonly run?: Run | undefined;
    readonly source?: WorkLogSource;
    readonly reads?: string[];
    readonly calls?: Pick<AgentApiCallRepository, "listByRun">;
    readonly errors?: unknown[];
  } = {},
) {
  // 展開は、`undefined` を明示した項目も上書きする。タスクも実行もない場合を渡すため。
  const given = {
    item: ITEM,
    run: RUN,
    source: SOURCE,
    reads: [],
    calls: { listByRun: () => new Map<string, readonly AgentApiCall[]>() },
    errors: [],
    ...options,
  };
  return createReadWorkLog({
    calls: given.calls,
    logError: (_message, error) => {
      given.errors.push(error);
    },
    dirs: { runs: "/data/runs" },
    workItems: { findById: () => given.item },
    runs: { findById: () => given.run },
    logs: {
      read: async (runId) => {
        given.reads.push(runId);
        return given.source;
      },
    },
  });
}

describe("createReadWorkLog", () => {
  test("shapes the lines of the run into entries", async () => {
    expect(await readWorkLog()("item-1", "run-1")).toEqual({
      ok: true,
      value: {
        entries: [
          {
            kind: "launch",
            id: "0:0",
            at: null,
            label: null,
            calls: null,
          },
          {
            kind: "text",
            id: "40:0",
            at: null,
            text: "Working.",
            cut: false,
            nested: false,
          },
        ],
        headCut: true,
      },
    });
  });

  test.each([
    ["its own folder", RUN, "run-1"],
    [
      "the folder of the run that it continues",
      { ...RUN, continuesRunId: "run-0" },
      "run-0",
    ],
    [
      "the folder of the run that made the pull request",
      { ...RUN, originRunId: "run-0" },
      "run-0",
    ],
  ])(
    "shows the files of a run that worked in %s from the repository",
    async (_case, run, owner) => {
      const source: WorkLogSource = {
        lines: [
          {
            kind: "tool_use",
            entryId: "0:0",
            at: null,
            id: "t1",
            name: "Read",
            input: { file_path: `/data/runs/${owner}/worktree/src/a.ts` },
            parentId: null,
          },
        ],
        headCut: false,
      };

      expect(
        await readWorkLog({ run, source })("item-1", "run-1"),
      ).toMatchObject({
        value: { entries: [{ summary: { text: "src/a.ts", form: "path" } }] },
      });
    },
  );

  test("returns an empty log for a run that wrote nothing", async () => {
    const source: WorkLogSource = { lines: [], headCut: false };

    expect(await readWorkLog({ source })("item-1", "run-1")).toEqual({
      ok: true,
      value: { entries: [], headCut: false },
    });
  });

  test("reads the output of the run in the path", async () => {
    const reads: string[] = [];

    await readWorkLog({ reads })("item-1", "run-1");

    expect(reads).toEqual(["run-1"]);
  });

  test.each<[string, { item?: WorkItem | undefined; run?: Run | undefined }]>([
    ["no work item", { item: undefined }],
    ["no run", { run: undefined }],
    ["the run of another item", { run: { ...RUN, workItemId: "item-2" } }],
  ])("is not found for %s", async (_case, options) => {
    expect(await readWorkLog(options)("item-1", "run-1")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("does not read the file of a run that is not found", async () => {
    const reads: string[] = [];

    await readWorkLog({ run: undefined, reads })("item-1", "run-1");

    expect(reads).toEqual([]);
  });

  describe("the model calls of a launch", () => {
    const KEY = "00000000-0000-4000-8000-000000000001";
    const LINES: WorkLogSource["lines"] = [
      {
        kind: "launch",
        entryId: "0:0",
        at: null,
        label: "implementing",
        marked: true,
        launchKey: KEY,
      },
    ];
    const REQUEST: AgentApiCall = {
      kind: "request",
      sequence: 0,
      occurredAt: 0,
      model: null,
      querySource: null,
      effort: null,
      agentId: null,
      costUsdMicros: 1500,
      inputTokens: 10,
      outputTokens: 20,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      contextWindowSize: 200_000,
      durationMs: null,
      statusCode: null,
      errorType: null,
    };

    function entriesOf(
      result: Awaited<ReturnType<ReturnType<typeof readWorkLog>>>,
    ) {
      return result.ok ? result.value.entries : [];
    }

    test("attaches the summary of the calls with the key of the launch", async () => {
      const result = await readWorkLog({
        source: { lines: LINES, headCut: false },
        calls: { listByRun: () => new Map([[KEY, [REQUEST]]]) },
      })("item-1", "run-1");

      expect(entriesOf(result)).toMatchObject([
        { kind: "launch", calls: { requests: 1, costUsdMicros: 1500 } },
      ]);
    });

    test("does not publish the key of the launch", async () => {
      const result = await readWorkLog({
        source: { lines: LINES, headCut: false },
      })("item-1", "run-1");

      expect(entriesOf(result)).not.toHaveProperty("0.launchKey");
    });

    test("asks for the calls of the run in the path", async () => {
      const asked: string[] = [];

      await readWorkLog({
        source: { lines: LINES, headCut: false },
        calls: {
          listByRun: (runId) => {
            asked.push(runId);
            return new Map();
          },
        },
      })("item-1", "run-1");

      expect(asked).toEqual(["run-1"]);
    });

    test("leaves the summary null for a launch whose key has no call", async () => {
      const result = await readWorkLog({
        source: { lines: LINES, headCut: false },
        calls: { listByRun: () => new Map([["other-key", [REQUEST]]]) },
      })("item-1", "run-1");

      expect(entriesOf(result)).toMatchObject([{ calls: null }]);
    });

    test("leaves the summary null for a launch with no key", async () => {
      const result = await readWorkLog({
        source: {
          lines: LINES.map((line) =>
            line.kind === "launch" ? { ...line, launchKey: null } : line,
          ),
          headCut: false,
        },
        calls: { listByRun: () => new Map([[KEY, [REQUEST]]]) },
      })("item-1", "run-1");

      expect(entriesOf(result)).toMatchObject([{ calls: null }]);
    });

    test("still returns the work log when the calls cannot be read", async () => {
      const result = await readWorkLog({
        source: { lines: LINES, headCut: false },
        calls: {
          listByRun: () => {
            throw new Error("disk I/O error");
          },
        },
      })("item-1", "run-1");

      expect(entriesOf(result)).toMatchObject([
        { kind: "launch", label: "implementing", calls: null },
      ]);
    });

    test("logs the failure to read the calls", async () => {
      const errors: unknown[] = [];

      await readWorkLog({
        errors,
        source: { lines: LINES, headCut: false },
        calls: {
          listByRun: () => {
            throw new Error("disk I/O error");
          },
        },
      })("item-1", "run-1");

      expect(errors).toEqual([new Error("disk I/O error")]);
    });

    test("does not read the calls when no launch carries a key", async () => {
      const asked: string[] = [];

      await readWorkLog({
        calls: {
          listByRun: (runId) => {
            asked.push(runId);
            return new Map();
          },
        },
      })("item-1", "run-1");

      expect(asked).toEqual([]);
    });

    test("holds the launch key nowhere in the serialised work log", async () => {
      const result = await readWorkLog({
        source: { lines: LINES, headCut: false },
        calls: { listByRun: () => new Map([[KEY, [REQUEST]]]) },
      })("item-1", "run-1");

      expect(JSON.stringify(result).includes(KEY)).toBe(false);
    });

    test("gives two launches that carry the same key the same summary", async () => {
      const result = await readWorkLog({
        source: {
          lines: [
            ...LINES,
            ...LINES.map((line) =>
              line.kind === "launch" ? { ...line, entryId: "90:0" } : line,
            ),
          ],
          headCut: false,
        },
        calls: { listByRun: () => new Map([[KEY, [REQUEST]]]) },
      })("item-1", "run-1");

      expect(
        entriesOf(result).map(
          (entry) => "calls" in entry && entry.calls?.requests,
        ),
      ).toEqual([1, 1]);
    });

    test("does not read the calls of a run that is not found", async () => {
      const asked: string[] = [];

      await readWorkLog({
        run: undefined,
        calls: {
          listByRun: (runId) => {
            asked.push(runId);
            return new Map();
          },
        },
      })("item-1", "run-1");

      expect(asked).toEqual([]);
    });
  });
});
