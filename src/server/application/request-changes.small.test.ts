import { describe, expect, test } from "bun:test";

import type { NewChangeRequest } from "@/server/application/ports/change-request-repository";
import type { InReviewRun } from "@/server/application/ports/run-repository";
import { createRequestChanges } from "@/server/application/request-changes";
import type { ChangeRequest } from "@/server/domain/change-request";
import {
  DESCRIPTION_MAX_LENGTH,
  type WorkItem,
  type WorkItemKind,
  type WorkItemStatus,
} from "@/server/domain/work-item";

const NOW = new Date("2026-12-05T09:00:00.000Z");

function item(
  status: WorkItemStatus,
  kind: WorkItemKind = "feature",
): WorkItem {
  return {
    id: "item-1",
    source: "ui",
    number: 12,
    title: "Add search",
    kind,
    description: "",
    productId: null,
    repository: null,
    status,
    createdAt: NOW,
    updatedAt: NOW,
    position: 0,
    effectiveProductId: null,
  };
}

function run(id: string, workItemId: string): InReviewRun {
  return {
    id,
    workItemId,
    attempt: 1,
    repository: "acme/web",
    branch: `feature/afk-${id}`,
    startedAt: NOW,
    startSha: "a".repeat(40),
    phase: "publishing",
    fixCount: 0,
    result: "succeeded",
    failureKind: null,
    failureDetail: null,
    failedCheck: null,
    finishedAt: NOW,
    activeMs: 1000,
    costUsd: 1,
    sessionId: "session-1",
    prNumber: 7,
    prUrl: "https://github.com/acme/web/pull/7",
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
    baseSha: null,
    pushedSha: null,
    workItemKind: "feature",
  };
}

const QUEUED: ChangeRequest = {
  id: "req-0",
  workItemId: "item-1",
  originRunId: "run-1",
  entries: [
    {
      id: "entry-0",
      kind: "screen",
      github: null,
      body: "Earlier request",
      reply: null,
    },
  ],
  requestedAt: NOW,
  runId: null,
  withdrawnAt: null,
};

type Options = {
  /** null なら項目がない。 */
  readonly stored?: WorkItem | null;
  readonly inReview?: readonly InReviewRun[];
  readonly queued?: ChangeRequest;
};

// `added` に、追加の呼び出しを記録する。
function setup(options: Options = {}) {
  const { stored = item("in_review"), inReview = [run("run-1", "item-1")] } =
    options;
  const added: NewChangeRequest[] = [];
  const ids = ["req-1", "entry-1"];
  const nudges = { count: 0 };
  const requestChanges = createRequestChanges({
    workItems: {
      findById: (id) => (stored?.id === id ? stored : undefined),
    },
    runs: { listInReview: () => inReview },
    changeRequests: {
      add: (request) => {
        added.push(request);
      },
      findQueued: () => options.queued,
    },
    clock: { now: () => NOW },
    // 依頼の ID を先に、中身の ID を次に作る。
    idGenerator: { generate: () => ids.shift() ?? "unexpected" },
    onMayStart: () => {
      nudges.count += 1;
    },
  });
  return { requestChanges, added, nudges };
}

describe("createRequestChanges", () => {
  test("returns ok when it queued the request", () => {
    expect(setup().requestChanges("item-1", { content: "Fix it" })).toEqual({
      ok: true,
    });
  });

  test("asks the start check to run once after it queued the request", () => {
    const { requestChanges, nudges } = setup();

    requestChanges("item-1", { content: "Fix it" });

    expect(nudges.count).toBe(1);
  });

  test.each<[string, Options, string]>([
    ["an invalid request", {}, "  "],
    ["a missing item", { stored: null }, "Fix it"],
    ["an item that is not in review", { stored: item("running") }, "Fix it"],
    ["a request that is already queued", { queued: QUEUED }, "Fix it"],
  ])(
    "does not ask the start check to run for %s",
    (_case, options, content) => {
      const { requestChanges, nudges } = setup(options);

      requestChanges("item-1", { content });

      expect(nudges.count).toBe(0);
    },
  );

  test("adds a request with one screen entry to the run that created the pull request", () => {
    const { requestChanges, added } = setup();

    requestChanges("item-1", { content: "Fix it" });

    expect(added).toEqual([
      {
        id: "req-1",
        workItemId: "item-1",
        originRunId: "run-1",
        entries: [
          { id: "entry-1", kind: "screen", github: null, body: "Fix it" },
        ],
        requestedAt: NOW,
      },
    ]);
  });

  test("adds the content without the surrounding whitespace", () => {
    const { requestChanges, added } = setup();

    requestChanges("item-1", { content: "  Fix it\n" });

    expect(added[0]?.entries[0]?.body).toBe("Fix it");
  });

  test("uses the latest run of the item, as the sync of pull requests does", () => {
    const { requestChanges, added } = setup({
      inReview: [
        run("run-other", "item-2"),
        run("run-new", "item-1"),
        run("run-old", "item-1"),
      ],
    });

    requestChanges("item-1", { content: "Fix it" });

    expect(added[0]?.originRunId).toBe("run-new");
  });

  test("returns not_found when the item does not exist", () => {
    expect(
      setup({ stored: null }).requestChanges("item-1", { content: "Fix it" }),
    ).toEqual({ ok: false, reason: "not_found" });
  });

  test("returns the errors of the content", () => {
    expect(setup().requestChanges("item-1", { content: "  " })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "content", code: "required" }],
    });
  });

  test("returns the too_long error with the limit of a description", () => {
    const content = "a".repeat(DESCRIPTION_MAX_LENGTH + 1);

    expect(setup().requestChanges("item-1", { content })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [
        { field: "content", code: "too_long", max: DESCRIPTION_MAX_LENGTH },
      ],
    });
  });

  test("adds nothing when the content is invalid", () => {
    const { requestChanges, added } = setup();

    requestChanges("item-1", { content: "" });

    expect(added).toEqual([]);
  });

  test("returns not_change_requestable for an item that is not in review", () => {
    expect(
      setup({ stored: item("running") }).requestChanges("item-1", {
        content: "Fix it",
      }),
    ).toEqual({ ok: false, reason: "not_change_requestable" });
  });

  test("returns setup_not_change_requestable for an item of the setup kind", () => {
    expect(
      setup({ stored: item("in_review", "setup") }).requestChanges("item-1", {
        content: "Fix it",
      }),
    ).toEqual({ ok: false, reason: "setup_not_change_requestable" });
  });

  test("returns change_request_queued when a request is already queued", () => {
    expect(
      setup({ queued: QUEUED }).requestChanges("item-1", {
        content: "Fix it",
      }),
    ).toEqual({ ok: false, reason: "change_request_queued" });
  });

  test("adds nothing when the item cannot receive a request", () => {
    const { requestChanges, added } = setup({ queued: QUEUED });

    requestChanges("item-1", { content: "Fix it" });

    expect(added).toEqual([]);
  });

  test("returns not_change_requestable when no run created the pull request", () => {
    expect(
      setup({ inReview: [run("run-2", "item-2")] }).requestChanges("item-1", {
        content: "Fix it",
      }),
    ).toEqual({ ok: false, reason: "not_change_requestable" });
  });
});
