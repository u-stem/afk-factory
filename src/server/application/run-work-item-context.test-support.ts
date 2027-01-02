import type { AgentTelemetryLaunch } from "@/server/application/agent-telemetry-sessions";
import type { AgentTelemetryTarget } from "@/server/application/ports/agent-runner";
import type { DesignMockupFormat } from "@/server/application/ports/design-mockup-format";
import type { DesignMockupRepository } from "@/server/application/ports/design-mockup-repository";
import type { DesignRefutationFormat } from "@/server/application/ports/design-refutation-format";
import type { DesignRefutationRepository } from "@/server/application/ports/design-refutation-repository";
import type { GateRedoRepository } from "@/server/application/ports/gate-redo-repository";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { MutationTestRepository } from "@/server/application/ports/mutation-test-repository";
import type { PrClaimCheckRepository } from "@/server/application/ports/pr-claim-check-repository";
import type { PrePrReviewRepository } from "@/server/application/ports/pre-pr-review-repository";
import type {
  CoordinationRecord,
  ReviewedHead,
  ReviewReaderRepository,
} from "@/server/application/ports/review-reader-repository";
import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type { RunLaunchRepository } from "@/server/application/ports/run-launch-repository";
import type { RunRecordingRepository } from "@/server/application/ports/run-recording-repository";
import type { Run } from "@/server/application/ports/run-repository";
import type { RunRequirementsRepository } from "@/server/application/ports/run-requirements-repository";
import type { RunScreenshotsRepository } from "@/server/application/ports/run-screenshots-repository";
import type {
  RunSession,
  RunSessionRepository,
} from "@/server/application/ports/run-session-repository";
import type { ScreenshotFiles } from "@/server/application/ports/screenshot-files";
import { createRunControl } from "@/server/application/run-control";
import { readRunKind } from "@/server/application/run-kind";
import type {
  RunContext,
  RunWorkItemDeps,
} from "@/server/application/run-work-item-context";
import { COMMIT_TRAILER } from "@/server/domain/commit-signature";
import type { NewRunDesign, RunDesign } from "@/server/domain/design";
import type { DesignMockup } from "@/server/domain/design-mockup";
import type { RunOverview } from "@/server/domain/design-overview";
import { PLAIN_OVERVIEW } from "@/server/domain/design-overview.test-support";
import type { DesignRefutation } from "@/server/domain/design-refutation";
import type { StageExtensions } from "@/server/domain/extension";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { GateRedo, InFlow } from "@/server/domain/gate-document";
import type {
  FinishedMockupRevision,
  MockupRevision,
} from "@/server/domain/mockup-revision";
import type { MutationTest } from "@/server/domain/mutation-test";
import type { ClaimCheck } from "@/server/domain/pr-claim-check";
import type { PrePrReview } from "@/server/domain/pre-pr-review";
import type { PrePrReviewFix } from "@/server/domain/pre-pr-review-fix";
import type { RunRecording } from "@/server/domain/recording";
import type {
  NewRunRequirements,
  RunRequirements,
} from "@/server/domain/requirements";
import type {
  PlannedReader,
  ReviewReader,
} from "@/server/domain/review-readers";
import type { LaunchSession, RunLaunch } from "@/server/domain/run-launch";
import type { RunScreenshots } from "@/server/domain/screenshots";
import {
  DEFAULT_STAGE_LIMIT_SETTINGS,
  stageLimitsOf,
} from "@/server/domain/stage-limits";
import type { WorkItem } from "@/server/domain/work-item";
import type {
  StoredWorkItemImage,
  WorkItemImageFailure,
} from "@/server/domain/work-item-image";
import { SEMVER_RANGES } from "@/server/infrastructure/npm/semver-range";

/** 着手のコミット。 */
export const START = "a".repeat(40);
/** 範囲の起点のコミット。着手のコミットとは違う値にして、どちらを読んだかを見分ける。 */
export const BASE = "c".repeat(40);
/** 検証したコミット。 */
export const HEAD = "b".repeat(40);
const WORKTREE = "/data/runs/run-1/worktree";
export const TRAILER = COMMIT_TRAILER;

// テストが使わない ports の穴。呼ばれたら、そのことを知らせて失敗する。
const unused = (): never => {
  throw new Error("this port is not used by the test");
};

/** 使う関数だけを差し替えて使う、何も使えない git。 */
export const NO_GIT: GitWorkspace = {
  sync: unused,
  branchTaken: unused,
  readFile: unused,
  listFiles: unused,
  listPaths: unused,
  exportDirectory: unused,
  createWorktree: unused,
  hasWorktree: unused,
  removeWorktree: unused,
  currentBranch: unused,
  commitsBetween: unused,
  mergeBase: unused,
  fetchPullRequestHead: unused,
  pullRequestCommits: unused,
  branchHead: unused,
  isAncestor: unused,
  restoreWorktree: unused,
  isClean: unused,
  changesSince: unused,
  writePatch: unused,
  treeDiff: unused,
  textDiff: unused,
  fullContextDiff: unused,
  writeTextDiff: unused,
  listSymlinks: unused,
  readBlob: unused,
  readTreeFile: unused,
  blobSizes: unused,
  mergeForResolution: unused,
  conflictMarkerPaths: unused,
  nameUses: unused,
  firstParent: unused,
  sealMerge: unused,
  readIdentity: unused,
  readCommitObject: unused,
  supportsMergeResolution: unused,
  changedPaths: unused,
  isIgnored: unused,
};

