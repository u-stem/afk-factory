import { describe, expect, test } from "bun:test";

import { marksOf } from "@/server/application/change-request-marks.test-support";
import type { NewChangeRequest } from "@/server/application/ports/change-request-repository";
import type {
  InReviewRun,
  Run,
} from "@/server/application/ports/run-repository";
import {
  createRequestChanges,
  createRequestMcpChanges,
} from "@/server/application/request-changes";
import type {
  ChangeRequest,
  ChangeRequestEntry,
  ChangeRequestEntryKind,
  NewChangeRequestEntry,
} from "@/server/domain/change-request";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { REQUEST_ENTRIES_MAX } from "@/server/domain/github-comment";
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
    extensionRepository: null,
    extensionSha: null,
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
    workItemKind: "feature",
  };
}

// GitHub の会話のコメントの中身。
function githubEntry(id: string): ChangeRequestEntry {
  return {
    id,
    kind: "issue_comment",
    github: {
      nodeId: `IC_${id}`,
      databaseId: 1,
      threadNodeId: null,
      path: null,
      line: null,
      originalLine: null,
      startLine: null,
      diffHunk: null,
      commitOid: null,
      outdated: false,
      inForeignThread: false,
      commentedAt: NOW,
    },
    body: `Body of ${id}`,
    reply: null,
  };
}

const FAILED_REQUEST: ChangeRequest = {
  id: "req-prev",
  workItemId: "item-1",
  originRunId: "run-1",
  entries: [
    {
      id: "typed",
      kind: "screen",
      github: null,
      body: "Typed",
      reply: null,
    },
    {
      id: "from-github",
      kind: "issue_comment",
      github: {
        nodeId: "IC_1",
        databaseId: 1,
        threadNodeId: null,
        path: null,
        line: null,
        originalLine: null,
        startLine: null,
        diffHunk: null,
        commitOid: null,
        outdated: false,
        inForeignThread: false,
        commentedAt: NOW,
      },
      body: "From GitHub",
      reply: null,
    },
  ],
  requestedAt: NOW,
  runId: "run-prev",
  withdrawnAt: null,
};

type Options = {
  /** null ならタスクがない。 */
  readonly stored?: WorkItem | null;
  readonly inReview?: readonly InReviewRun[];
  /** 並んでいる依頼があるか。あれば、中身を足す。 */
  readonly queued?: boolean;
  /** 並んでいる依頼を読んだ結果。`queued` と一緒に使う。省くと、読めない。 */
  readonly queuedRequest?: ChangeRequest;
  /** 並んでいる依頼の中身が、上限に達している。`queued` と一緒に使う。 */
  readonly full?: boolean;
  /** 実行を始めた依頼。新しい順。 */
  readonly started?: readonly ChangeRequest[];
  readonly findRun?: (id: string) => Run | undefined;
  /** 作る ID の並び。省くと、少ない数の ID。 */
  readonly ids?: readonly string[];
  /** MCP の入口のユースケースを、この回数の上限で作る。省くと、画面と CLI のユースケースを作る。 */
  readonly revisionLimit?: number;
};

