import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { createApproveGateDocument } from "@/server/application/approve-gate-document";
import { createCancelWorkItem } from "@/server/application/cancel-work-item";
import type { AgentRequest } from "@/server/application/ports/agent-runner";
import { createRedoGateDocument } from "@/server/application/redo-gate-document";
import { createRedoMockup } from "@/server/application/redo-mockup";
import { createRouteWorkItemPatterns } from "@/server/application/route-work-item-patterns";
import { RunFailure } from "@/server/application/run-work-item-context";
import { TRAILER } from "@/server/application/run-work-item-context.test-support";
import { createRunWorld } from "@/server/application/run-world.test-support";
import { createToollessDepsForTest } from "@/server/application/toolless-judgement.test-support";
import { createUncancelWorkItem } from "@/server/application/uncancel-work-item";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import type { DesignDraft } from "@/server/domain/design";
import type { OverviewDraft } from "@/server/domain/design-overview";
import { PLAIN_OVERVIEW } from "@/server/domain/design-overview.test-support";
import type {
  ObjectionAnswer,
  ObjectionDraft,
} from "@/server/domain/design-refutation";
import { DESIGN_SECTION_KINDS } from "@/server/domain/design-sections";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { patternOf } from "@/server/domain/flow-pattern";
import type { PatternFindings } from "@/server/domain/pattern-routing";
import type { Requirements } from "@/server/domain/requirements";
import { PATTERN_ROUTING_FORMAT } from "@/server/infrastructure/agent/pattern-routing";
import { PR_TEXT_FORMAT } from "@/server/infrastructure/agent/pr-text";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteDesignMockupRepository } from "@/server/infrastructure/db/sqlite-design-mockup-repository";
import { createSqliteDesignOverviewRepository } from "@/server/infrastructure/db/sqlite-design-overview-repository";
import { createSqliteDesignRedoRepository } from "@/server/infrastructure/db/sqlite-design-redo-repository";
import { createSqliteDesignRefutationRepository } from "@/server/infrastructure/db/sqlite-design-refutation-repository";
import {
  createSqliteMockupRevisionRepository,
  insertMockupRevision,
} from "@/server/infrastructure/db/sqlite-mockup-revision-repository";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteRequirementsRedoRepository } from "@/server/infrastructure/db/sqlite-requirements-redo-repository";
import { createSqliteRunDesignRepository } from "@/server/infrastructure/db/sqlite-run-design-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteRunRequirementsRepository } from "@/server/infrastructure/db/sqlite-run-requirements-repository";
import { createSqliteRunSessionRepository } from "@/server/infrastructure/db/sqlite-run-session-repository";
import { createSqliteWorkItemImageRepository } from "@/server/infrastructure/db/sqlite-work-item-image-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { createSqliteWorkItemSplitRepository } from "@/server/infrastructure/db/sqlite-work-item-split-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { DESIGN_FORMAT } from "@/server/infrastructure/design-format";
import { DESIGN_MOCKUP_FORMAT } from "@/server/infrastructure/design-mockup-format";
import { DESIGN_OVERVIEW_FORMAT } from "@/server/infrastructure/design-overview-format";
import { DESIGN_REFUTATION_FORMAT } from "@/server/infrastructure/design-refutation-format";
import { REQUIREMENTS_FORMAT } from "@/server/infrastructure/requirements-format";
import { REVIEW_REPORT_FORMAT } from "@/server/infrastructure/review-report";
import { systemClock } from "@/server/infrastructure/system-clock";

// 着手の前のパターンの判断から、実行が門で止まるか PR を作るまでと、門の承認とやり直しを、本物の SQLite の上でつなぐ。
// 保存先と、文書と答えの形は本物で、git と GitHub とエージェントはメモリの偽にする。

const AT = new Date("2026-12-22T09:00:00.000Z");

const LARGE: PatternFindings = {
  openDecisions: false,
  unclearDoneCondition: false,
  largeChange: true,
  hardToUndo: false,
};

const REQUIREMENTS: Requirements = {
  summary: "Readers can search the posts",
  acceptanceCriteria: ["The list narrows by title", "The list narrows by tag"],
  constraints: ["Keep the order of the list."],
  outOfScope: [],
  openQuestions: [],
};

// エージェントの答え。
const DESIGN: DesignDraft = {
  summary: "Add a search box",
  approach: "Filter the list.",
  files: ["src/list.ts"],
  openQuestions: [],
  split: { children: [], noSplitReason: "The change is small." },
  impact: "None. No other list uses the component.",
  sections: [],
  notApplicable: DESIGN_SECTION_KINDS,
  decision: {
    irreversible: [],
    personSteps: [],
    notDoing: [],
    alternatives: [],
  },
};

const SCREEN: DesignDraft = {
  ...DESIGN,
  sections: [{ kind: "screen", text: "A box above the list." }],
  notApplicable: DESIGN_SECTION_KINDS.filter((kind) => kind !== "screen"),
};

const SPLIT: DesignDraft = {
  ...DESIGN,
  split: {
    children: [1, 2].map((order) => ({
      title: `Child ${order}`,
      description: `Part ${order}.`,
      criteria: [order],
      order,
      dependsOn: [],
    })),
    noSplitReason: "",
  },
};

// 要件の番号を証拠にした反論。番号は、本物のファイルがなくても確かめられる。
const objection = (label: ObjectionDraft["label"]): ObjectionDraft => ({
  label,
  about: "approach",
  title: "The filter drops the tags",
  body: "A tag that is no title never matches.",
  evidence: ["受け入れ条件 2"],
});

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