export const BRANCH = "feature/afk-12";

/**
 * メモリに持つ、主のセッションのほかに持つセッションの保存先。
 *
 * @param initial はじめから持つセッション。
 * @param onRunTotals `saveWithRunTotals` が、実行に書く合計を受け取る関数。実行の行は持たないので、呼ぶ側が受け取って確かめる。
 * @returns 保存先。`rows` は、書いた後の行を、実行と役割の順に返す。
 */
export function createFakeRunSessions(
  initial: readonly RunSession[] = [],
  onRunTotals: (totals: {
    costUsd: number;
    activeMs: number;
  }) => void = () => {},
): RunSessionRepository & { rows(): readonly RunSession[] } {
  const stored = new Map<string, RunSession>(
    initial.map((session) => [`${session.runId}/${session.role}`, session]),
  );
  const rows = (): readonly RunSession[] =>
    [...stored.values()].sort((a, b) =>
      `${a.runId}/${a.role}`.localeCompare(`${b.runId}/${b.role}`),
    );
  const save = (session: RunSession): void => {
    stored.set(`${session.runId}/${session.role}`, session);
  };
  return {
    list: (runId) => rows().filter((session) => session.runId === runId),
    save,
    saveWithRunTotals: (session, totals) => {
      save(session);
      onRunTotals(totals);
    },
    rows,
  };
}

/**
 * メモリに持つ、エージェントの起動の記録の保存先。
 *
 * @returns 保存先。`rows` は、足した順の記録を返す。
 */
export function createFakeRunLaunches(): Pick<
  RunLaunchRepository,
  | "add"
  | "recordUsedModels"
  | "recordCallTotals"
  | "listUntotaledOfRun"
  | "findLastOfSession"
> & {
  rows(): readonly RunLaunch[];
} {
  const stored: RunLaunch[] = [];
  const sessions: LaunchSession[] = [];
  return {
    // 行を指す印は、足した順の位置である。
    add: (launch, session) => {
      stored.push(launch);
      sessions.push(session);
      return stored.length - 1;
    },
    recordUsedModels: (id, usedModels) => {
      const launch = stored[id];
      if (launch !== undefined) stored[id] = { ...launch, usedModels };
    },
    recordCallTotals: (id, callTotals) => {
      const launch = stored[id];
      if (launch?.callTotals === null) stored[id] = { ...launch, callTotals };
    },
    listUntotaledOfRun: (runId) =>
      stored.flatMap((launch, id) =>
        launch.runId === runId &&
        launch.callTotals === null &&
        launch.telemetryKey !== null
          ? [{ id, runId, telemetryKey: launch.telemetryKey }]
          : [],
      ),
    findLastOfSession: (runId, sessionId) => {
      const last = sessions.findLastIndex(
        (session, index) =>
          session.sessionId === sessionId && stored[index]?.runId === runId,
      );
      const launch = stored[last];
      const session = sessions[last];
      return launch === undefined || session === undefined
        ? undefined
        : { toolSet: session.toolSet, requestedModel: launch.requestedModel };
    },
    rows: () => stored,
  };
}

/**
 * メモリに持つ、PR の本文の確認の結果の保存先。
 *
 * @returns 保存先。`rows` は、実行の ID ごとの今の結果を返す。
 */
export function createFakeClaimChecks(): Pick<
  PrClaimCheckRepository,
  "save" | "find" | "remove"
> & { rows(): ReadonlyMap<string, ClaimCheck> } {
  const stored = new Map<string, ClaimCheck>();
  return {
    save: (runId, check) => {
      stored.set(runId, check);
    },
    find: (runId) => stored.get(runId),
    remove: (runId) => {
      stored.delete(runId);
    },
    rows: () => stored,
  };
}

/**
 * メモリに持つ、モデルを呼んだ記録の送り先の開閉。
 *
 * @returns 開閉の関数。`opened` は開いた順の持ち主と送り先、`closed` は閉じた順の送り先を返す。
 *   送り先の値は、開いた順に `token-1`、`token-2`、… になる。
 */
export function createFakeAgentTelemetry(): Pick<
  RunWorkItemDeps["agentTelemetry"],
  "open" | "close"
