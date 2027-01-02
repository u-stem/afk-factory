import { describe, expect, test } from "bun:test";

import { createApproveGateDocument } from "@/server/application/approve-gate-document";
import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import type { RunDesign } from "@/server/domain/design";
import { PLAIN_OVERVIEW } from "@/server/domain/design-overview.test-support";
import type { QuestionAnswer } from "@/server/domain/gate-answers";
import {
  GATE_DOCUMENT_NAMES,
  GATE_DOCUMENTS,
  type GateDocument,
} from "@/server/domain/gate-document";
import type { RunRequirements } from "@/server/domain/requirements";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const AT = new Date("2026-12-06T09:00:00.000Z");
const DIGEST = "d".repeat(64);

const BASE_RUN: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-1",
  startedAt: AT,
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

// 文書の記録のうち、承認が見る欄。要件と設計で同じである。
type Recorded = {
  readonly digest: string;
  readonly approvedAt: Date | null;
  readonly approvedDigest: string | null;
};

// 承認が見ない欄を足して、要件と設計の記録にする。
function asRequirements(recorded: Recorded): RunRequirements {
  return {
    ...recorded,
    approvedEntry: null,
    runId: "run-1",
    summary: "Search the posts by title",
    acceptanceCriteria: ["The list narrows to matching titles"],
    constraints: [],
    outOfScope: [],
    openQuestions: [],
    costUsd: 0.5,
    activeMs: 4000,
    createdAt: AT,
  };
}

function asDesign(recorded: Recorded): RunDesign {
  return {
    ...recorded,
    approvedEntry: null,
    runId: "run-1",
    summary: "Add a search box",
    approach: "Filter the posts by title.",
    files: [],
    openQuestions: [],
    costUsd: 0.5,
    activeMs: 4000,
    createdAt: AT,
  };
}

const RECORDED: Recorded = {
  digest: DIGEST,
  approvedAt: null,
  approvedDigest: null,
};

const NOW = new Date("2026-12-06T09:10:00.000Z");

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

function setUpFor(
  document: GateDocument,
  options: {
    readonly run?: Run;
    readonly status?: WorkItemStatus | null;
    readonly recorded?: Recorded | null;
    readonly worktree?: boolean;
    readonly written?: boolean;
    // 作業のフォルダを確かめて待つ間に、ほかの要求が書き換えた後の値。
    readonly runAfterCheck?: Run;
    readonly statusAfterCheck?: WorkItemStatus;
    readonly recordedAfterCheck?: Recorded | null;
  } = {},
) {
  const changes: [WorkItemStatus, WorkItemStatus, StatusChange][] = [];
  const worktrees: string[] = [];
  const started = { count: 0 };
  const state = {
    status: options.status === undefined ? "paused" : options.status,
    recorded: options.recorded === undefined ? RECORDED : options.recorded,
    run: options.run ?? waitingOf(document),
  };
  const use = createApproveGateDocument({
    workItems: {
      findById: () =>
        state.status === null ? undefined : { ...ITEM, status: state.status },
      setStatus: (_id, from, to, change) => {
        changes.push([from, to, change]);
        return options.written ?? true;
      },
      approveSplit: () => false,
    },
    runs: { findById: () => state.run },
    // 確かめる文書の保存先だけが、記録を持つ。もう一方は、何も持たない。
    runDesigns: {
      findByRun: () =>
        document === "design" && state.recorded !== null
          ? asDesign(state.recorded)
          : undefined,
    },
    runRequirements: {
      findByRun: () =>
        document === "requirements" && state.recorded !== null
          ? asRequirements(state.recorded)
          : undefined,
      findLatestOfFlow: () => undefined,
    },
    splits: { findByParent: () => undefined },
    idGenerator: { generate: () => "child-1" },
    git: {
      hasWorktree: async (path) => {
        worktrees.push(path);
        state.run = options.runAfterCheck ?? state.run;
        state.status = options.statusAfterCheck ?? state.status;
        state.recorded =
          options.recordedAfterCheck === undefined
            ? state.recorded
            : options.recordedAfterCheck;
        return options.worktree ?? true;
      },
    },
    dirs: { runs: "/data/runs" },
    clock: { now: () => NOW },
    onMayStart: () => {
      started.count += 1;
    },
  });
  const approve = (
    workItemId: string,
    runId: string,
    input: { readonly digest: string; readonly entry?: DecisionEntry },
  ) => use(document, workItemId, runId, { entry: "screen", ...input });
  return { approve, changes, worktrees, started };
}