type Setup = {
  /** エージェントが書く設計。省くと、分けず、決まっていない点のない設計。 */
  readonly design?: DesignDraft;
  /** 2回目から後に書く設計。省くと、`design` と同じ。 */
  readonly redoneDesign?: DesignDraft;
  /** 反証役が書く反論。省くと、反論なし。 */
  readonly objections?: readonly ObjectionDraft[];
  /** 反論のすべてへの答え。直したと答えると、要約だけを変えた設計を返す。省くと、答えの形に合わない。 */
  readonly answered?: ObjectionAnswer["status"];
  /** 見本を頼まれたときの、決まっていない点。省くと、ない。 */
  readonly mockupPoints?: readonly string[];
  /** 要点を頼まれたときの、決まっていない点から作った問い。省くと、ない。 */
  readonly questions?: OverviewDraft["questions"];
  /** 人が見本の直しを頼んだ後の、答え。省くと、文を「Revised」に変えた、決まっていない点のない見本。 */
  readonly revised?: unknown;
  /** 実装が変えたファイル。省くと、差分がなく、PR 前のレビューを見送る。 */
  readonly changedPath?: string;
  /** 人がパターンを選んだタスクにする。省くと、誰も選んでおらず、ファクトリーが判断する。 */
  readonly chosenByHuman?: true;
  /** 判断で得る所見のうち、大きい変更と違う所。省くと、大きい変更の所見だけである。 */
  readonly findings?: Partial<PatternFindings>;
};