> & {
  opened(): readonly {
    readonly launch: AgentTelemetryLaunch;
    readonly target: AgentTelemetryTarget;
  }[];
  closed(): readonly AgentTelemetryTarget[];
} {
  const opened: {
    launch: AgentTelemetryLaunch;
    target: AgentTelemetryTarget;
  }[] = [];
  const closed: AgentTelemetryTarget[] = [];
  return {
    open: (launch) => {
      const target = {
        endpoint: "http://127.0.0.1:23500/agent-telemetry",
        token: `token-${opened.length + 1}`,
      };
      opened.push({ launch, target });
      return target;
    },
    close: (target) => {
      closed.push(target);
    },
    opened: () => opened,
    closed: () => closed,
  };
}

/**
 * メモリに持つ、PR 前のレビューの記録の保存先。
 *
 * @param initial はじめから持つ記録。
 * @returns 保存先。`rows` は、足した順の記録を返す。
 */
export function createFakePrePrReviews(
  initial: readonly PrePrReview[] = [],
  initialFixes: readonly PrePrReviewFix[] = [],
): Pick<
  PrePrReviewRepository,
  | "listByRun"
  | "record"
  | "startFix"
  | "finishFix"
  | "dropStartedFix"
  | "listFixesByRun"
  | "saveLaterResolutions"
  | "listLaterResolutions"
> & {
  rows(): readonly PrePrReview[];
  fixRows(): readonly PrePrReviewFix[];
} {
  const stored = [...initial];
  const fixes = [...initialFixes];
  const resolutions = new Map<string, Map<number, string>>();
  const indexOfFix = (runId: string, headSha: string) =>
    fixes.findIndex((fix) => fix.runId === runId && fix.headSha === headSha);
  return {
    listByRun: (runId) => stored.filter((review) => review.runId === runId),
    record: (review) => {
      stored.push(review);
    },
    startFix: (fix) => {
      if (indexOfFix(fix.runId, fix.headSha) !== -1) {
        throw new Error("the fix is already recorded");
      }
      fixes.push({ ...fix, state: "started" });
    },
    finishFix: (fix) => {
      const index = indexOfFix(fix.runId, fix.headSha);
      if (index === -1) fixes.push(fix);
      else
        fixes[index] = {
          ...fix,
          createdAt: fixes[index]?.createdAt ?? fix.createdAt,
        };
    },
    dropStartedFix: (runId, headSha) => {
      const index = indexOfFix(runId, headSha);
      if (index !== -1 && fixes[index]?.state === "started") {
        fixes.splice(index, 1);
      }
    },
    listFixesByRun: (runId) => fixes.filter((fix) => fix.runId === runId),
    saveLaterResolutions: (runId, headSha, confirmed) => {
      const key = `${runId}/${headSha}`;
      const saved = resolutions.get(key) ?? new Map<number, string>();
      for (const { finding, commit } of confirmed) saved.set(finding, commit);
      resolutions.set(key, saved);
    },
    listLaterResolutions: (runId, headSha) =>
      [...(resolutions.get(`${runId}/${headSha}`) ?? [])]
        .map(([finding, commit]) => ({ finding, commit }))
        .toSorted((a, b) => a.finding - b.finding),
    rows: () => stored,
    fixRows: () => fixes,
  };
}

/**
 * メモリに持つ、PR 前のレビューの読み手とまとめ役の記録の保存先。
 *
 * @returns 保存先。`coordinations` は、書いた順のまとめ役の記録を返す。
 */
export function createFakeReviewReaders(): ReviewReaderRepository & {
  coordinations(): readonly CoordinationRecord[];
} {
  const readers = new Map<string, (PlannedReader | ReviewReader)[]>();
  const coordinations = new Map<string, CoordinationRecord>();
  const keyOf = ({ runId, headSha }: ReviewedHead) => `${runId}/${headSha}`;
  return {
    plan: (at, planned) => {
      if (readers.has(keyOf(at))) throw new Error("already planned");
      readers.set(
        keyOf(at),
        planned.map((aspects, index) => ({
          index,
          aspects,
          outcome: "planned",
        })),
      );
    },
    finish: (at, reader) => {
      const rows = readers.get(keyOf(at)) ?? [];
      if (rows[reader.index] === undefined) throw new Error("not planned");
      rows[reader.index] = reader;
    },
    list: (at) => [...(readers.get(keyOf(at)) ?? [])],
    saveCoordination: (at, record) => {
      coordinations.set(keyOf(at), record);
    },
    findCoordination: (at) => coordinations.get(keyOf(at)),
    coordinations: () => [...coordinations.values()],
  };
}

/**
 * メモリに持つ、ミューテーションテストの記録の保存先。
 *
 * @param initial はじめから持つ記録。
 * @returns 保存先。`rows` は、始めた順の今の記録、`saved` は、書いた順の記録を返す。
 */
