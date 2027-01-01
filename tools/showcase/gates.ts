/**
 * 要件と設計を書かせる流れ(パターン)のタスクの見本。
 *
 * 人が確かめる門で止まったタスク(承認待ちの一時停止)と、要件と設計をまとめて確かめるタスク、承認して PR まで進んだタスク、設計を書き直させたタスク、モックアップだけの直しを頼んだタスク、
 * PR の前にレビューを受けたタスクを足す。要件と設計は、サーバーが書くのと同じ保存先の書き込みで足す。
 */

import {
  COMBINED_GATE_TITLE,
  combinedDesignOutput,
  combinedRequirementsOutput,
  DESIGN_FIRST_TITLE,
  DESIGN_GATE_TITLE,
  DESIGN_REDO_NOTE,
  DESIGN_REDONE_TITLE,
  designOutput,
  redoneDesignOutput,
  REQUIREMENTS_GATE_TITLE,
  requirementsOutput,
} from "@tools/showcase/gate-document-fixtures";
import { addIssueItem } from "@tools/showcase/issues";
import {
  APPROVED_ANSWERS,
  APPROVED_OVERVIEW,
  COMBINED_GATE_OVERVIEW,
  recordOverview,
  REDONE_OVERVIEW,
} from "@tools/showcase/overview-fixtures";
import {
  PRE_PR_NOT_FIXED_TITLE,
  PRE_PR_REVIEWED_TITLE,
  preReviewFixAnswers,
  preReviewNotFixedAnswers,
  preReviewNotFixedOutput,
  preReviewOutput,
} from "@tools/showcase/pre-review-fixtures";
import {
  COMBINED_GATE_REFUTATION,
  DESIGN_GATE_REFUTATION,
  REDONE_REFUTATION,
} from "@tools/showcase/refutation-fixtures";
import { type SeedWorkItem, STORE_WORK_ITEMS } from "@tools/showcase/seed";

import type { Design, NewRunDesign } from "@/server/domain/design";
import type { RefutationResult } from "@/server/domain/design-refutation";
import type { FlowPattern } from "@/server/domain/flow-pattern";
import type {
  MockupPlace,
  MockupRevisionResult,
} from "@/server/domain/mockup-revision";
import { decisionsOf } from "@/server/domain/pre-pr-review-fix";
import {
  type ReviewReportDraft,
  toReviewReport,
} from "@/server/domain/pull-request-review";
import type { Requirements } from "@/server/domain/requirements";
import { designRedos } from "@/server/infrastructure/db/schema";
import { createSqliteDesignRefutationRepository } from "@/server/infrastructure/db/sqlite-design-refutation-repository";
import { createSqliteMockupRevisionRepository } from "@/server/infrastructure/db/sqlite-mockup-revision-repository";
import { createSqlitePrePrReviewRepository } from "@/server/infrastructure/db/sqlite-pre-pr-review-repository";
import { createSqliteRunDesignRepository } from "@/server/infrastructure/db/sqlite-run-design-repository";
import { createSqliteRunRequirementsRepository } from "@/server/infrastructure/db/sqlite-run-requirements-repository";

import type { ShowcaseContext } from "./context";
import { MOCKUP_HTML, recordDrawnMockup, recordMockup } from "./mockups";

const STORE_WEB = "acme/store-web";
const SHA = (seed: string) => seed.repeat(40).slice(0, 40);

/** 要件の形に合わせる。出力の欄は、読み取り専用の並びなので、写して渡す。 */
function requirementsOf(title: string): Requirements {
  const output = requirementsOutput(title);
  return {
    summary: output.summary,
    acceptanceCriteria: [...output.acceptanceCriteria],
    constraints: [...output.constraints],
    outOfScope: [...output.outOfScope],
    openQuestions: [...output.openQuestions],
  };
}

function designOf(
  output:
    | ReturnType<typeof designOutput>
    | ReturnType<typeof redoneDesignOutput>
    | ReturnType<typeof combinedDesignOutput>,
): Design {
  return {
    summary: output.summary,
    approach: output.approach,
    files: [...output.files],
    openQuestions: [...output.openQuestions],
    details: { impact: output.impact, sections: [...output.sections] },
    decision: output.decision,
  };
}

