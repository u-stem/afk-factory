import { describe, expect, test } from "bun:test";

import type { Run } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { createRedoMockup } from "@/server/application/redo-mockup";
import type { RunDesign } from "@/server/domain/design";
import { MOCKUP_LIMITS } from "@/server/domain/design-mockup";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { MockupRevision } from "@/server/domain/mockup-revision";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const AT = new Date("2026-12-06T09:00:00.000Z");
const NOW = new Date("2026-12-06T09:10:00.000Z");
const DIGEST = "d".repeat(64);

const RUN: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-1",
  startedAt: AT,
  pattern: "design_first",
  startSha: "a".repeat(40),
  phase: "designing",
  fixCount: 0,
  result: "paused",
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
  pauseReason: "design_review",
  pausedAt: AT,
  resumeAt: null,
  resumeRequestedAt: null,
  pausedMs: 0,
  defaultBranch: "main",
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
  autoReviewReasons: null,
  targetSha: null,
  conflictHeadSha: null,
};

const DESIGN: RunDesign = {
  runId: "run-1",
  summary: "Add a search box",
  approach: "Filter the posts by title.",
  files: [],
  openQuestions: [],
  mockup: { outcome: "drawn", reason: null },
  digest: DIGEST,
  costUsd: 0.5,
  activeMs: 4000,
  createdAt: AT,
  approvedAt: null,
  approvedDigest: null,
};

const { mockup: _mockup, ...WITHOUT_MOCKUP } = DESIGN;

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 1,
  title: "Add search",
  kind: "feature",
  description: "",
  productId: null,
  repository: "acme/web",
  pattern: "design_first",
  status: "paused",
  createdAt: NOW,
  updatedAt: NOW,
  position: 0,
  effectiveProductId: null,
};

const revision = (result: MockupRevision["result"]): MockupRevision => ({
  runId: "run-1",
  number: 1,
  note: "Move the box.",
  places: [],
  requestedAt: AT,
  result,
  costUsd: 0,
  activeMs: 0,
  finishedAt: null,
});

const FAILED = revision({ outcome: "failed", reason: "no_mockup" });
const SKIPPED = revision({ outcome: "skipped", reason: "budget_short" });

type State = {
  readonly run?: Partial<Run> | null;
  /** null なら、タスクがない。 */
  readonly status?: WorkItemStatus | null;
  /** null なら、設計がない。 */
  readonly design?: RunDesign | null;
  readonly revisions?: readonly MockupRevision[];
};

type Options = State & {
  readonly settings?: Partial<FactorySettings>;
  readonly worktree?: boolean;
  readonly written?: boolean;
  /** 作業のフォルダを確かめて待つ間に、ほかの要求が書き換えた後の様子。 */
  readonly afterCheck?: State;
};

function setUp(options: Options = {}) {
  let state: State = options;
  const written: Parameters<WorkItemRepository["redoMockup"]>[0][] = [];
  const started = { count: 0 };
  const redo = createRedoMockup({
    workItems: {
      findById: () =>
        state.status === null
          ? undefined
          : { ...ITEM, status: state.status ?? "paused" },
      redoMockup: (input) => {
        written.push(input);
        return options.written ?? true;
      },
    },
    runs: {
      findById: () =>
        state.run === null ? undefined : { ...RUN, ...state.run },
    },
    runDesigns: {
      findByRun: () =>
        state.design === null ? undefined : (state.design ?? DESIGN),
    },
    mockupRevisions: { listByRun: () => state.revisions ?? [] },
    settings: {
      get: () => ({ ...DEFAULT_FACTORY_SETTINGS, ...options.settings }),
    },
    products: { findRunLimits: () => undefined },
    git: {
      hasWorktree: async (path) => {
        state = { ...state, ...options.afterCheck };
        return (
          path === "/data/runs/run-1/worktree" && (options.worktree ?? true)
        );
      },
    },
    dirs: { runs: "/data/runs" },
    clock: { now: () => NOW },
    onMayStart: () => {
      started.count += 1;
    },
  });
  return { redo, written, started };
}

const PLACE = {
  number: 4,
  label: "Search\nposts",
  heading: "\u200b",
  tag: "button",
  nth: 2,
  html: "<button>\u202eSearch</button>",
};

const INPUT = { digest: DIGEST, note: "  Move the box.\n", places: [PLACE] };

const LIMITS = { budgetUsd: 10, timeLimitMinutes: 60 };
const NEEDED_USD = MOCKUP_LIMITS.capUsd + MOCKUP_LIMITS.reserveUsd;
const NEEDED_MS = MOCKUP_LIMITS.capMs + MOCKUP_LIMITS.reserveMs;