// `added` に新しい依頼を、`appended` に足した中身を記録する。
function setup(options: Options = {}) {
  const { stored = item("in_review"), inReview = [run("run-1", "item-1")] } =
    options;
  const added: NewChangeRequest[] = [];
  const appended: NewChangeRequestEntry[][] = [];
  const maxima: number[] = [];
  // 中身の ID を先に、依頼の ID を次に作る。
  const ids = [
    ...(options.ids ?? ["entry-1", "req-1", "carried-1", "carried-2"]),
  ];
  const nudges = { count: 0 };
  const deps = {
    workItems: {
      findById: (id) => (stored?.id === id ? stored : undefined),
    },
    runs: {
      listInReview: () => inReview,
      findById: (id) => options.findRun?.(id),
      lastPushedSha: () => null,
    },
    changeRequests: {
      add: (request) => {
        added.push(request);
      },
      appendToQueued: (_workItemId, entries, maxEntries) => {
        maxima.push(maxEntries);
        if (options.queued !== true) return "none";
        if (options.full === true) return "full";
        appended.push([...entries]);
        return "appended";
      },
      findQueued: () => options.queuedRequest,
      // 並んでいる依頼も、保存先と同じに、印の先頭に並ぶ。
      listMarksByPullRequest: (_workItemId, originRunId) =>
        marksOf(
          [
            ...(options.queuedRequest ? [options.queuedRequest] : []),
            ...(options.started ?? []),
          ],
          originRunId,
        ),
      findByRunId: (runId) =>
        options.started?.find((started) => started.runId === runId),
    },
    clock: { now: () => NOW },
    idGenerator: { generate: () => ids.shift() ?? "unexpected" },
    onMayStart: () => {
      nudges.count += 1;
    },
  } satisfies Parameters<typeof createRequestChanges>[0];
  const { revisionLimit } = options;
  const requestChanges =
    revisionLimit === undefined
      ? createRequestChanges(deps)
      : createRequestMcpChanges({
          ...deps,
          settings: {
            get: () => ({
              ...DEFAULT_FACTORY_SETTINGS,
              automatedRevisionLimit: revisionLimit,
            }),
          },
        });
  return { requestChanges, added, appended, nudges, maxima };
}