/** 門のタスクを足す。 */
function addGateItem(
  context: ShowcaseContext,
  input: {
    readonly key: string;
    readonly title: string;
    readonly description: string;
    readonly pattern: FlowPattern;
    readonly agoMinutes: number;
  },
): void {
  context.addItem(input.key, {
    title: input.title,
    kind: "feature",
    description: input.description,
    product: "store",
    repository: STORE_WEB,
    pattern: input.pattern,
    createdAgoMinutes: input.agoMinutes + 30,
  });
}

/** 要件か設計の門で止まる実行を足す。一時停止の理由は、状態を移すときに書く。 */
function addGateRun(
  context: ShowcaseContext,
  input: {
    readonly key: string;
    readonly runKey: string;
    readonly agoMinutes: number;
    readonly document: "requirements" | "design";
    readonly pattern: FlowPattern;
  },
): void {
  context.addRun(input.key, input.runKey, {
    repository: STORE_WEB,
    startedAgoMinutes: input.agoMinutes,
    result: "paused",
    phase:
      input.document === "requirements" ? "defining_requirements" : "designing",
    costUsd: 0.6,
    pattern: input.pattern,
    changes: {
      startSha: SHA("a"),
      defaultBranch: "main",
      activeMs: 6 * 60 * 1000,
    },
  });
}

// 設計と、その反証の記録を足す。サーバーと同じく、反証を終えるときに、設計を書く。
function recordRefuted(
  { db }: ShowcaseContext,
  design: NewRunDesign,
  result: RefutationResult,
): void {
  const refutations = createSqliteDesignRefutationRepository(db);
  const { runId, costUsd, activeMs, createdAt, ...draft } = design;
  refutations.start({
    runId,
    draft,
    draftCostUsd: costUsd,
    draftActiveMs: activeMs,
    createdAt,
  });
  refutations.finish(
    { runId, costUsd: 0.9, activeMs: 2 * 60 * 1000, ...result },
    design,
  );
}

/**
 * 門のタスクを足す。
 *
 * @param context 見本を書く道具。
 */