function world(setup: Setup = {}) {
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  const requirements = createSqliteRunRequirementsRepository(db);
  const designs = createSqliteRunDesignRepository(db);
  const designRefutations = createSqliteDesignRefutationRepository(db);
  const requirementsRedos = createSqliteRequirementsRedoRepository(db);
  const designRedos = createSqliteDesignRedoRepository(db);
  const mockupRevisions = createSqliteMockupRevisionRepository(db);
  const splits = createSqliteWorkItemSplitRepository(db);
  createSqliteProductRepository(db, { clock: systemClock, entry: "api" }).add({
    id: "web",
    name: "Web",
    createdAt: AT,
    updatedAt: AT,
  });
  items.add({
    id: "item-1",
    title: "Add search",
    kind: "feature",
    description: "Search the posts.",
    productId: "web",
    repository: "acme/web",
    source: "github_issue",
    status: "todo",
    causedBy: null,
    pattern: setup.chosenByHuman === true ? "requirements_design_first" : null,
    patternChosenBy: setup.chosenByHuman === true ? "human" : null,
    createdAt: AT,
    updatedAt: AT,
  });

  let nextId = 0;
  const ids = {
    generate: () => {
      nextId += 1;
      return `id-${nextId}`;
    },
  };
  const router = createRouteWorkItemPatterns({
    ...createToollessDepsForTest({
      status: {
        login: async () => ({ loggedIn: true, expiresAt: null }),
        lastRateLimit: () => null,
        recordRateLimit: () => {},
      },
      runs,
      workItems: items,
      settings: { get: () => ({ ...DEFAULT_FACTORY_SETTINGS, autoRun: true }) },
      clock: { now: () => AT },
      hold: { active: () => false },
      agent: {
        run: async () => ({
          kind: "completed",
          sessionId: "s1",
          totalCostUsd: 0.05,
          resultText: "Done.",
          structuredOutput: {
            ...LARGE,
            ...setup.findings,
            defectReport: false,
            reason: "large",
          },
          durationMs: 10,
          rateLimit: null,
        }),
      },
      extensions: {
        writeBundled: async (dir) => ({
          dir: `${dir}/ext`,
          expected: {
            tools: [],
            disallowedTools: [],
            mcpServers: [],
            pluginName: "afk",
            skills: [],
            agents: [],
            permissionMode: "bypassPermissions",
          },
          record: [],
          findChange: async () => undefined,
        }),
      },
      logError: () => {},
    }),
    workItems: items,
    images: createSqliteWorkItemImageRepository(db),
    runs,
    products: {
      list: () => [{ id: "web", name: "Web", repositories: ["acme/web"] }],
      findRunLimits: () => undefined,
    },
    format: PATTERN_ROUTING_FORMAT,
    ids,
    log: () => {},
    onSettled: () => {},
  });

  // 文書を書く起動には、本物の形の答えを、2つの受け取り方(形を渡す呼び出しと、文の中の JSON)のどちらでも返す。
  const answer = (value: unknown) => ({
    structuredOutput: value,
    resultText: ["```json", JSON.stringify(value), "```"].join("\n"),
  });
  const launched: AgentRequest["launchLabel"][] = [];
  // 実行を続ける準備の、失敗。入れると、次に続ける実行が、準備で失敗する。
  // `limited` は、次の見本の直しの起動を、この金額と時間を使ったところで、利用の上限で止める。
  const broken: {
    failure?: RunFailure;
    worktree?: false;
    limited?: { readonly costUsd: number | null; readonly durationMs: number };
  } = {};
  // 実行のフォルダに書いた、画面のモックアップ。
  const files: { readonly path: string; readonly text: string }[] = [];
  const prompts: string[] = [];
  // 設計のセッションの費用。本物と同じく、起動ごとに、セッションの合計を返す。
  let designCostUsd = 0;
  const spend = () => (designCostUsd += 0.25);
  // 1つの設計は、考える起動と、書く起動の2回で書く。
  let designLaunches = 0;
  const writtenDesign = () => {
    designLaunches += 1;
    const first = setup.design ?? DESIGN;
    return designLaunches > 2 ? (setup.redoneDesign ?? first) : first;
  };
  const { objections = [], answered, changedPath } = setup;
  const answers = {
    answers: objections.map((_one, index) => ({
      number: index + 1,
      status: answered,
      reason: "Read the filter again.",
    })),
    design:
      answered === "fixed"
        ? { ...(setup.design ?? DESIGN), summary: "Search titles and tags" }
        : null,
  };
  const runWorld = createRunWorld(db, {
    now: () => AT,
    originHead: "a".repeat(40),
    startSha: "b".repeat(40),
    repository: "acme/web",
    branch: "feature/afk-1",
    commits: true,
    agent: (request: AgentRequest) => {
      launched.push(request.launchLabel);
      prompts.push(request.prompt);
      if (request.launchLabel === "defining_requirements") {
        return answer(REQUIREMENTS);
      }
      if (request.launchLabel === "refuting_design") {
        return answer({ objections });
      }
      if (request.launchLabel === "drawing_overview") {
        return answer({ ...PLAIN_OVERVIEW, questions: setup.questions ?? [] });
      }
      if (request.launchLabel === "drawing_mockup") {
        const revising = mockupRevisions
          .listByRun(latest().id)
          .some(({ result }) => result === null);
        const { limited } = broken;
        if (revising && limited !== undefined) {
          delete broken.limited;
          if (limited.costUsd !== null) designCostUsd += limited.costUsd;
          return {
            kind: "usage_limited",
            sessionId: "session-1",
            totalCostUsd: limited.costUsd === null ? null : designCostUsd,
            detail: "limited",
            durationMs: limited.durationMs,
            rateLimit: null,
          };
        }
        return {
          ...answer(
            revising
              ? (setup.revised ?? {
                  html: "<p>Revised</p>",
                  reason: null,
                  assumptions: [],
                  openPoints: [],
                })
              : {
                  html: "<p>After</p>",
                  reason: null,
                  assumptions: [],
                  openPoints: setup.mockupPoints ?? [],
                },
          ),
          totalCostUsd: spend(),
        };
      }
      if (request.launchLabel === "designing") {
        const refuted =
          designRefutations.findByRun(latest().id)?.state === "objected";
        return {
          ...answer(refuted ? answers : writtenDesign()),
          totalCostUsd: spend(),
        };
      }
      if (request.jsonSchema === PR_TEXT_FORMAT.jsonSchema) {
        return answer({
          title: "feat: add search",
          body: "## 何を変えたか\n\n検索",
          omitted: [],
        });
      }
      return undefined;
    },
    git: {
      createWorktree: async () => true,
      hasWorktree: async () => broken.worktree ?? true,
      readFile: async () => {
        if (broken.failure !== undefined) throw broken.failure;
        return "config";
      },
      ...(changedPath === undefined
        ? {}
        : {
            treeDiff: async () => [
              {
                path: changedPath,
                status: "M",
                oldMode: "100644",
                newMode: "100644",
                oldOid: "1".repeat(40),
                newOid: "2".repeat(40),
                added: 1,
                deleted: 0,
              },
            ],
            writeTextDiff: async () => `+++ b/${changedPath}`,
          }),
    },
    deps: {
      runSessions: createSqliteRunSessionRepository(db),
      runRequirements: requirements,
      runDesigns: designs,
      designRefutations,
      splits,
      requirementsRedos,
      designRedos,
      requirementsFormat: REQUIREMENTS_FORMAT,
      designFormat: DESIGN_FORMAT,
      designRefutationFormat: DESIGN_REFUTATION_FORMAT,
      designMockups: createSqliteDesignMockupRepository(db),
      mockupRevisions,
      replaceFile: async (path, text) => {
        files.push({ path, text });
      },
      designMockupFormat: DESIGN_MOCKUP_FORMAT,
      designOverviews: createSqliteDesignOverviewRepository(db),
      designOverviewFormat: DESIGN_OVERVIEW_FORMAT,
      prText: PR_TEXT_FORMAT,
      reviewReport: REVIEW_REPORT_FORMAT,
      pullRequests: {
        addLabel: async () => ({ ok: true, detail: "" }),
        commentWithFiles: async () => ({ ok: true, detail: "" }),
        push: async () => ({ ok: true, detail: "" }),
        create: async () => ({
          ok: true,
          number: 1,
          url: "https://github.com/acme/web/pull/1",
          reused: false,
        }),
        findOpen: async () => undefined,
        rewriteBody: async () => ({ ok: true, detail: "" }),
        state: async () => {
          throw new Error("a new run does not read the pull request");
        },
      },
    },
  });

  const onMayStart = () => {};
  const approve = createApproveGateDocument({
    workItems: items,
    runs,
    runDesigns: designs,
    runRequirements: requirements,
    splits,
    idGenerator: ids,
    git: { hasWorktree: async () => true },
    dirs: { runs: "/data/runs" },
    clock: { now: () => AT },
    onMayStart,
  });
  const redo = createRedoGateDocument({
    workItems: items,
    runs,
    runDesigns: designs,
    runRequirements: requirements,
    designRedos,
    requirementsRedos,
    settings: { get: () => DEFAULT_FACTORY_SETTINGS },
    products: { findRunLimits: () => undefined },
    git: { hasWorktree: async () => true },
    dirs: { runs: "/data/runs" },
    clock: { now: () => AT },
    ids,
    onMayStart,
  });

  const redoMockup = createRedoMockup({
    workItems: items,
    runs,
    runDesigns: designs,
    mockupRevisions,
    settings: { get: () => DEFAULT_FACTORY_SETTINGS },
    products: { findRunLimits: () => undefined },
    git: { hasWorktree: async () => true },
    dirs: { runs: "/data/runs" },
    clock: { now: () => AT },
    onMayStart,
  });

  const cancel = createCancelWorkItem({
    resultAnswersDelegated: () => false,
    workItems: items,
    runs,
    control: { canStop: () => true, stop: () => {} },
    clock: { now: () => AT },
  });
  const uncancel = createUncancelWorkItem({
    workItems: items,
    runs,
    runDesigns: designs,
    runRequirements: requirements,
    designRedos,
    requirementsRedos,
    mockupRevisions,
    git: { hasWorktree: async () => true },
    dirs: { runs: "/data/runs" },
    clock: { now: () => AT },
  });

  const latest = () => {
    const [run] = runs.listByWorkItem("item-1");
    if (run === undefined) throw new Error("no run");
    return run;
  };
  // 判断して、着手し、実行が終わるか止まるまで流す。
  const start = async () => {
    await router.round(new AbortController().signal);
    const item = items.findById("item-1");
    if (item === undefined) throw new Error("no item");
    runs.add({
      id: "run-1",
      workItemId: item.id,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: AT,
      commitSignature: TRAILER,
      extensionRepository: null,
      extensionSha: null,
      pattern: patternOf(item),
    });
    items.setStatus(item.id, "todo", "running", {
      at: AT,
      actor: "factory",
      reason: "start",
      runId: "run-1",
    });
    await runWorld.runWorkItem("run-1");
  };
  // 着手の確かめと同じく、一時停止の実行を進行中に戻して、続きを流す。
  const resume = async () => {
    const run = latest();
    items.setStatus("item-1", "paused", "running", {
      at: AT,
      actor: "factory",
      reason: "resume",
      runId: run.id,
      run: {
        result: "running",
        pauseReason: null,
        pausedAt: null,
        resumeRequestedAt: null,
      },
    });
    await runWorld.runWorkItem(run.id);
  };
  // 分けたサブタスクの、初めのサブタスクに着手して流す。
  const startChild = async () => {
    const [child] = splits.listChildLinks("item-1");
    if (child === undefined) throw new Error("no child");
    runs.add({
      id: "run-child",
      workItemId: child.id,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-child",
      startedAt: AT,
      commitSignature: TRAILER,
      extensionRepository: null,
      extensionSha: null,
      pattern: "implementation",
    });
    items.setStatus(child.id, "todo", "running", {
      at: AT,
      actor: "factory",
      reason: "start",
      runId: "run-child",
    });
    prompts.length = 0;
    await runWorld.runWorkItem("run-child");
  };
  // 設計の確認で止まった実行の、見本だけを直す。
  const revise = (html: string, openPoints: readonly string[]) => {
    const { id: runId } = latest();
    const number = insertMockupRevision(db, {
      runId,
      note: "Move the box.",
      entry: null,
      places: [],
      requestedAt: AT,
    });
    mockupRevisions.finish({
      runId,
      number,
      costUsd: 0.2,
      activeMs: 1000,
      finishedAt: AT,
      outcome: "drawn",
      reason: null,
      html,
      assumptions: [],
      openPoints,
    });
  };
  // 画面が、設計の確認で送る指紋。
  const shown = (): {
    readonly digest: string;
    readonly requirementsDigest: string;
    readonly entry: DecisionEntry;
  } => {
    const design = designs.findLatestOfFlow("run-1");
    const written = requirements.findLatestOfFlow("run-1");
    if (design === undefined || written === undefined) {
      throw new Error("no documents");
    }
    return {
      digest: design.digest,
      requirementsDigest: written.digest,
      entry: "screen",
    };
  };
  const state = () => ({
    status: items.findById("item-1")?.status,
    pause: latest().pauseReason,
  });
  const approvals = () => ({
    requirements:
      requirements.findLatestOfFlow("run-1")?.approvedDigest !== null,
    design: designs.findLatestOfFlow("run-1")?.approvedDigest !== null,
  });

  return {
    items,
    design: () => designs.findLatestOfFlow("run-1"),
    splits,
    launched,
    prompts,
    files,
    start,
    startChild,
    resume,
    revise,
    refutation: () => designRefutations.findByRun(latest().id),
    approve,
    redo,
    redoMockup,
    revisions: () => mockupRevisions.listByRun(latest().id),
    broken,
    cancel: () => cancel("item-1", "human"),
    uncancel: () => uncancel("item-1"),
    /** 実行の残りの時間を、この分にする。 */
    leaveMinutes: (minutes: number) =>
      runs.update(latest().id, {
        activeMs:
          (DEFAULT_FACTORY_SETTINGS.timeLimitMinutes - minutes) * 60_000,
      }),
    latest,
    shown,
    state,
    approvals,
  };
}