describe("createRequestChanges", () => {
  test("returns ok when it queued the request", () => {
    expect(
      setup().requestChanges("item-1", { content: "Fix it", entry: "screen" }),
    ).toEqual({
      ok: true,
    });
  });

  test("asks the start check to run once after it queued the request", () => {
    const { requestChanges, nudges } = setup();

    requestChanges("item-1", { content: "Fix it", entry: "screen" });

    expect(nudges.count).toBe(1);
  });

  test.each<[string, Options, string]>([
    ["an invalid request", {}, "  "],
    ["a missing item", { stored: null }, "Fix it"],
    ["an item that is not in review", { stored: item("running") }, "Fix it"],
  ])(
    "does not ask the start check to run for %s",
    (_case, options, content) => {
      const { requestChanges, nudges } = setup(options);

      requestChanges("item-1", { content, entry: "screen" });

      expect(nudges.count).toBe(0);
    },
  );

  test("does not ask the start check to run when it only added to the queued request", () => {
    const { requestChanges, nudges } = setup({ queued: true });

    requestChanges("item-1", { content: "Fix it", entry: "screen" });

    expect(nudges.count).toBe(0);
  });

  test("adds a request with one screen entry to the run that created the pull request", () => {
    const { requestChanges, added } = setup();

    requestChanges("item-1", { content: "Fix it", entry: "screen" });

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

  test("adds the entry to the queued request instead of adding a request", () => {
    const { requestChanges, appended, added } = setup({ queued: true });

    requestChanges("item-1", { content: "Fix it", entry: "screen" });

    expect([appended, added]).toEqual([
      [[{ id: "entry-1", kind: "screen", github: null, body: "Fix it" }]],
      [],
    ]);
  });

  test("returns ok when it added to the queued request", () => {
    expect(
      setup({ queued: true }).requestChanges("item-1", {
        content: "Fix it",
        entry: "screen",
      }),
    ).toEqual({ ok: true });
  });

  test("adds the content without the surrounding whitespace", () => {
    const { requestChanges, added } = setup();

    requestChanges("item-1", { content: "  Fix it\n", entry: "screen" });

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

    requestChanges("item-1", { content: "Fix it", entry: "screen" });

    expect(added[0]?.originRunId).toBe("run-new");
  });

  test("returns not_found when the item does not exist", () => {
    expect(
      setup({ stored: null }).requestChanges("item-1", {
        content: "Fix it",
        entry: "screen",
      }),
    ).toEqual({ ok: false, reason: "not_found" });
  });

  test("returns the errors of the content", () => {
    expect(
      setup().requestChanges("item-1", { content: "  ", entry: "screen" }),
    ).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "content", code: "required" }],
    });
  });

  test("returns the too_long error with the limit of a description", () => {
    const content = "a".repeat(DESCRIPTION_MAX_LENGTH + 1);

    expect(
      setup().requestChanges("item-1", { content, entry: "screen" }),
    ).toEqual({
      ok: false,
      reason: "invalid",
      errors: [
        { field: "content", code: "too_long", max: DESCRIPTION_MAX_LENGTH },
      ],
    });
  });

  test("adds nothing when the content is invalid", () => {
    const { requestChanges, added } = setup();

    requestChanges("item-1", { content: "", entry: "screen" });

    expect(added).toEqual([]);
  });

  test("returns not_change_requestable for an item that is not in review", () => {
    expect(
      setup({ stored: item("running") }).requestChanges("item-1", {
        content: "Fix it",
        entry: "screen",
      }),
    ).toEqual({ ok: false, reason: "not_change_requestable" });
  });

  test("returns setup_not_change_requestable for an item of the setup kind", () => {
    expect(
      setup({ stored: item("in_review", "setup") }).requestChanges("item-1", {
        content: "Fix it",
        entry: "screen",
      }),
    ).toEqual({ ok: false, reason: "setup_not_change_requestable" });
  });

  test("adds nothing when the item cannot receive a request", () => {
    const { requestChanges, added, appended } = setup({
      stored: item("running"),
      queued: true,
    });

    requestChanges("item-1", { content: "Fix it", entry: "screen" });

    expect([added, appended]).toEqual([[], []]);
  });

  describe("the cap of the entries of a request", () => {
    test("refuses to add to a queued request that holds the cap", () => {
      expect(
        setup({ queued: true, full: true }).requestChanges("item-1", {
          content: "Fix it",
          entry: "screen",
        }),
      ).toEqual({ ok: false, reason: "change_request_full" });
    });

    test("creates no request when it refuses", () => {
      const { requestChanges, added } = setup({ queued: true, full: true });

      requestChanges("item-1", { content: "Fix it", entry: "screen" });

      expect(added).toEqual([]);
    });

    test("does not ask the start check to run when it refuses", () => {
      const { requestChanges, nudges } = setup({ queued: true, full: true });

      requestChanges("item-1", { content: "Fix it", entry: "screen" });

      expect(nudges.count).toBe(0);
    });

    test("passes the cap of the entries to the store", () => {
      const { requestChanges, maxima } = setup({ queued: true });

      requestChanges("item-1", { content: "Fix it", entry: "screen" });

      expect(maxima).toEqual([REQUEST_ENTRIES_MAX]);
    });

    test("leaves room for the typed entry when it carries comments into a new request", () => {
      const comments = Array.from({ length: REQUEST_ENTRIES_MAX }, (_, index) =>
        githubEntry(`g-${index}`),
      );
      const { requestChanges, added } = setup({
        started: [{ ...FAILED_REQUEST, entries: comments }],
        findRun: () => ({
          ...run("run-prev", "item-1"),
          result: "failed",
          originRunId: "run-1",
        }),
        ids: Array.from({ length: 100 }, (_, index) => `id-${index}`),
      });

      requestChanges("item-1", { content: "Retry it", entry: "screen" });

      expect(added[0]?.entries).toHaveLength(REQUEST_ENTRIES_MAX);
    });

    test("keeps the typed entry last when it cuts the carried comments", () => {
      const comments = Array.from({ length: REQUEST_ENTRIES_MAX }, (_, index) =>
        githubEntry(`g-${index}`),
      );
      const { requestChanges, added } = setup({
        started: [{ ...FAILED_REQUEST, entries: comments }],
        findRun: () => ({
          ...run("run-prev", "item-1"),
          result: "failed",
          originRunId: "run-1",
        }),
        ids: Array.from({ length: 100 }, (_, index) => `id-${index}`),
      });

      requestChanges("item-1", { content: "Retry it", entry: "screen" });

      expect(added[0]?.entries.at(-1)?.kind).toBe("screen");
    });
  });

  test("returns not_change_requestable when no run created the pull request", () => {
    expect(
      setup({ inReview: [run("run-2", "item-2")] }).requestChanges("item-1", {
        content: "Fix it",
        entry: "screen",
      }),
    ).toEqual({ ok: false, reason: "not_change_requestable" });
  });

  describe("when the latest run for the pull request did not finish", () => {
    function failedRun(result: Run["result"]): Run {
      return { ...run("run-prev", "item-1"), result, originRunId: "run-1" };
    }

    test("puts the comments of that run before the typed text", () => {
      const { requestChanges, added } = setup({
        started: [FAILED_REQUEST],
        findRun: () => failedRun("failed"),
      });

      requestChanges("item-1", { content: "Retry it", entry: "screen" });

      expect(added[0]?.entries.map((entry) => [entry.id, entry.body])).toEqual([
        ["carried-1", "From GitHub"],
        ["entry-1", "Retry it"],
      ]);
    });

    test("puts the comments of that run into a queued fix of a failed CI, and asks for a start", () => {
      const fix: ChangeRequest = {
        ...FAILED_REQUEST,
        id: "req-ci",
        runId: null,
        entries: [
          {
            id: "entry-ci",
            kind: "auto_ci",
            github: null,
            body: "Fix the CI",
            reply: null,
          },
        ],
      };
      const { requestChanges, added, appended, nudges } = setup({
        queued: true,
        queuedRequest: fix,
        started: [fix, FAILED_REQUEST],
        findRun: () => failedRun("failed"),
      });

      requestChanges("item-1", { content: "Retry it", entry: "screen" });

      expect(added).toEqual([]);
      expect(
        appended.map((entries) => entries.map(({ body }) => body)),
      ).toEqual([["From GitHub", "Retry it"]]);
      expect(nudges.count).toBe(1);
    });

    test("puts the comments of a run that was canceled before the typed text too", () => {
      const { requestChanges, added } = setup({
        started: [FAILED_REQUEST],
        findRun: () => failedRun("canceled"),
      });

      requestChanges("item-1", { content: "Retry it", entry: "screen" });

      expect(added[0]?.entries).toHaveLength(2);
    });

    test("carries the comments that have a reply too", () => {
      const [typed, comment] = FAILED_REQUEST.entries;
      const replied = {
        ...FAILED_REQUEST,
        entries: [
          ...(typed === undefined ? [] : [typed]),
          ...(comment === undefined
            ? []
            : [
                {
                  ...comment,
                  reply: { kind: "fix", body: "Done.", repliedAt: NOW },
                } as const,
              ]),
        ],
      };
      const { requestChanges, added } = setup({
        started: [replied],
        findRun: () => failedRun("failed"),
      });

      requestChanges("item-1", { content: "Retry it", entry: "screen" });

      expect(added[0]?.entries.map((entry) => entry.body)).toEqual([
        "From GitHub",
        "Retry it",
      ]);
    });

    test("carries nothing after a request that was withdrawn after the run failed", () => {
      // 失敗の後に並べた依頼(持ち越しで作った依頼)を取り下げた。その依頼のコメントは、受け取り直さない。
      const withdrawn: ChangeRequest = {
        ...FAILED_REQUEST,
        id: "req-withdrawn",
        runId: null,
        withdrawnAt: NOW,
        requestedAt: new Date(NOW.getTime() + 1000),
      };
      const { requestChanges, added } = setup({
        started: [withdrawn, FAILED_REQUEST],
        findRun: () => failedRun("failed"),
      });

      requestChanges("item-1", { content: "Retry it", entry: "screen" });

      expect(added[0]?.entries.map((entry) => entry.id)).toEqual(["entry-1"]);
    });

    test("carries nothing after a run that succeeded", () => {
      const { requestChanges, added } = setup({
        started: [FAILED_REQUEST],
        findRun: () => failedRun("succeeded"),
      });

      requestChanges("item-1", { content: "Retry it", entry: "screen" });

      expect(added[0]?.entries.map((entry) => entry.id)).toEqual(["entry-1"]);
    });

    test("carries nothing into a queued request", () => {
      const { requestChanges, appended } = setup({
        queued: true,
        started: [FAILED_REQUEST],
        findRun: () => failedRun("failed"),
      });

      requestChanges("item-1", { content: "Retry it", entry: "screen" });

      expect(appended[0]?.map((entry) => entry.id)).toEqual(["entry-1"]);
    });
  });
});