export function seedGates(context: ShowcaseContext): void {
  const { move, addRun, ago, db } = context;
  const requirements = createSqliteRunRequirementsRepository(db);
  const designs = createSqliteRunDesignRepository(db);

  // 要件の確認を待つタスク。要件を書いて、人の承認を待つ。
  addGateItem(context, {
    key: "requirements-gate",
    title: REQUIREMENTS_GATE_TITLE,
    description: STORE_WORK_ITEMS.requirementsGate.description,
    pattern: "requirements_first",
    agoMinutes: 60 * 3,
  });
  addGateRun(context, {
    key: "requirements-gate",
    runKey: "requirements-gate-1",
    agoMinutes: 60 * 2,
    document: "requirements",
    pattern: "requirements_first",
  });
  requirements.record({
    runId: context.runId("requirements-gate-1"),
    ...requirementsOf(REQUIREMENTS_GATE_TITLE),
    costUsd: 0.6,
    activeMs: 6 * 60 * 1000,
    createdAt: ago(60 * 2 - 6),
  });
  move("requirements-gate", "todo", "running", {
    reason: "start",
    agoMinutes: 60 * 2,
    runKey: "requirements-gate-1",
  });
  move("requirements-gate", "running", "paused", {
    reason: "requirements_written",
    agoMinutes: 60 * 2 - 6,
    runKey: "requirements-gate-1",
    run: {
      result: "paused",
      pauseReason: "requirements_review",
      pausedAt: ago(60 * 2 - 6),
    },
  });

  // 設計から始めるタスク。設計を承認して、PR まで進み、確認待ちになる。
  addGateItem(context, {
    key: "design-first",
    title: DESIGN_FIRST_TITLE,
    description: STORE_WORK_ITEMS.designFirst.description,
    pattern: "design_first",
    agoMinutes: 60 * 6,
  });
  addRun("design-first", "design-first-1", {
    repository: STORE_WEB,
    startedAgoMinutes: 60 * 5,
    durationMinutes: 40,
    result: "succeeded",
    phase: "publishing",
    costUsd: 2.3,
    pattern: "design_first",
    changes: {
      startSha: SHA("a"),
      defaultBranch: "main",
      pushedSha: SHA("e"),
      prNumber: 120,
      prUrl: `https://github.com/${STORE_WEB}/pull/120`,
      humanCommitCount: 0,
    },
  });
  designs.record({
    runId: context.runId("design-first-1"),
    ...designOf(designOutput()),
    costUsd: 0.5,
    activeMs: 5 * 60 * 1000,
    createdAt: ago(60 * 5 - 5),
  });
  recordOverview(
    context,
    { runKey: "design-first-1", agoMinutes: 60 * 5 - 5 },
    APPROVED_OVERVIEW,
  );
  move("design-first", "todo", "running", {
    reason: "start",
    agoMinutes: 60 * 5,
    runKey: "design-first-1",
  });
  move("design-first", "running", "paused", {
    reason: "design_written",
    agoMinutes: 60 * 5 - 5,
    runKey: "design-first-1",
    run: {
      pauseReason: "design_review",
      pausedAt: ago(60 * 5 - 5),
      result: "paused",
    },
  });
  const firstDesign = designs.findByRun(context.runId("design-first-1"));
  if (firstDesign === undefined) throw new Error("The design was not saved");
  move("design-first", "paused", "paused", {
    reason: "design_approved",
    actor: "human",
    agoMinutes: 60 * 5 - 20,
    runKey: "design-first-1",
    approval: {
      document: "design",
      entry: "screen",
      digest: firstDesign.digest,
      answers: APPROVED_ANSWERS,
    },
  });
  move("design-first", "paused", "running", {
    reason: "resume",
    actor: "human",
    agoMinutes: 60 * 5 - 21,
    runKey: "design-first-1",
    run: { result: "running", pauseReason: null, pausedAt: null },
  });
  move("design-first", "running", "in_review", {
    reason: "pr_created",
    agoMinutes: 60 * 5 - 40,
    runKey: "design-first-1",
    run: { result: "succeeded" },
  });

  // 要件と設計の両方を書くタスク。要件は承認済みで、設計の承認を待つ。
  addGateItem(context, {
    key: "design-gate",
    title: DESIGN_GATE_TITLE,
    description: STORE_WORK_ITEMS.designGate.description,
    pattern: "requirements_design_first",
    agoMinutes: 60 * 4,
  });
  addGateRun(context, {
    key: "design-gate",
    runKey: "design-gate-1",
    agoMinutes: 60 * 3,
    document: "design",
    pattern: "requirements_design_first",
  });
  requirements.record({
    runId: context.runId("design-gate-1"),
    ...requirementsOf(DESIGN_GATE_TITLE),
    costUsd: 0.5,
    activeMs: 5 * 60 * 1000,
    createdAt: ago(60 * 3 - 5),
  });
  move("design-gate", "todo", "running", {
    reason: "start",
    agoMinutes: 60 * 3,
    runKey: "design-gate-1",
  });
  move("design-gate", "running", "paused", {
    reason: "requirements_written",
    agoMinutes: 60 * 3 - 5,
    runKey: "design-gate-1",
    run: {
      result: "paused",
      pauseReason: "requirements_review",
      pausedAt: ago(60 * 3 - 5),
    },
  });
  const gateRequirements = requirements.findByRun(
    context.runId("design-gate-1"),
  );
  if (gateRequirements === undefined) {
    throw new Error("The requirements were not saved");
  }
  move("design-gate", "paused", "paused", {
    reason: "requirements_approved",
    actor: "human",
    agoMinutes: 60 * 3 - 15,
    runKey: "design-gate-1",
    approval: {
      document: "requirements",
      digest: gateRequirements.digest,
      entry: "screen",
    },
  });
  // 分けない設計は、分けない理由を書く。門の画面に、理由の段落が出る。
  recordRefuted(
    context,
    {
      runId: context.runId("design-gate-1"),
      ...designOf(designOutput()),
      split: {
        children: [],
        noSplitReason:
          "変えるのは検索の画面と API の1つずつで、本体のコードが400行に届かないので、分けずに1つの PR にする。",
      },
      costUsd: 0.5,
      activeMs: 5 * 60 * 1000,
      createdAt: ago(60 * 3 - 25),
    },
    DESIGN_GATE_REFUTATION,
  );
  recordMockup(
    context,
    { runKey: "design-gate-1", agoMinutes: 60 * 3 - 25 },
    { outcome: "failed", reason: "budget_cap" },
  );
  move("design-gate", "paused", "paused", {
    reason: "design_written",
    agoMinutes: 60 * 3 - 25,
    runKey: "design-gate-1",
    run: { pauseReason: "design_review", pausedAt: ago(60 * 3 - 25) },
  });

  seedCombinedGate(context);

  // 設計を、人が注文を添えて書き直させたタスク。前の実行は終わり、書き直しの実行が新しい設計の承認を待つ。
  addGateItem(context, {
    key: "design-redone",
    title: DESIGN_REDONE_TITLE,
    description: STORE_WORK_ITEMS.designRedone.description,
    pattern: "design_first",
    agoMinutes: 60 * 2,
  });
  addRun("design-redone", "design-redone-1", {
    repository: STORE_WEB,
    startedAgoMinutes: 60 * 2 - 10,
    durationMinutes: 6,
    result: "succeeded",
    phase: "designing",
    costUsd: 0.5,
    pattern: "design_first",
    changes: { startSha: SHA("a"), defaultBranch: "main" },
  });
  designs.record({
    runId: context.runId("design-redone-1"),
    ...designOf(designOutput()),
    costUsd: 0.5,
    activeMs: 5 * 60 * 1000,
    createdAt: ago(60 * 2 - 15),
  });
  move("design-redone", "todo", "running", {
    reason: "start",
    agoMinutes: 60 * 2 - 10,
    runKey: "design-redone-1",
  });
  move("design-redone", "running", "paused", {
    reason: "design_written",
    agoMinutes: 60 * 2 - 15,
    runKey: "design-redone-1",
    run: {
      result: "paused",
      pauseReason: "design_review",
      pausedAt: ago(60 * 2 - 15),
    },
  });
  addRun("design-redone", "design-redone-2", {
    repository: STORE_WEB,
    attempt: 2,
    startedAgoMinutes: 60 * 2 - 30,
    result: "paused",
    phase: "designing",
    costUsd: 0.4,
    pattern: "design_first",
    changes: {
      startSha: SHA("a"),
      defaultBranch: "main",
      continuesRunId: context.runId("design-redone-1"),
      pauseReason: "design_review",
      pausedAt: ago(60 * 2 - 36),
    },
  });
  // 書き直させると、前の実行は終わる。止めた時刻は残し、止まる理由は外す(`redoGate`)。
  context.runs.update(context.runId("design-redone-1"), {
    result: "canceled",
    finishedAt: ago(60 * 2 - 30),
    pauseReason: null,
  });
  db.insert(designRedos)
    .values({
      runId: context.runId("design-redone-2"),
      previousRunId: context.runId("design-redone-1"),
      note: DESIGN_REDO_NOTE,
      createdAt: ago(60 * 2 - 30),
    })
    .run();
  recordRefuted(
    context,
    {
      runId: context.runId("design-redone-2"),
      ...designOf(redoneDesignOutput()),
      costUsd: 0.4,
      activeMs: 4 * 60 * 1000,
      createdAt: ago(60 * 2 - 36),
    },
    REDONE_REFUTATION,
  );
  recordMockup(
    context,
    { runKey: "design-redone-2", agoMinutes: 60 * 2 - 36 },
    {
      outcome: "drawn",
      reason: null,
      html: MOCKUP_HTML,
      assumptions: [
        "打つたびに絞り込み、「検索」のボタンは置きません。",
        "見つからないときは、「見つかりません」だけを出し、欄を消すボタンは置きません。",
      ],
      openPoints: [
        "絞り込んでいるときに、件数を出すか(出さないことを勧める。今の一覧にも、件数がないため)。",
      ],
    },
  );

  recordOverview(
    context,
    { runKey: "design-redone-2", agoMinutes: 60 * 2 - 36 },
    REDONE_OVERVIEW,
  );

  seedMockupRevisions(context);

  // PR の前に、変更をレビューされたタスク。レビューの記録は、サーバーが書くのと同じ保存先に足す。
  addGateItem(context, {
    key: "pre-pr-reviewed",
    title: PRE_PR_REVIEWED_TITLE,
    description: STORE_WORK_ITEMS.prePrReviewed.description,
    pattern: "requirements_first",
    agoMinutes: 60 * 8,
  });
  addRun("pre-pr-reviewed", "pre-pr-reviewed-1", {
    repository: STORE_WEB,
    startedAgoMinutes: 60 * 7,
    durationMinutes: 28,
    result: "succeeded",
    phase: "publishing",
    costUsd: 3.1,
    pattern: "requirements_first",
    changes: {
      startSha: SHA("a"),
      defaultBranch: "main",
      pushedSha: SHA("f"),
      prNumber: 121,
      prUrl: `https://github.com/${STORE_WEB}/pull/121`,
      humanCommitCount: 0,
    },
  });
  move("pre-pr-reviewed", "todo", "running", {
    reason: "start",
    agoMinutes: 60 * 7,
    runKey: "pre-pr-reviewed-1",
  });
  move("pre-pr-reviewed", "running", "in_review", {
    reason: "pr_created",
    agoMinutes: 60 * 7 - 28,
    runKey: "pre-pr-reviewed-1",
  });
  recordPreReview(context, {
    runKey: "pre-pr-reviewed-1",
    head: SHA("f"),
    output: preReviewOutput(),
    answers: preReviewFixAnswers(),
    // 直したコミットを検証して残した。直した後の先頭が、PR の先頭になる。
    fixedHead: SHA("e"),
    reviewedAgoMinutes: 60 * 7 - 20,
  });

  // 直そうとして、検証が通らなかったために、直しを残さなかったタスク。
  addGateItem(context, {
    key: "pre-pr-not-fixed",
    title: PRE_PR_NOT_FIXED_TITLE,
    description: STORE_WORK_ITEMS.prePrNotFixed.description,
    pattern: "implementation",
    agoMinutes: 60 * 5,
  });
  addRun("pre-pr-not-fixed", "pre-pr-not-fixed-1", {
    repository: STORE_WEB,
    startedAgoMinutes: 60 * 4,
    durationMinutes: 31,
    result: "succeeded",
    phase: "publishing",
    costUsd: 3.6,
    pattern: "implementation",
    changes: {
      startSha: SHA("a"),
      defaultBranch: "main",
      pushedSha: SHA("d"),
      prNumber: 122,
      prUrl: `https://github.com/${STORE_WEB}/pull/122`,
      humanCommitCount: 0,
    },
  });
  move("pre-pr-not-fixed", "todo", "running", {
    reason: "start",
    agoMinutes: 60 * 4,
    runKey: "pre-pr-not-fixed-1",
  });
  move("pre-pr-not-fixed", "running", "in_review", {
    reason: "pr_created",
    agoMinutes: 60 * 4 - 31,
    runKey: "pre-pr-not-fixed-1",
  });
  recordPreReview(context, {
    runKey: "pre-pr-not-fixed-1",
    head: SHA("d"),
    output: preReviewNotFixedOutput(),
    answers: preReviewNotFixedAnswers(),
    fixedHead: null,
    reviewedAgoMinutes: 60 * 4 - 22,
  });
}