// 文書の門で止めた実行。
function waitingOf(document: GateDocument): Run {
  return {
    ...BASE_RUN,
    phase: GATE_DOCUMENTS[document].phase,
    pauseReason: GATE_DOCUMENTS[document].reviewReason,
  };
}

describe.each(GATE_DOCUMENT_NAMES)(
  "createApproveGateDocument for the %s",
  (document) => {
    const WAITING = waitingOf(document);
    const setUp = (options: Parameters<typeof setUpFor>[1] = {}) =>
      setUpFor(document, options);

    test("writes the approval of the digest that the person saw", async () => {
      const { approve, changes } = setUp();

      await approve("item-1", "run-1", { digest: DIGEST });

      expect(changes[0]?.[2].approval).toEqual({
        document,
        digest: DIGEST,
        entry: "screen",
      });
    });

    test.each(["mcp", "phone"] as const)(
      "writes that the approval came from %s",
      async (entry) => {
        const { approve, changes } = setUp();

        await approve("item-1", "run-1", { digest: DIGEST, entry });

        expect(changes[0]?.[2].approval?.entry).toBe(entry);
      },
    );

    test("writes the approval, the history and the resume request in one change of the status", async () => {
      const { approve, changes } = setUp();

      await approve("item-1", "run-1", { digest: DIGEST });

      expect(changes).toEqual([
        [
          "paused",
          "paused",
          {
            at: NOW,
            actor: "human",
            reason: GATE_DOCUMENTS[document].approved,
            runId: "run-1",
            run: { resumeRequestedAt: NOW } satisfies RunChanges,
            approval: { document, digest: DIGEST, entry: "screen" },
          },
        ],
      ]);
    });

    test("keeps an earlier resume request", async () => {
      const earlier = new Date("2026-12-06T09:05:00.000Z");
      const { approve, changes } = setUp({
        run: { ...WAITING, resumeRequestedAt: earlier },
      });

      await approve("item-1", "run-1", { digest: DIGEST });

      expect(changes[0]?.[2].run?.resumeRequestedAt).toEqual(earlier);
    });

    test("asks to start after the approval", async () => {
      const { approve, started } = setUp();

      await approve("item-1", "run-1", { digest: DIGEST });

      expect(started.count).toBe(1);
    });

    test("checks the worktree of the run", async () => {
      const { approve, worktrees } = setUp();

      await approve("item-1", "run-1", { digest: DIGEST });

      expect(worktrees).toEqual(["/data/runs/run-1/worktree"]);
    });

    test("checks the worktree of the first run of the chain for a continuation run", async () => {
      const { approve, worktrees } = setUp({
        run: { ...WAITING, id: "run-2", continuesRunId: "run-1" },
      });

      await approve("item-1", "run-2", { digest: DIGEST });

      expect(worktrees).toEqual(["/data/runs/run-1/worktree"]);
    });

    test("does nothing again for a document already approved and resumed", async () => {
      const { approve, changes } = setUp({
        run: { ...WAITING, resumeRequestedAt: NOW },
        recorded: { ...RECORDED, approvedAt: NOW, approvedDigest: DIGEST },
      });

      const result = await approve("item-1", "run-1", { digest: DIGEST });

      expect({ result, changes }).toEqual({
        result: { ok: true },
        changes: [],
      });
    });

    test("does not write the approval again when the document was approved but nobody asked to resume", async () => {
      const { approve, changes } = setUp({
        recorded: { ...RECORDED, approvedAt: NOW, approvedDigest: DIGEST },
      });

      await approve("item-1", "run-1", { digest: DIGEST });

      expect(changes[0]?.[2].approval).toBeUndefined();
    });

    test("asks to resume when the document was approved but nobody asked to resume", async () => {
      const { approve, changes } = setUp({
        recorded: { ...RECORDED, approvedAt: NOW, approvedDigest: DIGEST },
      });

      await approve("item-1", "run-1", { digest: DIGEST });

      expect(changes[0]?.[2].run).toEqual({ resumeRequestedAt: NOW });
    });

    test.each<[string, Parameters<typeof setUp>[0], string]>([
      ["another digest", {}, "e".repeat(64)],
      ["the item not paused", { status: "canceled" }, DIGEST],
      ["no worktree", { worktree: false }, DIGEST],
      ["the item moved while approving", { written: false }, DIGEST],
      [
        "a pause by the user",
        { run: { ...WAITING, pauseReason: "user" } },
        DIGEST,
      ],
      [
        "a pause for the CI files",
        { run: { ...WAITING, pauseReason: "ci_files_changed" } },
        DIGEST,
      ],
      [
        "a pause at the gate of the other document",
        {
          run: {
            ...WAITING,
            pauseReason:
              document === "design" ? "requirements_review" : "design_review",
          },
        },
        DIGEST,
      ],
      [
        "a run that is not paused",
        { run: { ...WAITING, result: "running" } },
        DIGEST,
      ],
      ["a run without the document", { recorded: null }, DIGEST],
      // 要件のやり直しは、前の実行を中止で終え、一時停止の理由を消す。古い実行の文書は、承認できない。
      [
        "a run that a redo of the requirements ended",
        { run: { ...WAITING, result: "canceled", pauseReason: null } },
        DIGEST,
      ],
    ])("refuses the approval (%s)", async (_case, options, digest) => {
      const { approve } = setUp(options);

      expect(await approve("item-1", "run-1", { digest })).toEqual({
        ok: false,
        reason: "conflict",
      });
    });

    test("writes nothing for an approval that it refuses", async () => {
      const { approve, changes } = setUp();

      await approve("item-1", "run-1", { digest: "e".repeat(64) });

      expect(changes).toEqual([]);
    });

    test("returns not found for an unknown item", async () => {
      const { approve } = setUp({ status: null });

      expect(await approve("item-1", "run-1", { digest: DIGEST })).toEqual({
        ok: false,
        reason: "not_found",
      });
    });

    test("returns not found for a run of another item", async () => {
      const { approve } = setUp({ run: { ...WAITING, workItemId: "item-2" } });

      expect(await approve("item-1", "run-1", { digest: DIGEST })).toEqual({
        ok: false,
        reason: "not_found",
      });
    });

    test.each<[string, Parameters<typeof setUp>[0]]>([
      [
        "paused by the user",
        { runAfterCheck: { ...WAITING, pauseReason: "user" } },
      ],
      ["the item canceled", { statusAfterCheck: "canceled" }],
      ["the document gone", { recordedAfterCheck: null }],
    ])(
      "writes nothing when the run moves while checking the worktree (%s)",
      async (_case, options) => {
        const { approve, changes } = setUp(options);

        const result = await approve("item-1", "run-1", { digest: DIGEST });

        expect({ result, changes }).toEqual({
          result: { ok: false, reason: "conflict" },
          changes: [],
        });
      },
    );

    test("writes nothing again when another request approved and resumed while checking the worktree", async () => {
      const { approve, changes } = setUp({
        runAfterCheck: { ...WAITING, resumeRequestedAt: NOW },
        recordedAfterCheck: {
          ...RECORDED,
          approvedAt: NOW,
          approvedDigest: DIGEST,
        },
      });

      const result = await approve("item-1", "run-1", { digest: DIGEST });

      expect({ result, changes }).toEqual({
        result: { ok: true },
        changes: [],
      });
    });

    test("keeps a resume request made while checking the worktree", async () => {
      const earlier = new Date("2026-12-06T09:05:00.000Z");
      const { approve, changes } = setUp({
        runAfterCheck: { ...WAITING, resumeRequestedAt: earlier },
      });

      await approve("item-1", "run-1", { digest: DIGEST });

      expect(changes[0]?.[2].run?.resumeRequestedAt).toEqual(earlier);
    });
  },
);

