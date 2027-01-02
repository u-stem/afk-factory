import { describe, expect, test } from "bun:test";

import { marksOf } from "@/server/application/change-request-marks.test-support";
import type { NewChangeRequest } from "@/server/application/ports/change-request-repository";
import type { InReviewRun } from "@/server/application/ports/run-repository";
import {
  createRequestConflictResolution,
  createRequestMcpConflictResolution,
} from "@/server/application/request-conflict-resolution";
import {
  AUTO_CONFLICT_ENTRY_BODY,
  type ChangeRequest,
  type ChangeRequestEntryKind,
  CONFLICT_ENTRY_BODY,
  type NewChangeRequestEntry,
} from "@/server/domain/change-request";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { REQUEST_ENTRIES_MAX } from "@/server/domain/github-comment";
import type {
  WorkItem,
  WorkItemKind,
  WorkItemStatus,
} from "@/server/domain/work-item";

const NOW = new Date("2026-12-10T09:00:00.000Z");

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
    defaultBranch: "trunk",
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

function conflictEntry(id: string): NewChangeRequestEntry {
  return { id, kind: "conflict", github: null, body: CONFLICT_ENTRY_BODY };
}

function queuedWith(...entries: NewChangeRequestEntry[]): ChangeRequest {
  return {
    id: "req-queued",
    workItemId: "item-1",
    originRunId: "run-1",
    entries: entries.map((entry) => ({ ...entry, reply: null })),
    requestedAt: NOW,
    runId: null,
    withdrawnAt: null,
  };
}

type Options = {
  /** null ならタスクがない。 */
  readonly stored?: WorkItem | null;
  readonly inReview?: readonly InReviewRun[];
  /** PR が衝突していると印を付けた、PR を作った実行。省くと、`run-1`。 */
  readonly marked?: readonly string[];
  /** 並んでいる依頼。あれば、中身を足す。 */
  readonly queued?: ChangeRequest;
  /** 並んでいる依頼の中身が、上限に達している。 */
  readonly full?: boolean;
  /** ファクトリーが並べた中身を、替えられなかった(読んでから替えるまでの間に、依頼が始まったなど)。 */
  readonly notConvertible?: boolean;
  /** 実行を始めた依頼。新しい順。 */
  readonly started?: readonly ChangeRequest[];
  /** 実行を始めた依頼の実行の結果。省くと、失敗。 */
  readonly startedResult?: "succeeded" | "failed" | "canceled";
  /** MCP の入口のユースケースを、この回数の上限で作る。省くと、画面と CLI のユースケースを作る。 */
  readonly revisionLimit?: number;
};