// 指した場所。番号と文は、画面が `mockup.html` に振るものと同じにする。
const FIELD_PLACE: MockupPlace = {
  number: 3,
  label: "入力欄「名前で絞り込む」",
  heading: "変更の後（広い幅）",
  tag: "input",
  nth: 4,
  html: '<input class="field new" value="山" aria-label="名前で絞り込む">',
};
const EMPTY_FIELD_PLACE: MockupPlace = {
  number: 32,
  label: "入力欄「名前で絞り込む」",
  heading: "一致する注文がないとき",
  tag: "input",
  nth: 6,
  html: '<input class="field" value="海" aria-label="名前で絞り込む">',
};
const EMPTY_TEXT_PLACE: MockupPlace = {
  number: 33,
  label: "見つかりません",
  heading: "一致する注文がないとき",
  tag: "div",
  nth: 21,
  html: '<div class="empty new">見つかりません</div>',
};

/** 画面のモックアップだけの直しを頼んで、設計の確認に戻ったタスクを足す。 */
function seedMockupRevisions(context: ShowcaseContext): void {
  addRevisedMockup(
    context,
    "mockup-revised-limit",
    STORE_WORK_ITEMS.mockupRevisedLimit,
    [
      {
        note: "絞り込みの欄を、一覧の見出しのすぐ下に置く。\n見つからないときの文は、真ん中に出す。",
        places: [FIELD_PLACE, EMPTY_TEXT_PLACE],
        costUsd: 0.82,
        activeMs: 108 * 1000,
        result: {
          outcome: "drawn",
          reason: null,
          html: MOCKUP_HTML,
          assumptions: [],
          openPoints: [],
        },
      },
      {
        note: "見つからないときは、入力欄も消す。",
        places: [EMPTY_FIELD_PLACE],
        costUsd: 0.31,
        activeMs: 42 * 1000,
        result: {
          outcome: "declined",
          reason:
            "設計は、一致する注文がないときも、入力欄を残すと決めている。消すと、打った名前を直せなくなる。",
        },
      },
    ],
  );
  addRevisedMockup(
    context,
    "mockup-revised-failed",
    STORE_WORK_ITEMS.mockupRevisedFailed,
    [
      {
        note: "名前の欄に、消すボタンを付ける。",
        places: [],
        costUsd: 0.55,
        activeMs: 5 * 60 * 1000,
        result: { outcome: "failed", reason: "time_cap" },
      },
    ],
  );
}

