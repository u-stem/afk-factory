import { describe, expect, test } from "bun:test";

import type { Run } from "@/server/application/ports/run-repository";
import type { WorkLogSource } from "@/server/application/ports/work-log-reader";
import { createReadWorkLog } from "@/server/application/read-work-log";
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
  closeReason: null,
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
  risk: null,
  targetSha: null,
  conflictHeadSha: null,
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
      claudeCodeVersion: "2.1.348",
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
  } = {},
) {
  // 展開は、`undefined` を明示した項目も上書きする。項目も実行もない場合を渡すため。
  const given = { item: ITEM, run: RUN, source: SOURCE, reads: [], ...options };
  return createReadWorkLog({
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
            claudeCodeVersion: "2.1.348",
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
});
