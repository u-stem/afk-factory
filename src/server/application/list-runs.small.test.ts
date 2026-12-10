import { describe, expect, test } from "bun:test";

import { createListRuns } from "@/server/application/list-runs";
import type { RecordedPost } from "@/server/application/ports/reply-post-store";
import type { Run } from "@/server/application/ports/run-repository";
import type {
  ChangeRequest,
  NoCommitEnding,
} from "@/server/domain/change-request";
import type { ReplyPost } from "@/server/domain/github-reply";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-03T09:00:00.000Z");

const RUN: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-12",
  startedAt: NOW,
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
  createdAt: NOW,
  updatedAt: NOW,
  position: 0,
  effectiveProductId: null,
};

// 修正の実行を始めた依頼。
const REQUEST: ChangeRequest = {
  id: "request-1",
  workItemId: "item-1",
  originRunId: "run-0",
  entries: [
    {
      id: "entry-1",
      kind: "screen",
      github: null,
      body: "Rename the helper.",
      reply: null,
    },
  ],
  requestedAt: NOW,
  runId: "run-1",
  withdrawnAt: null,
};

const POSTED: ReplyPost = {
  state: "posted",
  reason: null,
  attempts: 1,
  url: "https://github.com/acme/web/pull/7#discussion_r1",
  updatedAt: NOW,
};

function listRuns(
  closed: readonly string[] = [],
  requests: readonly ChangeRequest[] = [],
  endings: ReadonlyMap<string, NoCommitEnding> = new Map(),
  recorded: readonly RecordedPost[] = [],
) {
  return createListRuns({
    runs: {
      listByWorkItem: (workItemId) => (workItemId === "item-1" ? [RUN] : []),
      closedPullRequestRunIds: () => new Set(closed),
      noCommitEndings: () => endings,
    },
    changeRequests: { listStartedByWorkItem: () => requests },
    posts: { listByWorkItem: () => recorded },
    workItems: { findById: (id) => (id === "item-1" ? ITEM : undefined) },
  });
}

describe("createListRuns", () => {
  test("returns the runs of the work item", () => {
    expect(listRuns()("item-1")).toEqual([
      { ...RUN, prClosed: false, noCommitEnding: null, changeRequest: null },
    ]);
  });

  test("returns an empty list for a work item without runs", () => {
    const list = createListRuns({
      runs: {
        listByWorkItem: () => [],
        closedPullRequestRunIds: () => new Set(),
        noCommitEndings: () => new Map(),
      },
      changeRequests: { listStartedByWorkItem: () => [] },
      posts: { listByWorkItem: () => [] },
      workItems: { findById: () => ITEM },
    });

    expect(list("item-1")).toEqual([]);
  });

  test("returns undefined for a work item that is missing or deleted", () => {
    expect(listRuns()("item-2")).toBeUndefined();
  });

  test("says which runs had their pull request closed", () => {
    expect(listRuns(["run-1"])("item-1")?.map((run) => run.prClosed)).toEqual([
      true,
    ]);
  });

  test("says how a run ended without a commit", () => {
    expect(
      listRuns(
        [],
        [],
        new Map([["run-1", "request_answered"]]),
      )("item-1")?.map((run) => run.noCommitEnding),
    ).toEqual(["request_answered"]);
  });

  test("adds the request that started a revision run", () => {
    expect(
      listRuns([], [REQUEST])("item-1")?.map((run) => run.changeRequest),
    ).toEqual([
      {
        entries: REQUEST.entries,
        requestedAt: NOW,
        posts: new Map(),
        notice: null,
      },
    ]);
  });

  test("adds the post record of each entry of the request", () => {
    const recorded: RecordedPost[] = [
      { requestId: "request-1", entryId: "entry-1", post: POSTED },
      {
        requestId: "request-9",
        entryId: "entry-1",
        post: { ...POSTED, state: "held" },
      },
    ];

    expect(
      listRuns(
        [],
        [REQUEST],
        new Map(),
        recorded,
      )("item-1")?.map((run) => run.changeRequest?.posts.get("entry-1")?.state),
    ).toEqual(["posted"]);
  });

  test("adds the post record of the notice of the request", () => {
    const recorded: RecordedPost[] = [
      { requestId: "request-1", entryId: null, post: POSTED },
    ];

    expect(
      listRuns(
        [],
        [REQUEST],
        new Map(),
        recorded,
      )("item-1")?.map((run) => run.changeRequest?.notice),
    ).toEqual([POSTED]);
  });

  test("does not take the notice of another request", () => {
    const recorded: RecordedPost[] = [
      { requestId: "request-9", entryId: null, post: POSTED },
    ];

    expect(
      listRuns(
        [],
        [REQUEST],
        new Map(),
        recorded,
      )("item-1")?.map((run) => run.changeRequest?.notice),
    ).toEqual([null]);
  });

  test("leaves the request empty on a run that no request started", () => {
    const other: ChangeRequest = { ...REQUEST, runId: "run-9" };

    expect(
      listRuns([], [other])("item-1")?.map((run) => run.changeRequest),
    ).toEqual([null]);
  });

  test("ignores a request without a run", () => {
    const queued: ChangeRequest = { ...REQUEST, runId: null };

    expect(
      listRuns([], [queued])("item-1")?.map((run) => run.changeRequest),
    ).toEqual([null]);
  });
});