/** 設計の確認で止まり、モックアップの直しを、順に頼んで終えたタスクを足す。直しごとに10分をかける。 */
function addRevisedMockup(
  context: ShowcaseContext,
  key: string,
  { title, description }: SeedWorkItem,
  revisions: readonly {
    readonly note: string;
    readonly places: readonly MockupPlace[];
    readonly costUsd: number;
    readonly activeMs: number;
    readonly result: MockupRevisionResult;
  }[],
): void {
  const { move, ago, db } = context;
  const runKey = `${key}-1`;
  const pattern = "design_first";
  addGateItem(context, {
    key,
    title,
    description,
    pattern,
    agoMinutes: 70,
  });
  addGateRun(context, {
    key,
    runKey,
    agoMinutes: 70,
    document: "design",
    pattern,
  });
  const runId = context.runId(runKey);
  createSqliteRunDesignRepository(db).record({
    runId,
    ...designOf(redoneDesignOutput()),
    costUsd: 0.5,
    activeMs: 5 * 60 * 1000,
    createdAt: ago(62),
  });
  recordDrawnMockup(context, { runKey, agoMinutes: 61 });
  move(key, "todo", "running", { reason: "start", agoMinutes: 70, runKey });
  const waitForReview = (agoMinutes: number) =>
    move(key, "running", "paused", {
      reason: "design_written",
      agoMinutes,
      runKey,
      run: {
        result: "paused",
        pauseReason: "design_review",
        pausedAt: ago(agoMinutes),
      },
    });
  waitForReview(60);
  const saved = createSqliteMockupRevisionRepository(db);
  for (const [
    index,
    { note, places, result, ...spent },
  ] of revisions.entries()) {
    const askedAgo = 50 - index * 20;
    const asked = context.items.redoMockup({
      entry: "screen",
      workItemId: context.itemId(key),
      runId,
      note,
      places,
      change: { at: ago(askedAgo), actor: "human", reason: "mockup_redone" },
    });
    if (!asked) throw new Error(`The revision was not asked: ${key}`);
    move(key, "paused", "running", {
      reason: "resume",
      agoMinutes: askedAgo - 1,
      runKey,
      run: {
        result: "running",
        pauseReason: null,
        pausedAt: null,
        resumeRequestedAt: null,
      },
    });
    saved.finish({
      runId,
      number: index + 1,
      finishedAt: ago(askedAgo - 9),
      ...spent,
      ...result,
    });
    waitForReview(askedAgo - 10);
  }
}