export function createFakeMutationTests(
  initial: readonly MutationTest[] = [],
): MutationTestRepository & {
  rows(): readonly MutationTest[];
  saved(): readonly MutationTest[];
} {
  const keyOf = (runId: string, headSha: string) => `${runId}/${headSha}`;
  const stored = new Map(
    initial.map((test) => [keyOf(test.runId, test.headSha), test]),
  );
  const saved: MutationTest[] = [];
  return {
    save: (test) => {
      stored.set(keyOf(test.runId, test.headSha), test);
      saved.push(test);
    },
    dropStarted: (runId, headSha) => {
      const key = keyOf(runId, headSha);
      if (stored.get(key)?.state === "started") stored.delete(key);
    },
    listByRun: (runId) =>
      [...stored.values()].filter((test) => test.runId === runId),
    rows: () => [...stored.values()],
    saved: () => saved,
  };
}

/**
 * メモリに持つ、録画の記録の保存先。
 *
 * @param initial はじめから持つ記録。
 * @returns 保存先。`rows` は、今の記録、`saved` は、書いた順の記録を返す。
 */
export function createFakeRunRecordings(
  initial: readonly RunRecording[] = [],
): RunRecordingRepository & {
  rows(): readonly RunRecording[];
  saved(): readonly RunRecording[];
} {
  const stored = new Map(initial.map((one) => [one.runId, one]));
  const saved: RunRecording[] = [];
  return {
    save: (recording) => {
      stored.set(recording.runId, recording);
      saved.push(recording);
    },
    remove: (runId) => {
      stored.delete(runId);
    },
    findByRun: (runId) => stored.get(runId),
    listByWorkItem: () => stored,
    rows: () => [...stored.values()],
    saved: () => saved,
  };
}

/**
 * メモリに持つ、画面の撮影の記録の保存先。
 *
 * @param initial はじめから持つ記録。
 * @returns 保存先。`rows` は、今の記録、`saved` は、書いた順の記録を返す。
 */
export function createFakeRunScreenshots(
  initial: readonly RunScreenshots[] = [],
): RunScreenshotsRepository & {
  rows(): readonly RunScreenshots[];
  saved(): readonly RunScreenshots[];
} {
  const stored = new Map(initial.map((one) => [one.runId, one]));
  const saved: RunScreenshots[] = [];
  return {
    save: (screenshots) => {
      stored.set(screenshots.runId, screenshots);
      saved.push(screenshots);
    },
    remove: (runId) => {
      stored.delete(runId);
    },
    findByRun: (runId) => stored.get(runId),
    rows: () => [...stored.values()],
    saved: () => saved,
  };
}

/**
 * 撮影のコマンドが、画像を書いたことにするフォルダ。
 *
 * @param written コマンドが書いた、画面の一覧の名前と、使える画像のファイルの名前。省くと、どちらもない。
 * @returns 画像の ports。フォルダは変えず、呼ばれたことも残さない。
 */
export function createFakeScreenshotFiles(
  written: {
    readonly names?: readonly string[];
    readonly images?: readonly string[];
  } = {},
): ScreenshotFiles {
  return {
    prepare: async () => {},
    clear: async () => {},
    keepOnly: async () => {},
    readNames: async () => written.names,
    readImage: async (_folder, name) =>
      written.images?.includes(name) === true ? new Uint8Array([1]) : undefined,
  };
}

// 流れの文書のうち、実行の回がいちばん大きいものに、回を添えて返す。回が同じなら、あとの行を選ぶ。
function latestByAttempt<T extends { readonly runId: string }>(
  rows: readonly T[],
  attemptOf: (runId: string) => number,
): InFlow<T> | undefined {
  let latest: InFlow<T> | undefined;
  for (const row of rows) {
    const attempt = attemptOf(row.runId);
    if (latest === undefined || attempt >= latest.attempt) {
      latest = { ...row, attempt };
    }
  }
  return latest;
}

/**
 * メモリに持つ、実行ごとの設計の保存先。
 *
 * 指紋は、設計の要約を使った見本の値にする。本物の指紋は、保存先のテストが確かめる。
 *
 * @param initial はじめから持つ設計。
 * @param flowOf 実行が属する流れ(作業のフォルダを持つ実行の ID)を決める関数。省くと、実行ごとに別の流れ。
 * @param attemptOf 実行の回を決める関数。省くと、すべて同じ回(`InFlow`)。
 * @returns 保存先。`rows` は、実行の ID ごとの設計を返す。
 */
export function createFakeRunDesigns(
  initial: readonly RunDesign[] = [],
  flowOf: (runId: string) => string = (runId) => runId,
  attemptOf: (runId: string) => number = () => 1,
): Pick<RunDesignRepository, "findByRun" | "findLatestOfFlow" | "record"> & {
  rows(): ReadonlyMap<string, RunDesign>;
} {
  const stored = new Map(initial.map((design) => [design.runId, design]));
  return {
    findByRun: (runId) => stored.get(runId),
    // 実際の保存先と同じに、実行の回がいちばん大きい設計が新しい。回が同じなら、あとから足した設計が新しい。
    // 流れは、`flowOf` が実行から決める(省くと、実行ごとに別の流れ)。
    findLatestOfFlow: (ownerRunId) =>
      latestByAttempt(
        [...stored.values()].filter(
          (design) => flowOf(design.runId) === ownerRunId,
        ),
        attemptOf,
      ),
    record: (design: NewRunDesign) => {
      if (stored.has(design.runId)) {
        throw new Error(`The run ${design.runId} already has a design`);
      }
      stored.set(design.runId, {
        ...design,
        digest: `digest of ${design.summary}`,
        approvedAt: null,
        approvedDigest: null,
        approvedEntry: null,
      });
    },
    rows: () => stored,
  };
}

