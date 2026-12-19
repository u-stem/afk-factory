/**
 * 要件と設計を書かせる流れ(パターン)の項目の見本。
 *
 * 人が確かめる門で止まった項目(承認待ちの一時停止)と、承認して PR まで進んだ項目、設計を書き直させた項目、
 * PR の前にレビューを受けた項目を足す。要件と設計は、サーバーが書くのと同じ保存先の書き込みで足す。
 */

import {
  DESIGN_FIRST_TITLE,
  DESIGN_GATE_TITLE,
  DESIGN_REDO_NOTE,
  DESIGN_REDONE_TITLE,
  designOutput,
  redoneDesignOutput,
  REQUIREMENTS_GATE_TITLE,
  requirementsOutput,
} from "@tools/showcase/gate-document-fixtures";
import {
  PRE_PR_REVIEWED_TITLE,
  preReviewOutput,
} from "@tools/showcase/pre-review-fixtures";
import { STORE_WORK_ITEMS } from "@tools/showcase/seed";

import type { Design } from "@/server/domain/design";
import type { FlowPattern } from "@/server/domain/flow-pattern";
import { toReviewReport } from "@/server/domain/pull-request-review";
import type { Requirements } from "@/server/domain/requirements";
import { designRedos } from "@/server/infrastructure/db/schema";
import { createSqlitePrePrReviewRepository } from "@/server/infrastructure/db/sqlite-pre-pr-review-repository";
import { createSqliteRunDesignRepository } from "@/server/infrastructure/db/sqlite-run-design-repository";
import { createSqliteRunRequirementsRepository } from "@/server/infrastructure/db/sqlite-run-requirements-repository";

import type { ShowcaseContext } from "./context";

const STORE_WEB = "acme/store-web";
const SHA = (seed: string) => seed.repeat(40).slice(0, 40);

/** 要件の形に合わせる。出力の欄は、読み取り専用の並びなので、写して渡す。 */
function requirementsOf(title: string): Requirements {
  const output = requirementsOutput(title);
  return {
    summary: output.summary,
    acceptanceCriteria: [...output.acceptanceCriteria],
    outOfScope: [...output.outOfScope],
    openQuestions: [...output.openQuestions],
  };
}

function designOf(
  output:
    ReturnType<typeof designOutput> | ReturnType<typeof redoneDesignOutput>,
): Design {
  return {
    summary: output.summary,
    approach: output.approach,
    files: [...output.files],
    openQuestions: [...output.openQuestions],
  };
}

/** 門の項目を足す。 */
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

/**
 * 門の項目を足す。
 *
 * @param context 見本を書く道具。
 */
export function seedGates(context: ShowcaseContext): void {
  const { move, addRun, ago, db } = context;
  const requirements = createSqliteRunRequirementsRepository(db);
  const designs = createSqliteRunDesignRepository(db);

  // 要件の確認を待つ項目。要件を書いて、人の承認を待つ。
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

  // 設計から始める項目。設計を承認して、PR まで進み、確認待ちになる。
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
    approval: { document: "design", digest: firstDesign.digest },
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

  // 要件と設計の両方を書く項目。要件は承認済みで、設計の承認を待つ。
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
    approval: { document: "requirements", digest: gateRequirements.digest },
  });
  designs.record({
    runId: context.runId("design-gate-1"),
    ...designOf(designOutput()),
    costUsd: 0.5,
    activeMs: 5 * 60 * 1000,
    createdAt: ago(60 * 3 - 25),
  });
  move("design-gate", "paused", "paused", {
    reason: "design_written",
    agoMinutes: 60 * 3 - 25,
    runKey: "design-gate-1",
    run: { pauseReason: "design_review", pausedAt: ago(60 * 3 - 25) },
  });

  // 設計を、人が注文を添えて書き直させた項目。前の実行は終わり、書き直しの実行が新しい設計の承認を待つ。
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
  designs.record({
    runId: context.runId("design-redone-2"),
    ...designOf(redoneDesignOutput()),
    costUsd: 0.4,
    activeMs: 4 * 60 * 1000,
    createdAt: ago(60 * 2 - 36),
  });

  // PR の前に、変更をレビューされた項目。レビューの記録は、サーバーが書くのと同じ保存先に足す。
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
  const output = preReviewOutput();
  const report = toReviewReport(
    {
      summary: output.summary,
      findings: output.findings.map((finding) => ({ ...finding })),
      unverified: [...output.unverified],
    },
    {
      headSha: SHA("f"),
      mode: "read_only",
      executed: false,
      stopReason: null,
    },
  );
  if (report === undefined) throw new Error("No pre-PR review report");
  createSqlitePrePrReviewRepository(db).record({
    runId: context.runId("pre-pr-reviewed-1"),
    headSha: SHA("f"),
    outcome: "reviewed",
    reason: null,
    report,
    costUsd: 0.9,
    activeMs: 5 * 60 * 1000,
    outsideReadCount: 0,
    forcedReason: null,
    createdAt: ago(60 * 7 - 20),
  });
}