/**
 * ファクトリーが要件と設計の両方を選んだタスクが、まとめた門(設計の後)で止まった見本を足す。
 *
 * 要件の後では止まらないので、要件も設計も、承認がない。
 */
function seedCombinedGate(context: ShowcaseContext): void {
  const { move, ago, db } = context;
  const key = "combined-gate";
  const runKey = `${key}-1`;
  addIssueItem(
    context,
    key,
    STORE_WEB,
    {
      id: "I_store_web_240",
      number: 240,
      title: COMBINED_GATE_TITLE,
      body: "在庫が少なくなった商品に、店の人が気づけるようにする。知らせる数は、商品ごとに決められるようにする。",
      labeledAt: ago(60 * 2).toISOString(),
    },
    {
      kind: "feature",
      product: "store",
      createdAgoMinutes: 60 * 2,
      pattern: "requirements_design_first",
      patternChosenBy: "factory",
      patternReason:
        "商品の表、注文の処理、知らせの送信にまたがり、1つの PR では大きいと読めるため。",
      patternJudged: true,
    },
  );
  addGateRun(context, {
    key,
    runKey,
    agoMinutes: 90,
    document: "design",
    pattern: "requirements_design_first",
  });
  const requirements = combinedRequirementsOutput();
  createSqliteRunRequirementsRepository(db).record({
    runId: context.runId(runKey),
    summary: requirements.summary,
    acceptanceCriteria: [...requirements.acceptanceCriteria],
    constraints: [...requirements.constraints],
    outOfScope: [...requirements.outOfScope],
    openQuestions: [...requirements.openQuestions],
    costUsd: 0.5,
    activeMs: 5 * 60 * 1000,
    createdAt: ago(85),
  });
  const design = combinedDesignOutput();
  recordRefuted(
    context,
    {
      runId: context.runId(runKey),
      ...designOf(design),
      split: { children: [], noSplitReason: design.split.noSplitReason },
      costUsd: 0.5,
      activeMs: 5 * 60 * 1000,
      createdAt: ago(78),
    },
    COMBINED_GATE_REFUTATION,
  );
  recordOverview(context, { runKey, agoMinutes: 78 }, COMBINED_GATE_OVERVIEW);
  move(key, "todo", "running", { reason: "start", agoMinutes: 90, runKey });
  move(key, "running", "paused", {
    reason: "design_written",
    agoMinutes: 78,
    runKey,
    run: {
      result: "paused",
      pauseReason: "design_review",
      pausedAt: ago(78),
    },
  });
}