/**
 * メモリに持つ、設計の反証の記録の保存先。
 *
 * 実際の保存先と同じに、終えると、実行の設計も記録する。
 *
 * @param designs 設計の保存先。終えた設計を書く。
 * @param initial はじめから持つ記録。
 * @returns 保存先。`rows` は、実行の ID ごとの記録を返す。
 */
export function createFakeDesignRefutations(
  designs: Pick<RunDesignRepository, "record">,
  initial: readonly DesignRefutation[] = [],
): Pick<
  DesignRefutationRepository,
  "findByRun" | "start" | "recordObjections" | "finish"
> & {
  rows(): ReadonlyMap<string, DesignRefutation>;
} {
  const stored = new Map(initial.map((one) => [one.runId, one]));
  return {
    findByRun: (runId) => stored.get(runId),
    start: (draft) => {
      stored.set(draft.runId, { ...draft, state: "drafted" });
    },
    recordObjections: (runId, received) => {
      const row = stored.get(runId);
      if (row?.state !== "drafted") {
        throw new Error(`The run ${runId} has no draft to refute`);
      }
      stored.set(runId, { ...row, ...received, state: "objected" });
    },
    finish: (refutation, design) => {
      designs.record(design);
      stored.set(refutation.runId, {
        ...refutation,
        state: "finished",
        createdAt: design.createdAt,
      });
    },
    rows: () => stored,
  };
}

/**
 * メモリに持つ、画面のモックアップの保存先。
 *
 * @param initial はじめから持つ記録。
 * @returns 保存先と、足した記録を並べる `rows`。
 */
export function createFakeDesignMockups(
  initial: readonly DesignMockup[] = [],
): DesignMockupRepository & { rows(): readonly DesignMockup[] } {
  const stored = [...initial];
  return {
    findByRun: (runId) => stored.find((one) => one.runId === runId),
    record: (mockup) => {
      stored.push(mockup);
    },
    rows: () => stored,
  };
}

/**
 * メモリに持つ、画面のモックアップの直しの保存先。直した見本の HTML は、替えない。
 *
 * @param initial はじめから持つ直し。
 * @returns 保存先と、終えた結果を並べる `finished`。
 */
export function createFakeMockupRevisions(
  initial: readonly MockupRevision[] = [],
): RunWorkItemDeps["mockupRevisions"] & {
  finished(): readonly FinishedMockupRevision[];
} {
  const finished: FinishedMockupRevision[] = [];
  return {
    listByRun: (runId) =>
      initial
        .filter((one) => one.runId === runId)
        .map((one) => {
          const end = finished.find(({ number }) => number === one.number);
          return end === undefined
            ? one
            : {
                ...one,
                result: resultOf(end),
                costUsd: end.costUsd,
                activeMs: end.activeMs,
                finishedAt: end.finishedAt,
              };
        }),
    finish: (revision) => {
      finished.push(revision);
    },
    finished: () => finished,
  };
}

// 記録に残る結果。見本は含まない。
function resultOf(end: FinishedMockupRevision): MockupRevision["result"] {
  switch (end.outcome) {
    case "drawn":
      return { outcome: end.outcome, reason: null };
    case "declined":
      return { outcome: end.outcome, reason: end.reason };
    case "failed":
      return { outcome: end.outcome, reason: end.reason };
    case "skipped":
      return { outcome: end.outcome, reason: end.reason };
  }
}

/** 画像の付いていないタスク。 */
export const NO_IMAGES: Pick<RunWorkItemDeps, "images" | "imageFiles"> = {
  images: { list: () => [], listFailures: () => [], find: unused },
  imageFiles: { write: unused, clear: async () => undefined },
};

type FakeImage = StoredWorkItemImage & { readonly id: string };

/**
 * タスクごとの画像と、書き出し先のファイルを、メモリに持つ偽。
 *
 * @param byItem タスクの ID ごとの画像。
 * @param failures タスクの ID ごとの、取り込めなかった画像。
 * @returns `files` は、今あるファイル。消すと、ここからも消える。`written` は、書いたパスを、消した後も残した並び。
 */