describe("createRedoMockup", () => {
  test("writes the trimmed note and the places without hidden characters, and lets the run start", async () => {
    const { redo, written, started } = setUp();

    expect([
      await redo("item-1", "run-1", INPUT),
      written,
      started.count,
    ]).toEqual([
      { ok: true },
      [
        {
          workItemId: "item-1",
          runId: "run-1",
          note: "Move the box.",
          places: [
            {
              ...PLACE,
              label: "Search posts",
              heading: null,
              html: "<button>Search</button>",
            },
          ],
          change: { at: NOW, actor: "human", reason: "mockup_redone" },
        },
      ],
      1,
    ]);
  });

  type Refused = "not_found" | "conflict" | "worktree_missing";

  test.each<[string, Options, Refused]>([
    ["the item is gone", { status: null }, "not_found"],
    ["the run is gone", { run: null }, "not_found"],
    [
      "the run is of another item",
      { run: { workItemId: "item-2" } },
      "not_found",
    ],
    ["the item is not paused", { status: "running" }, "conflict"],
    ["the run is not paused", { run: { result: "failed" } }, "conflict"],
    [
      "the run waits for something else",
      { run: { pauseReason: "requirements_review" } },
      "conflict",
    ],
    ["it was already resumed", { run: { resumeRequestedAt: AT } }, "conflict"],
    ["the design is gone", { design: null }, "conflict"],
    [
      "the design is approved",
      { design: { ...DESIGN, approvedAt: AT, approvedDigest: DIGEST } },
      "conflict",
    ],
    ["the design has no mockup", { design: WITHOUT_MOCKUP }, "conflict"],
    [
      "the mockup was not drawn",
      {
        design: {
          ...DESIGN,
          mockup: { outcome: "failed", reason: "no_mockup" },
        },
      },
      "conflict",
    ],
    [
      "the person saw another design",
      { design: { ...DESIGN, digest: "e".repeat(64) } },
      "conflict",
    ],
    ["a revision is open", { revisions: [revision(null)] }, "conflict"],
    [
      "the revisions reached the limit",
      { revisions: [FAILED, FAILED] },
      "conflict",
    ],
    ["the worktree is gone", { worktree: false }, "worktree_missing"],
    [
      "a person approved it during the check",
      {
        afterCheck: {
          design: { ...DESIGN, approvedAt: AT, approvedDigest: DIGEST },
        },
      },
      "conflict",
    ],
    [
      "it was canceled during the check",
      { afterCheck: { status: "canceled" } },
      "conflict",
    ],
    [
      "another request asked during the check",
      { afterCheck: { revisions: [revision(null)] } },
      "conflict",
    ],
  ])("writes nothing when %s", async (_name, options, reason) => {
    const { redo, written, started } = setUp(options);

    expect([
      await redo("item-1", "run-1", INPUT),
      written,
      started.count,
    ]).toEqual([{ ok: false, reason }, [], 0]);
  });

  test("answers a conflict when the row changed before the write", async () => {
    const { redo, started } = setUp({ written: false });

    expect([await redo("item-1", "run-1", INPUT), started.count]).toEqual([
      { ok: false, reason: "conflict" },
      0,
    ]);
  });

  test("does not count the revisions that were not started", async () => {
    const { redo } = setUp({ revisions: [SKIPPED, SKIPPED, FAILED] });

    expect(await redo("item-1", "run-1", INPUT)).toEqual({ ok: true });
  });

  test("follows the limit of the settings", async () => {
    const { redo } = setUp({
      revisions: [FAILED, FAILED],
      settings: { mockupRedoLimit: 3 },
    });

    expect(await redo("item-1", "run-1", INPUT)).toEqual({ ok: true });
  });

  test.each([
    ["the budget", { costUsd: LIMITS.budgetUsd - NEEDED_USD }, 0.01],
    ["the time", { activeMs: LIMITS.timeLimitMinutes * 60_000 - NEEDED_MS }, 1],
  ])(
    "needs %s of a mockup and of the start of the implementation",
    async (_name, spent, more) => {
      const over = Object.fromEntries(
        Object.entries(spent).map(([key, value]) => [key, value + more]),
      );
      const answers = [];
      for (const run of [spent, over]) {
        const { redo } = setUp({ run, settings: LIMITS });
        answers.push(await redo("item-1", "run-1", INPUT));
      }

      expect(answers).toEqual([
        { ok: true },
        { ok: false, reason: "mockup_unaffordable" },
      ]);
    },
  );

  test("refuses an empty note", async () => {
    const { redo, written } = setUp();

    expect([
      await redo("item-1", "run-1", { ...INPUT, note: " \n" }),
      written,
    ]).toEqual([
      {
        ok: false,
        reason: "invalid",
        errors: [expect.objectContaining({ field: "note" })],
      },
      [],
    ]);
  });
});