/**
 * PR 前のレビューの記録と、その指摘を直した記録を、サーバーが書くのと同じ保存先に足す。
 *
 * 直したコミットを残した(`fixedHead` がある)ときは、答えのとおりに記録する。
 * 残さなかった(null)ときは、直したと答えた指摘を、検証が通らず、直せなかったことにする。
 */
function recordPreReview(
  context: ShowcaseContext,
  input: {
    readonly runKey: string;
    readonly head: string;
    readonly output: ReviewReportDraft;
    readonly answers: readonly {
      readonly status: "fixed" | "declined" | "answered" | "unconfirmed";
      readonly reply: string;
    }[];
    readonly fixedHead: string | null;
    readonly reviewedAgoMinutes: number;
  },
): void {
  const { db, ago } = context;
  const report = toReviewReport(
    {
      summary: input.output.summary,
      findings: input.output.findings.map((finding) => ({ ...finding })),
      unverified: [...input.output.unverified],
      checked: [...input.output.checked],
    },
    {
      headSha: input.head,
      mode: "read_only",
      executed: false,
      ranCommand: false,
      stopReason: null,
      ciFailed: false,
      aspects: ["acceptance", "impact"],
    },
  );
  if (report === undefined) throw new Error("No pre-PR review report");
  const runId = context.runId(input.runKey);
  const reviews = createSqlitePrePrReviewRepository(db);
  reviews.record({
    runId,
    headSha: input.head,
    outcome: "reviewed",
    reason: null,
    report,
    costUsd: 0.9,
    activeMs: 5 * 60 * 1000,
    outsideReadCount: 0,
    forcedReason: null,
    createdAt: ago(input.reviewedAgoMinutes),
  });
  const base = {
    runId,
    headSha: input.head,
    createdAt: ago(input.reviewedAgoMinutes - 1),
    state: "finished" as const,
    costUsd: 0.5,
    activeMs: 6 * 60 * 1000,
  };
  reviews.finishFix(
    input.fixedHead === null
      ? {
          ...base,
          outcome: "not_fixed",
          reason: "verification_failed",
          fixedHeadSha: null,
          findings: decisionsOf(
            report.findings.length,
            input.answers.map((answer, index) => ({
              finding: index + 1,
              ...answer,
            })),
            "verification_failed",
          ),
        }
      : {
          ...base,
          outcome: "fixed",
          reason: null,
          fixedHeadSha: input.fixedHead,
          findings: decisionsOf(
            report.findings.length,
            input.answers.map((answer, index) => ({
              finding: index + 1,
              ...answer,
            })),
            null,
          ),
        },
  );
}