describe("a large item from an Issue that the factory routes", () => {
  test("reaches the pull request without a gate, and keeps the documents unapproved", async () => {
    const { start, state, approvals, items } = world();

    await start();

    expect([
      items.findById("item-1")?.pattern,
      state().status,
      approvals(),
    ]).toEqual([
      "requirements_design_first",
      "in_review",
      { requirements: false, design: false },
    ]);
  });

  test("stops after the design of a change that is hard to undo, even with nothing else to look at", async () => {
    const { start, state } = world({ findings: { hardToUndo: true } });

    await start();

    expect(state()).toEqual({ status: "paused", pause: "design_review" });
  });

  test("stops after a design that tells how to move and go back, even when the judgement missed it", async () => {
    const { start, state } = world({
      design: {
        ...DESIGN,
        sections: [{ kind: "migration", text: "Copy, then switch." }],
        notApplicable: DESIGN_SECTION_KINDS.filter(
          (kind) => kind !== "migration",
        ),
      },
    });

    await start();

    expect(state()).toEqual({ status: "paused", pause: "design_review" });
  });

  test("stops after a design that names something that cannot be undone, even when the judgement missed it", async () => {
    const { start, state } = world({
      design: {
        ...DESIGN,
        decision: {
          irreversible: ["The old notes are deleted."],
          personSteps: [],
          notDoing: [],
          alternatives: [],
        },
      },
    });

    await start();

    expect(state()).toEqual({ status: "paused", pause: "design_review" });
  });

  test.each([
    ["a MUST objection that the design agent declined", "must", "declined"],
    ["a MUST objection that got no answer", "must", undefined],
  ] as const)(
    "stops after the design that leaves %s",
    async (_name, label, answered) => {
      const { start, state } = world({
        objections: [objection(label)],
        ...(answered === undefined ? {} : { answered }),
      });

      await start();

      expect(state()).toEqual({ status: "paused", pause: "design_review" });
    },
  );

  test.each([
    ["the MUST objection was fixed", "must", "fixed"],
    ["only a NITS objection is left", "nits", "declined"],
  ] as const)(
    "reaches the pull request when %s",
    async (_name, label, answered) => {
      const { start, state } = world({
        objections: [objection(label)],
        answered,
      });

      await start();

      expect(state().status).toBe("in_review");
    },
  );

  test("takes the design that the agent fixed after the objections as the design of the run", async () => {
    const { start, design } = world({
      objections: [objection("must")],
      answered: "fixed",
    });

    await start();

    expect(design()?.summary).toBe("Search titles and tags");
  });

  test("stops once after the design with a point open, and one approval takes both documents to the pull request", async () => {
    const { start, resume, approve, shown, state, approvals } = world({
      design: { ...DESIGN, openQuestions: ["Which component?"] },
    });
    await start();
    const stopped = state();

    const approved = await approve("design", "item-1", "run-1", shown());
    const afterApproval = approvals();
    await resume();

    expect([stopped, approved, afterApproval, state().status]).toEqual([
      { status: "paused", pause: "design_review" },
      { ok: true },
      { requirements: true, design: true },
      "in_review",
    ]);
  });

  test("hands the answer that a person gave with the approval to the implementation", async () => {
    const { start, resume, approve, shown, prompts } = world({
      design: { ...DESIGN, openQuestions: ["Which component?"] },
      questions: [
        {
          text: "Which one?",
          options: ["The list", "The page"],
          recommended: 1,
          reason: "It is small.",
          points: [1],
          when: null,
          redoOptions: [],
        },
      ],
    });
    await start();
    await approve("design", "item-1", "run-1", {
      ...shown(),
      answers: [{ question: 0, answer: "The page" }],
    });
    prompts.length = 0;

    await resume();

    expect(prompts[0]).toContain(
      "Which component? → 人の答え: 「Which one?」には「The page」\n",
    );
  });

  test("draws a mockup of a design that changes a screen, and does not stop for it", async () => {
    const { start, state, design } = world({ design: SCREEN });

    await start();

    expect([state().status, design()?.mockup?.outcome]).toEqual([
      "in_review",
      "drawn",
    ]);
  });

  test("stops for a point that the mockup left open, and draws no other mockup after the approval", async () => {
    const { start, resume, approve, shown, state, design, launched } = world({
      design: SCREEN,
      mockupPoints: ["Should the count show?"],
    });
    await start();
    const stopped = [state(), design()?.openQuestions];
    // 設計を書く起動と、見本を書かせる起動の数。
    const designLaunches = () =>
      launched.filter(
        (label) => label === "designing" || label === "drawing_mockup",
      ).length;
    const before = designLaunches();

    const approved = await approve("design", "item-1", "run-1", shown());
    await resume();

    expect([
      stopped,
      approved,
      designLaunches() - before,
      state().status,
    ]).toEqual([
      [
        { status: "paused", pause: "design_review" },
        ["Should the count show?"],
      ],
      { ok: true },
      0,
      "in_review",
    ]);
  });

  test("hands the mockup to the implementation as a file, and not its HTML", async () => {
    const { start, prompts, launched, files, latest } = world({
      design: SCREEN,
    });

    await start();

    const prompt = prompts[launched.indexOf("implementing")] ?? "";
    const path = `/data/runs/${latest().id}/mockup.html`;
    expect([
      files.some((file) => file.path === path && file.text === "<p>After</p>"),
      prompt.includes(path),
      prompt.includes("<p>After</p>"),
    ]).toEqual([true, true, false]);
  });

  test.each([
    ["hands the mockup of the parent to a child that takes the screens", 1],
    ["keeps the mockup of the parent from a child that takes no screen", 2],
  ] as const)("%s", async (_name, taker) => {
    const { start, startChild, approve, shown, prompts } = world({
      design: {
        ...SPLIT,
        sections: SCREEN.sections,
        notApplicable: SCREEN.notApplicable,
        split: {
          noSplitReason: "",
          children: SPLIT.split.children.map((child) => ({
            ...child,
            sections: child.order === taker ? ["screen"] : [],
          })),
        },
      },
    });
    await start();
    await approve("design", "item-1", "run-1", shown());

    await startChild();

    expect(prompts[0]?.includes("/data/runs/run-child/mockup.html")).toBe(
      taker === 1,
    );
  });

  test("hands the mockup that the person saw to the redo of the design", async () => {
    const { start, resume, redo, shown, prompts, latest } = world({
      design: { ...SCREEN, openQuestions: ["Which component?"] },
    });
    await start();
    await redo("design", "item-1", "run-1", {
      digest: shown().digest,
      note: "Move the box.",
      entry: "screen",
    });
    prompts.length = 0;

    await resume();

    expect(prompts[0]).toContain(
      `前の設計には、画面のモックアップがありました。人は、このモックアップも見て注文を書いています。\`/data/runs/${latest().id}/mockup.html\``,
    );
  });

  test("keeps the design and the refutation when only the mockup is revised, but for the points of the mockup", async () => {
    const { start, revise, design, refutation } = world({
      design: { ...SCREEN, openQuestions: ["Which component?"] },
      objections: [objection("nits")],
      answered: "declined",
      mockupPoints: ["Should the count show?"],
    });
    await start();
    const before = { design: design(), refutation: refutation() };

    revise("<p>Revised</p>", ["Should the box stay?"]);

    expect(design()).toEqual(
      expect.objectContaining({
        ...before.design,
        openQuestions: ["Which component?", "Should the box stay?"],
        digest: expect.any(String),
        mockupVersion: 1,
      }),
    );
    expect(refutation()).toEqual(before.refutation);
  });

  test("refuses the approval of the mockup before, and hands the approved revision to the implementation and the pre-PR review", async () => {
    const {
      start,
      resume,
      revise,
      approve,
      shown,
      files,
      latest,
      state,
      prompts,
      launched,
    } = world({
      design: SCREEN,
      mockupPoints: ["Should the count show?"],
      changedPath: "src/list.tsx",
    });
    await start();
    const seenBefore = shown();
    revise("<p>Revised</p>", []);

    const refused = await approve("design", "item-1", "run-1", seenBefore);
    const approved = await approve("design", "item-1", "run-1", shown());
    await resume();

    const path = `/data/runs/${latest().id}/mockup.html`;
    const told = (label: AgentRequest["launchLabel"]) =>
      prompts.some(
        (prompt, index) => launched[index] === label && prompt.includes(path),
      );
    expect([refused, approved, state().status]).toEqual([
      { ok: false, reason: "conflict" },
      { ok: true },
      "in_review",
    ]);
    expect([told("implementing"), told("pre_reviewing")]).toEqual([true, true]);
    // 実装の頼みの前と、レビューの頼みの前に、1回ずつ書く。
    expect(files).toEqual([
      { path, text: "<p>Revised</p>" },
      { path, text: "<p>Revised</p>" },
    ]);
  });

  test("hands the approved revision to a child that takes the screens", async () => {
    const { start, startChild, revise, approve, shown, files } = world({
      design: {
        ...SPLIT,
        sections: SCREEN.sections,
        notApplicable: SCREEN.notApplicable,
        split: {
          noSplitReason: "",
          children: SPLIT.split.children.map((child) => ({
            ...child,
            sections: ["screen"],
          })),
        },
      },
    });
    await start();
    revise("<p>Revised</p>", []);
    await approve("design", "item-1", "run-1", shown());

    await startChild();

    expect(files).toContainEqual({
      path: "/data/runs/run-child/mockup.html",
      text: "<p>Revised</p>",
    });
  });

  test("hands the latest revision to the redo of the design", async () => {
    const { start, resume, revise, redo, shown, files, latest } = world({
      design: { ...SCREEN, openQuestions: ["Which component?"] },
    });
    await start();
    revise("<p>Revised</p>", []);
    revise("<p>Revised again</p>", []);
    await redo("design", "item-1", "run-1", {
      digest: shown().digest,
      note: "Move the box.",
      entry: "screen",
    });
    files.length = 0;

    await resume();

    expect([latest().attempt, files[0]]).toEqual([
      2,
      {
        path: `/data/runs/${latest().id}/mockup.html`,
        text: "<p>Revised again</p>",
      },
    ]);
  });

  test("adds the children with one approval of both documents when the design splits it", async () => {
    const { start, approve, shown, state, approvals, splits } = world({
      design: SPLIT,
    });
    await start();

    await approve("design", "item-1", "run-1", shown());

    expect([
      state().status,
      approvals(),
      splits.listChildren("item-1").length,
    ]).toEqual(["awaiting_children", { requirements: true, design: true }, 2]);
  });

  test("hands the constraints and the impact that a person approved to the implementation of a child", async () => {
    const { start, startChild, approve, shown, prompts } = world({
      design: SPLIT,
    });
    await start();
    await approve("design", "item-1", "run-1", shown());

    await startChild();

    expect([
      prompts[0]?.match(/<parent-constraints-[^>]+>\n(.+)/)?.[1],
      prompts[0]?.match(/<parent-impact-[^>]+>\n(.+)/)?.[1],
    ]).toEqual([
      "Keep the order of the list.",
      "None. No other list uses the component.",
    ]);
  });

  test("redoes the requirements from the design gate, and stops only after the new design", async () => {
    const { start, resume, redo, shown, state, latest, launched } = world({
      design: { ...DESIGN, openQuestions: ["Which component?"] },
    });
    await start();
    launched.length = 0;

    const redone = await redo("requirements", "item-1", "run-1", {
      digest: shown().requirementsDigest,
      note: "Include the empty state.",
      entry: "screen",
    });
    await resume();

    expect([redone, state(), latest().attempt, [...new Set(launched)]]).toEqual(
      [
        { ok: true },
        { status: "paused", pause: "design_review" },
        2,
        [
          "defining_requirements",
          "designing",
          "refuting_design",
          "drawing_overview",
        ],
      ],
    );
  });

  test("shows the result of a redo of the design, though nothing is left open", async () => {
    const { start, resume, redo, shown, state, latest, approve, approvals } =
      world({
        design: { ...DESIGN, openQuestions: ["Which component?"] },
        redoneDesign: DESIGN,
      });
    await start();
    await redo("design", "item-1", "run-1", {
      digest: shown().digest,
      note: "Keep it small.",
      entry: "screen",
    });
    await resume();
    const redone = state();

    // 設計を書き直した実行の要件は、前の実行の行にある。承認は、そこに書く。
    await approve("design", "item-1", latest().id, shown());

    expect([redone, approvals()]).toEqual([
      { status: "paused", pause: "design_review" },
      { requirements: true, design: true },
    ]);
  });

  test("refuses an approval with a digest of requirements that the screen did not show", async () => {
    const { start, approve, shown, approvals } = world({ design: SPLIT });
    await start();

    const refused = await approve("design", "item-1", "run-1", {
      digest: shown().digest,
      requirementsDigest: "e".repeat(64),
      entry: "screen",
    });

    expect([refused, approvals()]).toEqual([
      { ok: false, reason: "conflict" },
      { requirements: false, design: false },
    ]);
  });
});