export function createFakeRunImages(
  byItem: Readonly<Record<string, readonly FakeImage[]>>,
  failures: Readonly<Record<string, readonly WorkItemImageFailure[]>> = {},
) {
  const files = new Map<string, Uint8Array>();
  const written: string[] = [];
  const deps: Pick<RunWorkItemDeps, "images" | "imageFiles"> = {
    images: {
      list: (itemId) =>
        (byItem[itemId] ?? []).map(({ id, mediaType, data }) => ({
          id,
          mediaType,
          byteSize: data.byteLength,
        })),
      listFailures: (itemId) => failures[itemId] ?? [],
      find: (itemId, imageId) =>
        byItem[itemId]?.find(({ id }) => id === imageId),
    },
    imageFiles: {
      write: async (path, data) => {
        written.push(path);
        files.set(path, data);
      },
      clear: async (dir) => {
        for (const path of files.keys()) {
          if (path.startsWith(`${dir}/`)) files.delete(path);
        }
      },
    },
  };
  return { deps, files, written };
}

/** エージェントが、いつも画面のない変更だと答える、結果の形。画面のモックアップを確かめないテストが使う。 */
export const NO_MOCKUP_FORMAT: DesignMockupFormat = {
  jsonSchema: '{"title":"mockup"}',
  parse: () => ({
    html: null,
    reason: "No screen.",
    assumptions: [],
    openPoints: [],
  }),
};

/**
 * エージェントが、いつも同じ要点を答える、結果の形と、記録を並べて持つ保存先。
 *
 * @returns 要点の形と保存先。`recorded` は、足した記録である。
 */
export function createFakeOverviews(): Pick<
  RunWorkItemDeps,
  "designOverviews" | "designOverviewFormat"
> & { readonly recorded: readonly RunOverview[] } {
  const recorded: RunOverview[] = [];
  return {
    recorded,
    designOverviews: {
      record: (overview) => {
        recorded.push(overview);
      },
    },
    designOverviewFormat: {
      jsonSchema: '{"title":"overview"}',
      jsonSchemaWithMockup: '{"title":"overview with a mockup"}',
      parse: () => PLAIN_OVERVIEW,
    },
  };
}

/** 反証役が、いつも反論なしと答える、結果の形。反証を確かめないテストが使う。 */
export const NO_OBJECTIONS_FORMAT: DesignRefutationFormat = {
  objections: { jsonSchema: '{"title":"objections"}', parse: () => [] },
  answers: { jsonSchema: '{"title":"answers"}', parse: () => undefined },
};

/**
 * メモリに持つ、実行ごとの要件の保存先。
 *
 * 指紋は、要件の要約を使った見本の値にする。本物の指紋は、保存先のテストが確かめる。
 *
 * @param initial はじめから持つ要件。
 * @param flowOf 実行が属する流れ(作業のフォルダを持つ実行の ID)を決める関数。省くと、実行ごとに別の流れ。
 * @returns 保存先。`rows` は、実行の ID ごとの要件を返す。
 */
export function createFakeRunRequirements(
  initial: readonly RunRequirements[] = [],
  flowOf: (runId: string) => string = (runId) => runId,
  attemptOf: (runId: string) => number = () => 1,
): Pick<
  RunRequirementsRepository,
  "findByRun" | "findLatestOfFlow" | "record"
> & {
  rows(): ReadonlyMap<string, RunRequirements>;
} {
  const stored = new Map(
    initial.map((requirements) => [requirements.runId, requirements]),
  );
  return {
    findByRun: (runId) => stored.get(runId),
    // 設計の保存先の偽物と同じに、実行の回がいちばん大きい要件が新しい。回が同じなら、あとから足した要件が新しい。
    findLatestOfFlow: (ownerRunId) =>
      latestByAttempt(
        [...stored.values()].filter(
          (requirements) => flowOf(requirements.runId) === ownerRunId,
        ),
        attemptOf,
      ),
    record: (requirements: NewRunRequirements) => {
      if (stored.has(requirements.runId)) {
        throw new Error(
          `The run ${requirements.runId} already has requirements`,
        );
      }
      stored.set(requirements.runId, {
        ...requirements,
        digest: `digest of ${requirements.summary}`,
        approvedAt: null,
        approvedDigest: null,
        approvedEntry: null,
      });
    },
    rows: () => stored,
  };
}

/**
 * 文書(要件か設計)のやり直しの保存先の偽物。
 *
 * @param initial はじめから持つやり直し。
 * @param flowOf 実行が属する流れ(作業のフォルダを持つ実行の ID)を決める関数。省くと、すべて `run-1` の流れ。
 * @param attemptOf 実行の回を決める関数。省くと、すべて同じ回(`InFlow`)。
 */
export function createFakeGateRedos(
  initial: readonly GateRedo[] = [],
  flowOf: (runId: string) => string = () => "run-1",
  attemptOf: (runId: string) => number = () => 1,
): Pick<GateRedoRepository, "findByRun" | "listInFlow" | "countInFlow"> {
  return {
    findByRun: (runId) => initial.find((redo) => redo.runId === runId),
    listInFlow: (ownerRunId) =>
      initial
        .filter((redo) => flowOf(redo.runId) === ownerRunId)
        .map((redo): InFlow<GateRedo> => ({
          ...redo,
          attempt: attemptOf(redo.runId),
        })),
    countInFlow: (ownerRunId) =>
      initial.filter((redo) => flowOf(redo.runId) === ownerRunId).length,
  };
}