describe("createRequestChanges over MCP", () => {
  const queuedWith = (
    kind: ChangeRequestEntryKind,
    body: string,
  ): ChangeRequest => ({
    id: "req-queued",
    workItemId: "item-1",
    originRunId: "run-1",
    entries: [{ id: "entry-0", kind, github: null, body, reply: null }],
    requestedAt: NOW,
    runId: null,
    withdrawnAt: null,
  });

  test("queues the content as a delegated entry", () => {
    const { requestChanges, added } = setup();

    requestChanges("item-1", { content: "Fix it", entry: "mcp" });

    expect(added[0]?.entries.map(({ kind }) => kind)).toEqual(["delegated"]);
  });

  test("adds nothing for the same delegated text apart from the surrounding whitespace", () => {
    const { requestChanges, appended } = setup({
      queued: true,
      queuedRequest: queuedWith("delegated", "Fix it"),
    });

    requestChanges("item-1", { content: "  Fix it\n", entry: "mcp" });

    expect(appended).toEqual([]);
  });

  test("returns ok for the same delegated text", () => {
    const { requestChanges } = setup({
      queued: true,
      queuedRequest: queuedWith("delegated", "Fix it"),
    });

    expect(
      requestChanges("item-1", { content: "Fix it", entry: "mcp" }),
    ).toEqual({ ok: true });
  });

  test.each<[string, ChangeRequest]>([
    ["another delegated text", queuedWith("delegated", "Rename it")],
    ["the same text typed by a person", queuedWith("screen", "Fix it")],
  ])("appends to a queued request that holds %s", (_case, queuedRequest) => {
    const { requestChanges, appended } = setup({
      queued: true,
      queuedRequest,
    });

    requestChanges("item-1", { content: "Fix it", entry: "mcp" });

    expect(appended).toHaveLength(1);
  });

  test("queues the content of a device as a screen entry", () => {
    const { requestChanges, added } = setup();

    requestChanges("item-1", { content: "Fix it", entry: "phone" });

    expect(added[0]?.entries.map(({ kind }) => kind)).toEqual(["screen"]);
  });
});

