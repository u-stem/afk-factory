import { describe, expect, test } from "bun:test";

import { createDrawDesignOverviews } from "@/server/application/draw-design-overviews";
import type { AgentRequest } from "@/server/application/ports/agent-runner";
import type { PausedRun } from "@/server/application/ports/run-repository";
import { createFakeOverviews } from "@/server/application/run-work-item-context.test-support";
import type { ToollessJudgementDeps } from "@/server/application/toolless-judgement";
import { createToollessDepsForTest } from "@/server/application/toolless-judgement.test-support";
import type { RunDesign } from "@/server/domain/design";
import { PLAIN_OVERVIEW } from "@/server/domain/design-overview.test-support";
import type { RunRequirements } from "@/server/domain/requirements";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2027-01-01T00:00:00.000Z");

const itemOf = (id: string): WorkItem => ({
  id: `item-of-${id}`,
  title: `The title of ${id}`,
  kind: "feature",
  description: `The description of ${id}`,
  productId: null,
  effectiveProductId: null,
  repository: "acme/web",
  source: "ui",
  status: "paused",
  number: 1,
  position: 1,
  createdAt: NOW,
  updatedAt: NOW,
});

const runOf = (id: string, changed: Partial<PausedRun> = {}): PausedRun => ({
  autoResumes: 0,
  lastRequestedModel: null,
  extensionRepository: null,
  extensionSha: null,
  id,
  workItemId: `item-of-${id}`,
  attempt: 1,
  repository: "acme/web",
  branch: `feature/${id}`,
  startedAt: NOW,
  startSha: null,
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
  pausedAt: NOW,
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
  pattern: "requirements_design_first",
  ...changed,
});

const designOf = (id: string, changed: Partial<RunDesign> = {}): RunDesign => ({
  runId: id,
  summary: `The design of ${id}`,
  approach: "Count the tries.",
  files: [],
  openQuestions: [],
  digest: `digest of ${id}`,
  costUsd: 1,
  activeMs: 1000,
  createdAt: NOW,
  approvedAt: null,
  approvedDigest: null,
  approvedEntry: null,
  ...changed,
});

const requirementsOf = (id: string): RunRequirements => ({
  runId: id,
  summary: `The requirements of ${id}`,
  acceptanceCriteria: ["It retries twice."],
  constraints: [],
  outOfScope: [],
  openQuestions: [],
  digest: "r1",
  costUsd: 1,
  activeMs: 1000,
  createdAt: NOW,
  approvedAt: null,
  approvedDigest: null,
  approvedEntry: null,
});

function setUp(
  options: {
    readonly runs?: readonly PausedRun[];
    readonly designs?: readonly RunDesign[];
    readonly items?: readonly WorkItem[];
    readonly deps?: Partial<ToollessJudgementDeps>;
    /** 答えの形が合わないか。 */
    readonly unreadable?: boolean;
    /** エージェントが動いている間に起きること。 */
    readonly whileRunning?: (state: State, abort: AbortController) => void;
  } = {},
) {
  const state: State = {
    runs: options.runs ?? [runOf("run-1")],
    designs: options.designs ?? [designOf("run-1"), designOf("run-2")],
  };
  const items = options.items ?? [itemOf("run-1"), itemOf("run-2")];
  const requests: AgentRequest[] = [];
  const logged: string[] = [];
  const abort = new AbortController();
  const { recorded, designOverviews, designOverviewFormat } =
    createFakeOverviews();
  const draw = createDrawDesignOverviews({
    ...createToollessDepsForTest({
      agent: {
        async run(request) {
          requests.push(request);
          options.whileRunning?.(state, abort);
          return {
            kind: "completed",
            sessionId: "session",
            totalCostUsd: 0.2,
            resultText: "The words of the agent",
            structuredOutput: {},
            durationMs: 10,
            rateLimit: null,
          };
        },
      },
      clock: { now: () => NOW },
      runs: { listPaused: () => state.runs },
      workItems: { findById: (id) => items.find((item) => item.id === id) },
      ...options.deps,
    }),
    runDesigns: {
      findByRun: (id) => state.designs.find(({ runId }) => runId === id),
    },
    runRequirements: {
      findLatestOfFlow: (id) => ({ ...requirementsOf(id), attempt: 1 }),
    },
    designOverviews: {
      record: (overview) => {
        designOverviews.record(overview);
        state.designs = state.designs.map((design) =>
          design.runId === overview.runId
            ? { ...design, overview: overview.overview }
            : design,
        );
      },
    },
    designOverviewFormat: {
      ...designOverviewFormat,
      parse: () => (options.unreadable === true ? undefined : PLAIN_OVERVIEW),
    },
    ids: { generate: () => "n1" },
    log: (message) => logged.push(message),
  });
  return { round: () => draw(abort.signal), state, requests, recorded, logged };
}