function setup(options: Options = {}) {
  const { stored = item("in_review"), inReview = [run("run-1", "item-1")] } =
    options;
  const marked = options.marked ?? ["run-1"];
  const added: NewChangeRequest[] = [];
  const appended: NewChangeRequestEntry[][] = [];
  const converted: { workItemId: string; entry: unknown }[] = [];
  const convertedCarried: NewChangeRequestEntry[][] = [];
  const ids = ["entry-1", "req-1", "carried-1"];
  const nudges = { count: 0 };
  const deps = {
    workItems: { findById: (id) => (stored?.id === id ? stored : undefined) },
    runs: {
      listInReview: () => inReview,
      findById: (runId) =>
        options.started?.some((started) => started.runId === runId)
          ? {
              ...run(runId, "item-1"),
              result: options.startedResult ?? "failed",
            }
          : undefined,
      lastPushedSha: () => null,
    },
    conflicts: { has: (originRunId) => marked.includes(originRunId) },
    changeRequests: {
      add: (added_) => {
        added.push(added_);
      },
      appendToQueued: (_id, entries) => {
        if (options.queued === undefined) return "none";
        if (options.full === true) return "full";
        appended.push([...entries]);
        return "appended";
      },
      convertQueuedAutoEntries: (workItemId, entry, carried) => {
        converted.push({ workItemId, entry });
        convertedCarried.push([...carried]);
        return options.notConvertible !== true;
      },
      findQueued: () => options.queued,
      // 並んでいる依頼も、保存先と同じに、印の先頭に並ぶ。
      listMarksByPullRequest: (_id, originRunId) =>
        marksOf(
          [
            ...(options.queued ? [options.queued] : []),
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
  } satisfies Parameters<typeof createRequestConflictResolution>[0];
  const { revisionLimit } = options;
  const request =
    revisionLimit === undefined
      ? createRequestConflictResolution(deps)
      : createRequestMcpConflictResolution({
          ...deps,
          settings: {
            get: () => ({
              ...DEFAULT_FACTORY_SETTINGS,
              automatedRevisionLimit: revisionLimit,
            }),
          },
        });
  return { request, added, appended, converted, convertedCarried, nudges };
}

describe("createRequestConflictResolution", () => {
  test("returns ok when it queued the request", () => {
    expect(setup().request("item-1", "screen")).toEqual({ ok: true });
  });

  test("adds a request with one conflict entry that has the fixed body, to the run that created the pull request", () => {
    const { request, added } = setup();

    request("item-1", "screen");

    expect(added).toEqual([
      {
        id: "req-1",
        workItemId: "item-1",
        originRunId: "run-1",
        entries: [conflictEntry("entry-1")],
        requestedAt: NOW,
      },
    ]);
  });

  test("asks the start check to run once, as a request typed on the screen does", () => {
    const { request, nudges } = setup();

    request("item-1", "screen");

    expect(nudges.count).toBe(1);
  });

  test("adds the entry to the queued request of other entries", () => {
    const { request, appended, added } = setup({
      queued: queuedWith({
        id: "typed",
        kind: "screen",
        github: null,
        body: "Fix it",
      }),
    });

    request("item-1", "screen");

    expect([appended, added]).toEqual([[[conflictEntry("entry-1")]], []]);
  });

  test("does not ask the start check to run when it only added to the queued request", () => {
    const { request, nudges } = setup({
      queued: queuedWith({
        id: "typed",
        kind: "screen",
        github: null,
        body: "Fix it",
      }),
    });

    request("item-1", "screen");

    expect(nudges.count).toBe(0);
  });

  describe("a resolution that the factory queued by itself", () => {
    const AUTO = queuedWith({
      id: "auto",
      kind: "auto_conflict",
      github: null,
      body: AUTO_CONFLICT_ENTRY_BODY,
    });

    test("turns the entry of the factory into the entry of a human, instead of adding a second near-identical one", () => {
      const { request, appended, added, converted } = setup({ queued: AUTO });

      request("item-1", "screen");

      expect([converted, appended, added]).toEqual([
        [
          {
            workItemId: "item-1",
            entry: { kind: "conflict", body: CONFLICT_ENTRY_BODY },
          },
        ],
        [],
        [],
      ]);
    });

    test("adds the entry of a human after all when the automatic entry could not be turned", () => {
      const { request, appended } = setup({
        queued: AUTO,
        notConvertible: true,
      });

      request("item-1", "screen");

      expect(appended).toEqual([[conflictEntry("entry-1")]]);
    });

    test("turns it too when a comment of GitHub is queued next to it", () => {
      const { request, converted } = setup({
        queued: queuedWith(AUTO.entries[0] ?? conflictEntry("unexpected"), {
          id: "comment",
          kind: "issue_comment",
          github: null,
          body: "Rename it.",
        }),
      });

      request("item-1", "screen");

      expect(converted).toHaveLength(1);
    });

    test("returns ok", () => {
      expect(setup({ queued: AUTO }).request("item-1", "screen")).toEqual({
        ok: true,
      });
    });

    describe("after a run of comments that failed", () => {
      function comment(id: string): NewChangeRequestEntry {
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
        };
      }

      // 失敗した実行を始めた、コメントだけの依頼。
      function failedRequest(...entries: NewChangeRequestEntry[]) {
        return {
          ...queuedWith(...entries),
          id: "req-failed",
          runId: "run-revision",
        };
      }

      test("hands the comments to the conversion with new ids, so that they are not lost", () => {
        const { request, convertedCarried } = setup({
          queued: AUTO,
          started: [failedRequest(comment("a"), comment("b"))],
        });

        request("item-1", "screen");

        expect(convertedCarried).toEqual([
          [
            { ...comment("a"), id: "entry-1" },
            { ...comment("b"), id: "req-1" },
          ],
        ]);
      });

      test("hands over nothing when the run of the comments did not fail", () => {
        const { request, convertedCarried } = setup({
          queued: AUTO,
          started: [failedRequest(comment("a"))],
          startedResult: "succeeded",
        });

        request("item-1", "screen");

        expect(convertedCarried).toEqual([[]]);
      });

      test("hands over nothing when no run of comments is before it", () => {
        const { request, convertedCarried } = setup({ queued: AUTO });

        request("item-1", "screen");

        expect(convertedCarried).toEqual([[]]);
      });

      test("hands over nothing when a request of a person came after the failed run", () => {
        const { request, convertedCarried } = setup({
          queued: AUTO,
          started: [
            {
              ...queuedWith(conflictEntry("asked")),
              id: "req-human",
              runId: "run-human",
            },
            failedRequest(comment("a")),
          ],
        });

        request("item-1", "screen");

        expect(convertedCarried).toEqual([[]]);
      });

      test("hands over nothing when a comment is queued next to the automatic entry", () => {
        const { request, convertedCarried } = setup({
          queued: queuedWith(AUTO.entries[0] ?? conflictEntry("unexpected"), {
            ...comment("queued"),
          }),
          started: [failedRequest(comment("a"))],
        });

        request("item-1", "screen");

        expect(convertedCarried).toEqual([[]]);
      });

      test("leaves room for the entries that are already queued", () => {
        const many = Array.from({ length: REQUEST_ENTRIES_MAX }, (_, index) =>
          comment(`c${index}`),
        );
        const { request, convertedCarried } = setup({
          queued: AUTO,
          started: [failedRequest(...many)],
        });

        request("item-1", "screen");

        expect(convertedCarried[0]).toHaveLength(REQUEST_ENTRIES_MAX - 1);
      });

      test("hands over nothing the second time, as the request is already asked for", () => {
        const { request, convertedCarried } = setup({
          queued: queuedWith({ ...conflictEntry("asked") }, comment("carried")),
          started: [failedRequest(comment("a"))],
        });

        request("item-1", "screen");

        expect(convertedCarried).toEqual([]);
      });
    });

    test("asks the start check to run, because the request may start now", () => {
      const { request, nudges } = setup({ queued: AUTO });

      request("item-1", "screen");

      expect(nudges.count).toBe(1);
    });

    test("stays idempotent once the entry of a human is in the request", () => {
      const { request, appended, added, converted } = setup({
        queued: queuedWith(
          AUTO.entries[0] ?? conflictEntry("unexpected"),
          conflictEntry("asked"),
        ),
      });

      request("item-1", "screen");

      expect([appended, added, converted]).toEqual([[], [], []]);
    });

    test("stays idempotent when a typed entry is already in the request", () => {
      const { request, appended, added, nudges } = setup({
        queued: queuedWith(AUTO.entries[0] ?? conflictEntry("unexpected"), {
          id: "typed",
          kind: "screen",
          github: null,
          body: "Fix it",
        }),
      });

      request("item-1", "screen");

      expect([appended, added, nudges.count]).toEqual([[], [], 0]);
    });
  });

  describe("a resolution that is already asked for", () => {
    const ASKED = queuedWith(conflictEntry("asked"));

    test("returns ok", () => {
      expect(setup({ queued: ASKED }).request("item-1", "screen")).toEqual({
        ok: true,
      });
    });

    test("does not add a second entry or a second request", () => {
      const { request, appended, added } = setup({ queued: ASKED });

      request("item-1", "screen");

      expect([appended, added]).toEqual([[], []]);
    });

    test("does not ask the start check to run again", () => {
      const { request, nudges } = setup({ queued: ASKED });

      request("item-1", "screen");

      expect(nudges.count).toBe(0);
    });

    test("asks again after the run of the request started and failed, since it is no longer queued", () => {
      const { request, added } = setup({
        started: [
          {
            ...queuedWith(conflictEntry("asked")),
            runId: "run-revision",
          },
        ],
      });

      request("item-1", "screen");

      expect(added).toHaveLength(1);
    });
  });

  test("returns not_conflicting, and writes nothing, when the pull request is not marked as conflicting", () => {
    const { request, added, appended, nudges } = setup({ marked: [] });

    expect([
      request("item-1", "screen"),
      added,
      appended,
      nudges.count,
    ]).toEqual([{ ok: false, reason: "not_conflicting" }, [], [], 0]);
  });

  test("does not take the mark of another pull request of the item", () => {
    expect(setup({ marked: ["run-old"] }).request("item-1", "screen")).toEqual({
      ok: false,
      reason: "not_conflicting",
    });
  });

  test("returns not_found when the item does not exist", () => {
    expect(setup({ stored: null }).request("item-1", "screen")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test.each<[WorkItemStatus]>([
    ["todo"],
    ["running"],
    ["paused"],
    ["failed"],
    ["canceled"],
    ["done"],
  ])("returns not_change_requestable for an item that is %s", (status) => {
    expect(setup({ stored: item(status) }).request("item-1", "screen")).toEqual(
      {
        ok: false,
        reason: "not_change_requestable",
      },
    );
  });

  test("returns setup_not_change_requestable for a setup item, which cannot be revised", () => {
    expect(
      setup({ stored: item("in_review", "setup") }).request("item-1", "screen"),
    ).toEqual({ ok: false, reason: "setup_not_change_requestable" });
  });

  test("returns not_change_requestable when no run created the pull request", () => {
    expect(setup({ inReview: [] }).request("item-1", "screen")).toEqual({
      ok: false,
      reason: "not_change_requestable",
    });
  });

  test("returns change_request_full when the queued request has no room", () => {
    expect(
      setup({
        queued: queuedWith({
          id: "typed",
          kind: "screen",
          github: null,
          body: "x",
        }),
        full: true,
      }).request("item-1", "screen"),
    ).toEqual({ ok: false, reason: "change_request_full" });
  });
});

describe("createRequestConflictResolution over MCP", () => {
  const DELEGATED_CONFLICT = queuedWith({
    id: "delegated-conflict",
    kind: "delegated_conflict",
    github: null,
    body: CONFLICT_ENTRY_BODY,
  });
  const AUTO = queuedWith({
    id: "auto",
    kind: "auto_conflict",
    github: null,
    body: AUTO_CONFLICT_ENTRY_BODY,
  });

  test("queues a delegated conflict entry", () => {
    const { request, added } = setup();

    request("item-1", "mcp");

    expect(added[0]?.entries.map(({ kind }) => kind)).toEqual([
      "delegated_conflict",
    ]);
  });

  test("turns the entry of the factory into a delegated one", () => {
    const { request, converted } = setup({ queued: AUTO });

    request("item-1", "mcp");

    expect(converted).toEqual([
      {
        workItemId: "item-1",
        entry: { kind: "delegated_conflict", body: CONFLICT_ENTRY_BODY },
      },
    ]);
  });

  test.each(["conflict", "delegated_conflict"] as const)(
    "adds nothing when a %s entry is already queued",
    (kind) => {
      const { request, appended, converted } = setup({
        queued: queuedWith({
          id: "queued",
          kind,
          github: null,
          body: CONFLICT_ENTRY_BODY,
        }),
      });

      request("item-1", "mcp");

      expect([appended, converted]).toEqual([[], []]);
    },
  );

  test("turns a delegated entry into the entry of a person when the person asks", () => {
    const { request, converted } = setup({ queued: DELEGATED_CONFLICT });

    request("item-1", "screen");

    expect(converted).toEqual([
      {
        workItemId: "item-1",
        entry: { kind: "conflict", body: CONFLICT_ENTRY_BODY },
      },
    ]);
  });

  test("carries nothing again into a request that already started by itself", () => {
    const { request, convertedCarried } = setup({ queued: DELEGATED_CONFLICT });

    request("item-1", "screen");

    expect(convertedCarried).toEqual([[]]);
  });

  const queuedKinds = (...kinds: ChangeRequestEntryKind[]) =>
    queuedWith(
      ...kinds.map((kind) => ({
        id: `queued-${kind}`,
        kind,
        github: null,
        body: "Queued",
      })),
    );

  test.each<[ChangeRequestEntryKind]>([
    ["delegated_conflict"],
    ["auto_conflict"],
    ["conflict"],
  ])(
    "puts the entry of a person last when an agent added to a %s entry",
    (kind) => {
      const { request, appended, converted } = setup({
        queued: queuedKinds(kind, "delegated"),
      });

      request("item-1", "screen");

      expect([
        appended.map((entries) => entries.map((entry) => entry.kind)),
        converted,
      ]).toEqual([[["conflict"]], []]);
    },
  );

  test("refuses a person when an agent added to a full request", () => {
    const { request } = setup({
      queued: queuedKinds("conflict", "delegated"),
      full: true,
    });

    expect(request("item-1", "screen")).toEqual({
      ok: false,
      reason: "change_request_full",
    });
  });

  test.each<[string, ChangeRequestEntryKind[]]>([
    ["typed after", ["delegated_conflict", "screen"]],
    ["asked again after", ["conflict", "delegated", "conflict"]],
  ])("adds nothing when a person already %s the agent", (_case, kinds) => {
    const { request, appended, converted } = setup({
      queued: queuedKinds(...kinds),
    });

    request("item-1", "screen");

    expect([appended, converted]).toEqual([[], []]);
  });

  test("still turns the last entry when an agent added before it", () => {
    const { request, converted } = setup({
      queued: queuedKinds("delegated", "delegated_conflict"),
    });

    request("item-1", "screen");

    expect(converted).toHaveLength(1);
  });
});

describe("createRequestMcpConflictResolution and the limit of fixes without a person", () => {
  const ONE_FIX = [
    {
      ...queuedWith({
        id: "entry-a",
        kind: "delegated",
        github: null,
        body: "a",
      }),
      id: "req-a",
      runId: "run-a",
    },
  ];
  const AUTO = queuedWith({
    id: "auto",
    kind: "auto_conflict",
    github: null,
    body: AUTO_CONFLICT_ENTRY_BODY,
  });

  test("refuses when that many fixes ran without a person", () => {
    const { request, added } = setup({ revisionLimit: 1, started: ONE_FIX });

    expect([request("item-1", "mcp"), added]).toEqual([
      { ok: false, reason: "automated_revision_limit", limit: 1 },
      [],
    ]);
  });

  test("keeps the resolution of the factory as it is at the limit", () => {
    const { request, converted } = setup({
      revisionLimit: 1,
      started: ONE_FIX,
      queued: AUTO,
    });

    request("item-1", "mcp");

    expect(converted).toEqual([]);
  });

  test("succeeds at the limit when a resolution already waits", () => {
    const { request } = setup({
      revisionLimit: 1,
      started: ONE_FIX,
      queued: queuedWith({
        id: "delegated-conflict",
        kind: "delegated_conflict",
        github: null,
        body: CONFLICT_ENTRY_BODY,
      }),
    });

    expect(request("item-1", "mcp")).toEqual({ ok: true });
  });

  test("queues the resolution below the limit", () => {
    const { request } = setup({ revisionLimit: 2, started: ONE_FIX });

    expect(request("item-1", "mcp")).toEqual({ ok: true });
  });
});