describe("createApproveGateDocument with a split", () => {
  const CHILD = {
    title: "Add the tables",
    description: "Add two tables.",
    criteria: [1],
    order: 1,
    dependsOn: [],
  };

  function setUpSplit(
    options: {
      readonly requirements?: boolean;
      readonly written?: boolean;
      readonly split?: { readonly runId: string; readonly digest: string };
      readonly parent?: { readonly recording: boolean };
      readonly entry?: "screen" | "phone" | "mcp";
    } = {},
  ) {
    const written: Parameters<
      Parameters<
        typeof createApproveGateDocument
      >[0]["workItems"]["approveSplit"]
    >[0][] = [];
    const started = { count: 0 };
    const use = createApproveGateDocument({
      workItems: {
        findById: () => ({ ...ITEM, status: "paused", ...options.parent }),
        setStatus: () => true,
        approveSplit: (input) => {
          written.push(input);
          return options.written ?? true;
        },
      },
      runs: { findById: () => waitingOf("design") },
      runDesigns: {
        findByRun: () => ({
          ...asDesign(RECORDED),
          split: { children: [CHILD], noSplitReason: "" },
        }),
      },
      runRequirements: {
        findByRun: () => undefined,
        findLatestOfFlow: () =>
          options.requirements === false
            ? undefined
            : {
                runId: "run-1",
                attempt: 1,
                summary: "Split",
                acceptanceCriteria: ["The tables exist."],
                constraints: [],
                outOfScope: [],
                openQuestions: [],
                digest: "r",
                costUsd: 0,
                activeMs: 0,
                createdAt: AT,
                approvedAt: AT,
                approvedDigest: "r",
                approvedEntry: null,
              },
      },
      splits: {
        findByParent: () =>
          options.split === undefined
            ? undefined
            : {
                parentId: ITEM.id,
                runId: options.split.runId,
                approvedDigest: options.split.digest,
                createdAt: AT,
              },
      },
      idGenerator: { generate: () => "child-1" },
      git: { hasWorktree: async () => false },
      dirs: { runs: "/data/runs" },
      clock: { now: () => NOW },
      onMayStart: () => {
        started.count += 1;
      },
    });
    const approve = () =>
      use("design", ITEM.id, "run-1", {
        digest: RECORDED.digest,
        entry: options.entry ?? "screen",
      });
    return { approve, written, started };
  }

  test.each([
    ["screen", "ui"],
    ["phone", "phone"],
    ["mcp", "mcp"],
  ] as const)(
    "names the source of the children after the entry that approved the split (%s)",
    async (entry, source) => {
      const { approve, written } = setUpSplit({ entry });

      await approve();

      expect(written[0]?.children.map((child) => child.item.source)).toEqual([
        source,
      ]);
    },
  );

  test.each([
    ["on", { parent: { recording: true } }, true],
    ["off", { parent: { recording: false } }, false],
    ["never chosen", {}, false],
  ])(
    "gives the children the choice to keep a recording of the parent (%s)",
    async (_case, options, expected) => {
      const { approve, written } = setUpSplit(options);

      await approve();

      expect(written[0]?.children.map((child) => child.item.recording)).toEqual(
        [expected],
      );
    },
  );

  test("adds the children and lets the parent wait, without the work tree", async () => {
    const { approve, written, started } = setUpSplit();

    expect(await approve()).toEqual({ ok: true });
    expect(started.count).toBe(1);
    const child = written[0]?.children[0];
    expect({
      item: child?.item,
      order: child?.order,
      dependsOn: child?.dependsOn,
      criteria: child?.criteria,
    }).toEqual({
      item: expect.objectContaining({
        id: "child-1",
        title: "Add the tables",
        kind: ITEM.kind,
        productId: ITEM.productId,
        repository: ITEM.repository,
        source: "ui",
        status: "todo",
        pattern: "implementation",
        patternChosenBy: "factory",
        patternJudgedAt: NOW,
      }),
      order: 1,
      dependsOn: [],
      criteria: [1],
    });
    expect(child?.item.description).toContain("- （1）The tables exist.");
    const change = written[0]?.change;
    expect({
      reason: change?.reason,
      actor: change?.actor,
      runId: change?.runId,
      approval: change?.approval,
      run: change?.run,
    }).toEqual({
      reason: "design_split",
      actor: "human",
      runId: "run-1",
      approval: {
        document: "design",
        digest: RECORDED.digest,
        entry: "screen",
      },
      run: expect.objectContaining({ result: "succeeded", finishedAt: NOW }),
    });
  });

  test("conflicts without approved requirements in the flow", async () => {
    const { approve, written } = setUpSplit({ requirements: false });

    expect([await approve(), written]).toEqual([
      { ok: false, reason: "conflict" },
      [],
    ]);
  });

  test("conflicts when the store writes nothing", async () => {
    const { approve, started } = setUpSplit({ written: false });

    expect([await approve(), started.count]).toEqual([
      { ok: false, reason: "conflict" },
      0,
    ]);
  });

  test("succeeds without writing once the same design was split", async () => {
    const { approve, written } = setUpSplit({
      split: { runId: "run-1", digest: RECORDED.digest },
    });

    expect([await approve(), written]).toEqual([{ ok: true }, []]);
  });

  test.each([
    ["another run", { runId: "run-0", digest: RECORDED.digest }],
    ["another digest", { runId: "run-1", digest: "other" }],
  ])("does not take a split of %s as this one", async (_case, split) => {
    const { approve, written } = setUpSplit({ split });

    await approve();

    expect(written).toHaveLength(1);
  });
});