type State = {
  runs: readonly PausedRun[];
  designs: readonly RunDesign[];
};

const BOTH = [runOf("run-1"), runOf("run-2")];

describe("createDrawDesignOverviews", () => {
  test("records an overview for every design that waits without one", async () => {
    const { round, recorded } = setUp({ runs: BOTH });

    await round();

    expect(recorded).toEqual(
      ["run-1", "run-2"].map((runId) => ({
        runId,
        overview: { ...PLAIN_OVERVIEW, requirementPoints: [] },
        createdAt: NOW,
      })),
    );
  });

  test("shows the agent the item, its requirements and the design", async () => {
    const { round, requests } = setUp();

    await round();

    expect(requests[0]?.prompt).toMatch(
      /The title of run-1.*The description of run-1.*The requirements of run-1.*The design of run-1/s,
    );
  });

  test("gives the agent no tools", async () => {
    const { round, requests } = setUp();

    await round();

    expect(requests[0]?.expected.tools).toEqual([]);
  });

  test.each<[string, Parameters<typeof setUp>[0]]>([
    [
      "has an overview",
      { designs: [designOf("run-1", { overview: PLAIN_OVERVIEW })] },
    ],
    [
      "is approved",
      { designs: [designOf("run-1", { approvedDigest: "digest of run-1" })] },
    ],
    ["cannot be read back", { designs: [] }],
    [
      "belongs to a run that waits for something else",
      { runs: [runOf("run-1", { pauseReason: "user" })] },
    ],
    [
      "belongs to a run that is about to go on",
      { runs: [runOf("run-1", { resumeRequestedAt: NOW })] },
    ],
    [
      "belongs to an item that was canceled",
      { items: [{ ...itemOf("run-1"), status: "canceled" }] },
    ],
  ])("asks for nothing when the design %s", async (_name, options) => {
    const { round, requests } = setUp(options);

    await round();

    expect(requests).toEqual([]);
  });

  test("asks only once about a design whose overview could not be read", async () => {
    const { round, requests } = setUp({ unreadable: true });

    await round();
    await round();

    expect(requests).toHaveLength(1);
  });

  test("asks again after the design was changed by a new mockup", async () => {
    const { round, state, requests } = setUp({ unreadable: true });

    await round();
    state.designs = [designOf("run-1", { digest: "with a new mockup" })];
    await round();

    expect(requests).toHaveLength(2);
  });

  test("throws away an overview whose design was approved in the meantime", async () => {
    const { round, recorded } = setUp({
      whileRunning: (state) => {
        state.runs = [runOf("run-1", { resumeRequestedAt: NOW })];
      },
    });

    await round();

    expect(recorded).toEqual([]);
  });

  test("throws away an overview whose design got a new mockup in the meantime", async () => {
    let changed = false;
    const { round, recorded, requests } = setUp({
      whileRunning: (state, abort) => {
        // 2件目の頼みでは、止める。替わった後の設計の要点は、このテストで見ない。
        if (changed) abort.abort();
        changed = true;
        state.designs = [designOf("run-1", { digest: "with a new mockup" })];
      },
    });

    await round();

    expect([requests.length, recorded.length]).toEqual([2, 1]);
  });

  test("asks only once even when the call broke off", async () => {
    const { round, requests } = setUp({
      whileRunning: () => {
        throw new Error("The agent cannot start");
      },
    });

    await round().catch(() => undefined);
    await round();

    expect(requests).toHaveLength(1);
  });

  test("asks again in a later round when the factory was held", async () => {
    const holds = [true, false, false, false];
    const { round, recorded } = setUp({
      deps: { hold: { active: () => holds.shift() ?? false } },
    });

    await round();
    await round();

    expect(recorded).toHaveLength(1);
  });

  test("goes to no further design after it was told to stop", async () => {
    const { round, requests } = setUp({
      runs: BOTH,
      whileRunning: (_state, abort) => abort.abort(),
    });

    await round();

    expect(requests).toHaveLength(1);
  });

  test("writes one line about each call without the words of the design", async () => {
    const { round, logged } = setUp();

    await round();

    expect(logged).toEqual([
      "Design overview finished: outcome=completed duration=0ms costUsd=0.2",
    ]);
  });
});