describe("createRequestMcpChanges and the limit of fixes without a person", () => {
  // 実行を始めた依頼。中身の種別が、連なりに数えるか、切るかを決める。
  const started = (
    id: string,
    kind: ChangeRequestEntryKind,
  ): ChangeRequest => ({
    id,
    workItemId: "item-1",
    originRunId: "run-1",
    entries: [{ id: `entry-${id}`, kind, github: null, body: id, reply: null }],
    requestedAt: NOW,
    runId: `run-${id}`,
    withdrawnAt: null,
  });
  const TWO_FIXES = [started("b", "delegated"), started("a", "issue_comment")];
  const queuedWith = (kind: ChangeRequestEntryKind): ChangeRequest => ({
    ...started("queued", kind),
    runId: null,
  });
  const ask = { content: "Fix it", entry: "mcp" } as const;

  test("refuses when that many fixes ran without a person", () => {
    const { requestChanges, added } = setup({
      revisionLimit: 2,
      started: TWO_FIXES,
    });

    expect([requestChanges("item-1", ask), added]).toEqual([
      { ok: false, reason: "automated_revision_limit", limit: 2 },
      [],
    ]);
  });

  test.each<[string, Options]>([
    ["fewer fixes ran", { revisionLimit: 3, started: TWO_FIXES }],
    [
      "a person asked between them",
      {
        revisionLimit: 2,
        started: [
          started("c", "delegated"),
          started("b", "screen"),
          started("a", "delegated"),
        ],
      },
    ],
    [
      "the waiting request holds what a person typed",
      {
        revisionLimit: 2,
        started: TWO_FIXES,
        queued: true,
        queuedRequest: queuedWith("screen"),
      },
    ],
  ])("takes the request when %s", (_case, options) => {
    const { requestChanges } = setup(options);

    expect(requestChanges("item-1", ask)).toEqual({ ok: true });
  });

  test("succeeds at the limit for the same text that already waits", () => {
    const { requestChanges } = setup({
      revisionLimit: 2,
      started: TWO_FIXES,
      queued: true,
      queuedRequest: {
        ...queuedWith("delegated"),
        entries: [
          {
            id: "entry-0",
            kind: "delegated",
            github: null,
            body: "Fix it",
            reply: null,
          },
        ],
      },
    });

    expect(requestChanges("item-1", ask)).toEqual({ ok: true });
  });
});