function runAt(now: Date): Run {
  return {
    extensionRepository: null,
    extensionSha: null,
    id: "run-1",
    workItemId: "item-1",
    attempt: 1,
    repository: "acme/blog",
    branch: BRANCH,
    startedAt: now,
    startSha: START,
    phase: "verifying",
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
    commitSignature: TRAILER,
  };
}

const EMPTY_STAGE: StageExtensions = {
  stage: "factory",
  sha: null,
  instructions: [],
  skills: [],
  agents: [],
  mcpServers: {},
  allow: [],
  deny: [],
  reserved: [],
  skipped: [],
};

function itemAt(now: Date): WorkItem {
  return {
    id: "item-1",
    source: "ui",
    number: 12,
    title: "Add search",
    kind: "feature",
    description: "",
    productId: "product-1",
    repository: "acme/blog",
    status: "running",
    createdAt: now,
    updatedAt: now,
    position: 1,
    effectiveProductId: "product-1",
  };
}

/**
 * 偽の ports で、準備を終えた実行の文脈を作る。
 *
 * 着手のコミット(`sha`)と範囲の起点(`base`)は、違う値にしてある。
 * ports は、使うものだけを `deps` で差し替える。ほかは、呼ばれると失敗する。
 *
 * @param now 実行とタスクに書く時刻と、偽の時計の答え。`Date` は、この層では使えないので、テストが渡す。
 * @param overrides 差し替える欄。`deps` は、欄ごとではなく、まるごと差し替える。
 * @returns 準備を終えた実行の文脈。
 */