// 要件と設計の門をまとめた流れ。要件は、承認のないまま、設計の門に着く。
describe("createApproveGateDocument with requirements that nobody approved", () => {
  const REQUIREMENTS_DIGEST = "c".repeat(64);
  // 要件は、前の実行 `run-0` が書いた。設計を書き直した実行 `run-1` が、設計の門で止まっている。
  const UNAPPROVED = {
    ...asRequirements({
      digest: REQUIREMENTS_DIGEST,
      approvedAt: null,
      approvedDigest: null,
    }),
    openQuestions: ["Which licence?"],
    runId: "run-0",
    attempt: 1,
  };
  const asked = (...points: readonly string[]) => ({
    text: "Which?",
    options: [],
    recommended: null,
    reason: "",
    points,
    when: null,
    redoOptions: [],
  });
  const OVERVIEW = {
    ...PLAIN_OVERVIEW,
    questions: [asked("Which licence?", "The licence?"), asked("Who?")],
  };

  function setUp(
    options: {
      readonly requirements?: typeof UNAPPROVED | null;
      /** 作業のフォルダを確かめて待つ間に、書き直された後の要件。 */
      readonly requirementsAfterCheck?: typeof UNAPPROVED;
      readonly split?: boolean;
      /** 作業のフォルダを確かめて待つ間に、要点の問いが足される。 */
      readonly questionsAfterCheck?: boolean;
    } = {},
  ) {
    let summarised = options.questionsAfterCheck !== true;
    const changes: StatusChange[] = [];
    const splits: Parameters<
      Parameters<
        typeof createApproveGateDocument
      >[0]["workItems"]["approveSplit"]
    >[0][] = [];
    let requirements =
      options.requirements === undefined ? UNAPPROVED : options.requirements;
    const use = createApproveGateDocument({
      workItems: {
        findById: () => ({ ...ITEM, status: "paused" }),
        setStatus: (_id, _from, _to, change) => {
          changes.push(change);
          return true;
        },
        approveSplit: (input) => {
          splits.push(input);
          return true;
        },
      },
      runs: { findById: () => waitingOf("design") },
      runDesigns: {
        findByRun: () => ({
          ...asDesign(RECORDED),
          ...(summarised ? { overview: OVERVIEW } : {}),
          ...(options.split === true
            ? {
                split: {
                  children: [
                    {
                      title: "Add the tables",
                      description: "Add two tables.",
                      criteria: [1],
                      order: 1,
                      dependsOn: [],
                    },
                  ],
                  noSplitReason: "",
                },
              }
            : {}),
        }),
      },
      runRequirements: {
        findByRun: () => undefined,
        findLatestOfFlow: () => requirements ?? undefined,
      },
      splits: { findByParent: () => undefined },
      idGenerator: { generate: () => "child-1" },
      git: {
        hasWorktree: async () => {
          requirements = options.requirementsAfterCheck ?? requirements;
          summarised = true;
          return true;
        },
      },
      dirs: { runs: "/data/runs" },
      clock: { now: () => NOW },
      onMayStart: () => {},
    });
    const approve = (
      requirementsDigest?: string,
      answers?: readonly QuestionAnswer[],
      questionCount?: number,
    ) =>
      use("design", ITEM.id, "run-1", {
        entry: "mcp",
        digest: DIGEST,
        ...(requirementsDigest === undefined ? {} : { requirementsDigest }),
        answers,
        ...(questionCount === undefined ? {} : { questionCount }),
      });
    return { approve, changes, splits };
  }

  test("approves when the caller saw as many questions as there are", async () => {
    const { approve } = setUp();

    expect(await approve(REQUIREMENTS_DIGEST, undefined, 2)).toEqual({
      ok: true,
    });
  });

  test("conflicts when the design has other questions than the caller saw", async () => {
    const { approve, changes } = setUp();

    const result = await approve(REQUIREMENTS_DIGEST, undefined, 0);

    expect([result, changes]).toEqual([{ ok: false, reason: "conflict" }, []]);
  });

  test("conflicts when questions are added while the work tree is checked", async () => {
    const { approve, changes } = setUp({ questionsAfterCheck: true });

    const result = await approve(REQUIREMENTS_DIGEST, undefined, 0);

    expect([result, changes]).toEqual([{ ok: false, reason: "conflict" }, []]);
  });

  test("approves both documents in one change of the status", async () => {
    const { approve, changes } = setUp();

    await approve(REQUIREMENTS_DIGEST);

    expect(changes.map((change) => change.approval)).toEqual([
      {
        document: "design",
        digest: DIGEST,
        entry: "mcp",
        requirements: { runId: "run-0", digest: REQUIREMENTS_DIGEST },
      },
    ]);
  });

  test("approves both documents when it splits the item", async () => {
    const { approve, splits } = setUp({ split: true });

    await approve(REQUIREMENTS_DIGEST);

    expect(splits.map((input) => input.change.approval)).toEqual([
      {
        document: "design",
        digest: DIGEST,
        entry: "mcp",
        requirements: { runId: "run-0", digest: REQUIREMENTS_DIGEST },
      },
    ]);
  });

  const ANSWERS = [
    { question: 0, answer: "MIT" },
    { question: 1, answer: "Us" },
  ];
  const LICENCE_ANSWER = {
    question: "Which?",
    points: ["Which licence?", "The licence?"],
    answer: "MIT",
  };
  const ANSWERED = {
    document: "design",
    digest: DIGEST,
    entry: "mcp",
    answers: [
      LICENCE_ANSWER,
      { question: "Which?", points: ["Who?"], answer: "Us" },
    ],
    requirements: {
      runId: "run-0",
      digest: REQUIREMENTS_DIGEST,
      answers: [LICENCE_ANSWER],
    },
  };

  test("writes every answer with the design, and those of the requirements with them", async () => {
    const { approve, changes } = setUp();

    await approve(REQUIREMENTS_DIGEST, ANSWERS);

    expect<unknown>(changes.map((change) => change.approval)).toEqual([
      ANSWERED,
    ]);
  });

  test("writes the answers when it splits the item", async () => {
    const { approve, splits } = setUp({ split: true });

    await approve(REQUIREMENTS_DIGEST, ANSWERS);

    expect<unknown>(splits.map((input) => input.change.approval)).toEqual([
      ANSWERED,
    ]);
  });

  test("refuses the approval with an answer to a question that was not shown", async () => {
    const { approve, changes } = setUp();

    const result = await approve(REQUIREMENTS_DIGEST, [
      { question: 2, answer: "MIT" },
    ]);

    expect([result, changes]).toEqual([{ ok: false, reason: "conflict" }, []]);
  });

  test.each<[string, string | undefined, boolean]>([
    ["no digest of the requirements", undefined, false],
    ["another digest of the requirements", "e".repeat(64), false],
    ["no digest of the requirements, for a split", undefined, true],
    ["another digest of the requirements, for a split", "e".repeat(64), true],
  ])("refuses the approval with %s", async (_case, digest, split) => {
    const { approve, changes, splits } = setUp({ split });

    const result = await approve(digest);

    expect({ result, changes, splits }).toEqual({
      result: { ok: false, reason: "conflict" },
      changes: [],
      splits: [],
    });
  });

  test("refuses a digest of requirements that the flow does not have", async () => {
    const { approve } = setUp({ requirements: null });

    expect(await approve(REQUIREMENTS_DIGEST)).toEqual({
      ok: false,
      reason: "conflict",
    });
  });

  test("refuses when the requirements were rewritten while checking the worktree", async () => {
    const { approve, changes } = setUp({
      requirementsAfterCheck: {
        ...UNAPPROVED,
        runId: "run-2",
        digest: "e".repeat(64),
      },
    });

    const result = await approve(REQUIREMENTS_DIGEST);

    expect([result, changes]).toEqual([{ ok: false, reason: "conflict" }, []]);
  });

  test.each([
    ["with the digest of the requirements", REQUIREMENTS_DIGEST],
    ["without it", undefined],
  ])(
    "approves the design alone for requirements already approved, %s",
    async (_case, digest) => {
      const { approve, changes } = setUp({
        requirements: {
          ...UNAPPROVED,
          approvedAt: AT,
          approvedDigest: REQUIREMENTS_DIGEST,
        },
      });

      await approve(digest);

      expect(changes.map((change) => change.approval)).toEqual([
        { document: "design", digest: DIGEST, entry: "mcp" },
      ]);
    },
  );
});