describe("a large item whose pattern a human chose", () => {
  test("stops after the requirements and again after the design", async () => {
    const { start, resume, approve, shown, state, latest } = world({
      chosenByHuman: true,
    });
    await start();
    const first = state().pause;

    const digest =
      createSqliteRunRequirementsRepository(db).findByRun("run-1")?.digest ??
      "";
    await approve("requirements", "item-1", latest().id, {
      digest,
      entry: "screen",
    });
    await resume();
    const second = state().pause;
    await approve("design", "item-1", "run-1", {
      digest: shown().digest,
      entry: "screen",
    });
    await resume();

    expect([first, second, state().status]).toEqual([
      "requirements_review",
      "design_review",
      "in_review",
    ]);
  });
});

describe("a revision of the mockup that a person asks for at the gate of the design", () => {
  const PLACE = {
    number: 1,
    label: "Search",
    heading: "After",
    tag: "p",
    nth: 1,
    html: "<p>After</p>",
  };
  const STOPPED = { status: "paused", pause: "design_review" } as const;

  // 設計の確認で止め、見本の直しを頼む。見本の決まっていない点だけで止まるので、直した見本に点がなければ、ほかに止まる理由はない。
  async function asked(setup: Setup = {}) {
    const given = world({
      design: SCREEN,
      mockupPoints: ["Which side?"],
      ...setup,
    });
    await given.start();
    const { digest } = given.shown();
    const before = {
      digest,
      design: given.design(),
      refutation: given.refutation(),
      costUsd: given.latest().costUsd,
    };
    const answer = await given.redoMockup("item-1", "run-1", {
      digest,
      note: "Move the box.",
      entry: "screen",
      places: [PLACE],
    });
    return { ...given, before, answer };
  }

  test("waits to be started by the factory", async () => {
    const { answer, state } = await asked();

    expect([answer, state()]).toEqual([
      { ok: true },
      { status: "paused", pause: "mockup_redo" },
    ]);
  });

  test("stops again with the revised mockup, though nothing else is left to look at", async () => {
    const { resume, state, design, items } = await asked();

    await resume();

    expect([
      state(),
      design()?.mockupVersion,
      design()?.openQuestions,
      items.lastStatusChange("item-1")?.reason,
    ]).toEqual([STOPPED, 1, [], "mockup_returned"]);
  });

  test("keeps the words of the design and the refutation", async () => {
    const { resume, before, design, refutation } = await asked();

    await resume();

    expect([design(), refutation()]).toEqual([
      expect.objectContaining({
        summary: before.design?.summary,
        approach: before.design?.approach,
        details: before.design?.details,
      }),
      before.refutation,
    ]);
  });

  test("hands the note, the place, and the file of the current mockup to the agent", async () => {
    const { resume, prompts } = await asked();
    prompts.length = 0;

    await resume();

    const [prompt = ""] = prompts;
    expect(
      [
        "Move the box.",
        '"label": "Search"',
        "/data/runs/run-1/mockup.html",
        "A box above the list.",
        "Which side?",
      ].filter((part) => !prompt.includes(part)),
    ).toEqual([]);
  });

  test("records what the revision spent once, in the revision and in the run", async () => {
    const { resume, before, latest, revisions } = await asked();

    await resume();

    const [revision] = revisions();
    expect(revision?.costUsd).toBeGreaterThan(0);
    expect(latest().costUsd - before.costUsd).toBeCloseTo(
      revision?.costUsd ?? 0,
    );
  });

  test("refuses the approval, a revision, and a redo from the screen of the mockup before, and goes on after the approval of the new one", async () => {
    const given = await asked();
    await given.resume();
    const old = given.before.digest;
    const input = {
      digest: old,
      note: "Again.",
      entry: "screen",
      places: [],
    } as const;
    const conflict = { ok: false, reason: "conflict" } as const;

    expect([
      await given.approve("design", "item-1", "run-1", {
        ...given.shown(),
        digest: old,
      }),
      await given.redoMockup("item-1", "run-1", input),
      await given.redo("design", "item-1", "run-1", input),
      given.state(),
    ]).toEqual([
      expect.objectContaining({ ok: false }),
      conflict,
      conflict,
      STOPPED,
    ]);

    await given.approve("design", "item-1", "run-1", given.shown());
    await given.resume();
    expect([given.state().status, given.files.at(-1)?.text]).toEqual([
      "in_review",
      "<p>Revised</p>",
    ]);
  });

  test("stops with the mockup before when the note goes against the design", async () => {
    const { resume, state, design, revisions, before } = await asked({
      revised: {
        html: null,
        reason: "The design keeps the box there.",
        assumptions: [],
        openPoints: [],
      },
    });

    await resume();

    expect([state(), design()?.digest, revisions()[0]?.result]).toEqual([
      STOPPED,
      before.digest,
      { outcome: "declined", reason: "The design keeps the box there." },
    ]);
  });

  test("stops with the mockup before when the run cannot be prepared, and tells why", async () => {
    const { resume, state, design, revisions, before, broken, items } =
      await asked();
    broken.failure = new RunFailure("setup_failed", "secret words");

    await resume();

    expect([
      state(),
      design()?.digest,
      revisions()[0]?.result,
      items.lastStatusChange("item-1")?.reason,
    ]).toEqual([
      STOPPED,
      before.digest,
      { outcome: "failed", reason: "setup_failed" },
      "mockup_returned",
    ]);
  });

  // 直しが使う前と、金額と時間を使った後と、時間だけを使った後(金額が返らない止まり方)。
  const SPENT = [
    ["before it spent anything", undefined],
    ["after it spent money and time", { costUsd: 0.5, durationMs: 180_000 }],
    ["after it spent time only", { costUsd: null, durationMs: 180_000 }],
  ] as const;
  const usedOf = (limited: (typeof SPENT)[number][1]) => ({
    costUsd: expect.closeTo(limited?.costUsd ?? 0),
    activeMs: limited?.durationMs ?? 0,
  });
  // 直しを始め、利用の上限で止める。使う前の場面では、始めない。
  async function limitedBy(limited: (typeof SPENT)[number][1]) {
    const given = await asked();
    if (limited !== undefined) {
      given.broken.limited = limited;
      await given.resume();
      expect(given.state().pause).toBe("usage_limit");
    }
    return given;
  }

  test.each(SPENT)(
    "fails the run, and closes the revision with what it spent, when the worktree is gone %s",
    async (_name, limited) => {
      const { resume, items, latest, broken, revisions } =
        await limitedBy(limited);
      broken.worktree = false;

      await resume();

      expect([
        items.findById("item-1")?.status,
        latest().failureKind,
        latest().pauseReason,
        revisions()[0],
      ]).toEqual([
        "failed",
        "worktree_missing",
        null,
        expect.objectContaining({
          result: { outcome: "failed", reason: "worktree_missing" },
          finishedAt: AT,
          ...usedOf(limited),
        }),
      ]);
    },
  );

  test.each(SPENT)(
    "fails the run, and closes the revision with what it spent, when the design cannot be read back %s",
    async (_name, limited) => {
      const { resume, items, latest, revisions } = await limitedBy(limited);
      db.run(sql`UPDATE run_designs SET design = '[' WHERE run_id = 'run-1'`);

      await resume();

      expect([
        items.findById("item-1")?.status,
        latest().result,
        revisions()[0],
      ]).toEqual([
        "failed",
        "failed",
        expect.objectContaining({
          result: { outcome: "failed", reason: "no_design" },
          finishedAt: AT,
          ...usedOf(limited),
        }),
      ]);
    },
  );

  test.each(SPENT)(
    "tells what the revision spent when it is canceled %s, and goes on with it after the cancel is undone",
    async (_name, limited) => {
      const { cancel, uncancel, resume, latest, revisions, state } =
        await limitedBy(limited);

      cancel();

      expect([latest().result, revisions()[0]]).toEqual([
        "canceled",
        expect.objectContaining({
          result: null,
          finishedAt: null,
          ...usedOf(limited),
        }),
      ]);

      await uncancel();
      await resume();
      expect([state(), revisions()[0]]).toEqual([
        STOPPED,
        expect.objectContaining({
          result: { outcome: "drawn", reason: null },
          // 続きの起動は2回で、1回に0.25米ドルと1秒を使う。
          costUsd: expect.closeTo((limited?.costUsd ?? 0) + 0.5),
          activeMs: (limited?.durationMs ?? 0) + 2000,
        }),
      ]);
    },
  );

  // 始めるのに要る残りは15分である。17分で始め、3分使うと、14分になる。
  test.each([
    ["only the time", null, 180_000],
    ["the money and the time", 0.1, 180_000],
    ["neither", null, 0],
  ])(
    "goes on with a revision that stopped with %s recorded, though too little time is left to start one",
    async (_name, costUsd, durationMs) => {
      const { resume, broken, revisions, leaveMinutes } = await asked();
      leaveMinutes(17);
      broken.limited = { costUsd, durationMs };
      await resume();

      await resume();

      expect(revisions()[0]?.result).toEqual({
        outcome: "drawn",
        reason: null,
      });
    },
  );

  test("hands the note and the place of the revision before to the next one, and refuses a third", async () => {
    const { resume, prompts, redoMockup, shown } = await asked();
    await resume();
    const again = () =>
      redoMockup("item-1", "run-1", {
        digest: shown().digest,
        note: "Make it wide.",
        entry: "screen",
        places: [{ ...PLACE, label: "Save" }],
      });
    const second = await again();
    prompts.length = 0;
    await resume();

    expect([second, await again()]).toEqual([
      { ok: true },
      { ok: false, reason: "conflict" },
    ]);
    expect(prompts[0]).toMatch(/<human-note-earlier-[^>]+>\nMove the box\.\n/);
    const labelIn = (tag: string) =>
      new RegExp(`<${tag}-(?!earlier)[^>]+>[^<]*"label": "([^"]+)"`).exec(
        prompts[0] ?? "",
      )?.[1];
    expect([
      labelIn("mockup-places-earlier"),
      labelIn("mockup-places"),
    ]).toEqual(["Search", "Save"]);
  });
});
