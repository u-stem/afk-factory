import type { ListedRun } from "@/server/application/list-runs";
import type { Run } from "@/server/application/ports/run-repository";

/**
 * テストが渡す、進行中の実行を作る関数を作る。
 *
 * @param startedAt 実行を始めた時刻。
 * @returns 変えるタスクを受けて、進行中の実行1つを返す関数。
 */
export function createRunFixture(
  startedAt: Date,
): (overrides?: Partial<Run>) => Run {
  return (overrides = {}) => ({
    extensionRepository: null,
    extensionSha: null,
    id: "run-0",
    workItemId: "item-0",
    attempt: 1,
    repository: "acme/web",
    repositoryId: "R_web",
    branch: "feature/afk-1",
    startedAt,
    startSha: null,
    phase: "implementing",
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
    ...overrides,
  });
}

/**
 * テストが渡す、一覧に並べる形の実行を作る関数を作る。添える欄は、どれも空である。
 *
 * 必須の欄を足すときは、ここに足す。テストごとに全部の欄を並べると、欄を足す変更が並んだときに、互いのテストを型の検査で落とすため。
 *
 * @param startedAt 実行を始めた時刻。
 * @returns 変える欄を受けて、一覧に並べる形の、進行中の実行1つを返す関数。
 */
export function createListedRunFixture(
  startedAt: Date,
): (overrides?: Partial<ListedRun>) => ListedRun {
  const run = createRunFixture(startedAt);
  return (overrides = {}) => ({
    ...run(),
    prClosed: false,
    stopResume: "none",
    noCommitEnding: null,
    inputRequest: null,
    continuesInputRequest: null,
    requirementsRedo: null,
    requirementsRedone: false,
    requirementsRedoable: false,
    requirementsRedoDigestAtDesign: null,
    designRedo: null,
    designRedone: false,
    designRedoable: false,
    mockupRevisions: [],
    mockupRedoable: false,
    screenRecording: null,
    screenshots: null,
    reviewPost: null,
    handoff: null,
    prePrReviews: [],
    claudeCodeVersions: [],
    models: [],
    modelMismatch: false,
    efforts: [],
    costBreakdown: null,
    requirements: null,
    design: null,
    designRefutation: null,
    changeRequest: null,
    ...overrides,
  });
}