export function fakeContext(
  now: Date,
  overrides: Partial<Omit<RunContext, "deps">> & {
    readonly deps?: Partial<RunWorkItemDeps>;
  } = {},
): RunContext {
  const { deps: depsOverrides, ...rest } = overrides;
  const context: Omit<RunContext, "runKind"> = {
    extensionDir: "/data/runs/run-1/ext",
    methods: [{ name: "afk-design-data.md", content: "data" }],
    deps: {
      runs: {
        findById: unused,
        update: () => true,
        lastPushedSha: unused,
        listConflictResolutions: unused,
        listPullRequestCreations: unused,
        listRevisionPushes: unused,
        prBodies: unused,
        prBodyHead: unused,
        targetShas: unused,
        listByWorkItem: () => [],
      },
      runSessions: createFakeRunSessions(),
      runLaunches: createFakeRunLaunches(),
      apiCalls: { addAll: () => {}, listByLaunch: () => [] },
      prePrReviews: createFakePrePrReviews(),
      reviewReaders: createFakeReviewReaders(),
      claimChecks: createFakeClaimChecks(),
      workLog: { read: unused, countSummaries: unused },
      launchRecords: { listByWorkItem: () => new Map() },
      mergedAudits: { findAuditedMergeCommit: () => undefined },
      runRequirements: createFakeRunRequirements(),
      requirementsRedos: createFakeGateRedos(),
      runDesigns: createFakeRunDesigns(),
      designRefutations: createFakeDesignRefutations(createFakeRunDesigns()),
      designRedos: createFakeGateRedos(),
      mockupRevisions: createFakeMockupRevisions(),
      workItems: {
        findById: unused,
        setStatus: unused,
        finish: unused,
        parkForInput: unused,
      },
      inputRequests: {
        findByContinuationRunId: () => undefined,
        continuedEntriesOn: () => [],
      },
      settings: { get: () => DEFAULT_FACTORY_SETTINGS },
      findingHolds: { labelOf: () => "present" },
      git: NO_GIT,
      openSandbox: undefined,
      openConfinement: async () => ({ ok: false, detail: "not used" }),
      commands: { run: unused },
      mutationReport: { read: unused },
      runOutputs: { prepare: async () => {}, take: async () => {} },
      mutationTests: createFakeMutationTests(),
      recordingFiles: { sizeOf: unused },
      recordingVideos: { open: unused },
      runRecordings: createFakeRunRecordings(),
      screenshotFiles: createFakeScreenshotFiles(),
      runScreenshots: createFakeRunScreenshots(),
      agent: { run: unused },
      agentVersion: { read: unused },
      pullRequests: {
        addLabel: unused,
        commentWithFiles: unused,
        push: unused,
        create: unused,
        findOpen: unused,
        rewriteBody: unused,
        state: unused,
      },
      ciJobs: { readHeadChecks: unused },
      jobLogs: { readJobLog: unused },
      githubBackoff: { untilMs: unused, set: unused },
      changeRequests: {
        findByRunId: unused,
        recordReplies: unused,
        clearReplies: unused,
      },
      leaks: { scan: unused, scanText: unused },
      packageRegistry: { lookup: unused, readRecord: unused },
      packageRanges: SEMVER_RANGES,
      readOriginRequest: () => null,
      parseToml: unused,
      parseYaml: unused,
      dependencyDeadline: () => new AbortController().signal,
      checkPushTarget: unused,
      issues: { findByWorkItem: () => undefined },
      splits: {
        findParentOf: () => undefined,
        findByParent: () => undefined,
        listChildren: () => [],
        recordArrival: () => undefined,
      },
      products: {
        findRunLimits: () => undefined,
        findRepository: () => undefined,
        listIntakeProducts: unused,
      },
      ciExposure: { read: unused },
      extensions: { write: unused },
      status: { recordRateLimit: unused },
      clock: { now: () => now },
      cleanups: { schedule: unused, take: unused },
      control: { begin: unused },
      pullRequestConflicts: { set: unused },
      // 衝突の解消を載せるテストだけが、差し替える。
      joinableStatus: async () => undefined,
      ids: { generate: () => "nonce" },
      agentTelemetry: createFakeAgentTelemetry(),
      dirs: { runs: "/data/runs" },
      local: { folders: [], people: [], userName: "" },
      logError: unused,
      log: unused,
      auditProposals: { known: unused, numbers: unused },
      makeDefectItems: unused,
      addProposalItems: unused,
      onItemsAdded: unused,
      readProductStage: unused,
      readRepositoryStage: unused,
      factoryStage: EMPTY_STAGE,
      factorySetupStage: EMPTY_STAGE,
      factoryMcpServers: () => ({}),
      factoryPrTemplate: "factory template",
      parseRepoConfig: unused,
      prText: { jsonSchema: "{}", parse: unused, parseText: unused },
      // 既定は、主張を1つも挙げない答え。
      claimJudge: { jsonSchema: "{}", parse: () => [] },
      entryReplies: {
        jsonSchema: "{}",
        prBodyJsonSchema: "{}",
        parse: unused,
        parsePrBody: unused,
        parseResolvedFindings: unused,
      },
      findingAnswers: { jsonSchema: "{}", parse: unused },
      unseenScreens: { jsonSchema: "{}", parse: unused },
      setupPrText: { jsonSchema: "{}", parse: unused, parseText: unused },
      requirementsFormat: { jsonSchema: "{}", parse: unused },
      designFormat: { jsonSchema: "{}", parse: unused },
      designRefutationFormat: NO_OBJECTIONS_FORMAT,
      designMockups: createFakeDesignMockups(),
      ...NO_IMAGES,
      replaceFile: unused,
      designMockupFormat: NO_MOCKUP_FORMAT,
      ...createFakeOverviews(),
      investigationReport: { jsonSchema: "{}", parse: unused },
      reviewReport: { jsonSchema: "{}", parse: unused },
      reviewCoordination: { jsonSchema: "{}", parse: unused },
      reviewTriage: { jsonSchema: "{}", parse: unused },
      pullRequestIntake: {
        findByWorkItem: () => undefined,
        adoptKeptRelabel: () => {},
      },
      reviewPullRequests: {
        readPullRequest: unused,
        readHeadChecks: unused,
        readJobLog: unused,
      },
      reviews: {
        record: unused,
        findByRunId: unused,
        findRereview: unused,
        changeMode: unused,
        recordPrevious: unused,
        settle: unused,
        beginReads: unused,
        endReads: unused,
        recordChanges: unused,
        markDiffRead: unused,
      },
      wait: unused,
      ...depsOverrides,
    },
    run: runAt(now),
    item: itemAt(now),
    configSha: START,
    base: BASE,
    defaultBranch: "trunk",
    worktree: WORKTREE,
    config: {
      setup: [],
      checks: [],
      prTemplate: null,
      protectedPaths: [],
      workflowChanges: "hold",
    },
    extension: null,
    resolution: null,
    review: null,
    record: [],
    usage: {
      budgetLeft: unused,
      timeLeft: unused,
      sessionId: unused,
      recordSession: unused,
      capReached: unused,
      addAgent: unused,
      openSession: unused,
      capMain: unused,
      runCommand: unused,
    },
    session: {
      work: unused,
      read: unused,
      answer: unused,
      answerKeepingCache: unused,
      keepsCache: unused,
    },
    secondarySession: unused,
    cappedSession: unused,
    stageLimits: stageLimitsOf(DEFAULT_STAGE_LIMIT_SETTINGS),
    stop: createRunControl().begin("run-1"),
    lastMessage: { current: null },
    ...rest,
  };
  // 種類は、差し替えた実行と、やり直しの保存先から読む。実行の参照を差し替えるテストが、種類も揃えて渡さずに済むように。
  return {
    ...context,
    runKind: readRunKind(context.deps, context.run),
    ...rest,
  };
}
