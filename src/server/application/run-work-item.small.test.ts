import { describe, expect, test } from "bun:test";

import type { PushTargetOutcome } from "@/server/application/check-push-target";
import { loggableError } from "@/server/application/loggable-error";
import type { OpenedSandbox } from "@/server/application/open-sandbox";
import type {
  AgentOutcome,
  AgentRequest,
  RateLimitInfo,
} from "@/server/application/ports/agent-runner";
import type { CommandRunner } from "@/server/application/ports/command-runner";
import {
  type ExtensionSources,
  ExtensionWriteError,
} from "@/server/application/ports/extension-store";
import type {
  GitWorkspace,
  TreeDiffEntry,
} from "@/server/application/ports/git-workspace";
import type {
  LeakScanInput,
  LeakScanResult,
  LeakTextInput,
} from "@/server/application/ports/leak-scanner";
import type { MutationReportRead } from "@/server/application/ports/mutation-report";
import type { ImplementationPrText } from "@/server/application/ports/pr-text";
import type { ProductStageRead } from "@/server/application/ports/product-stage";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import type { RepoConfig } from "@/server/application/ports/repo-config";
import type { RunCleanup } from "@/server/application/ports/run-cleanup-repository";
import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type {
  StatusChange,
  WorkItemRepository,
} from "@/server/application/ports/work-item-repository";
import { createQueryBackoff } from "@/server/application/query-backoff";
import { createRunControl } from "@/server/application/run-control";
import { createRunWorkItem } from "@/server/application/run-work-item";
import {
  outputTail,
  RunFailure,
  type RunWorkItemDeps,
  SessionCapReached,
} from "@/server/application/run-work-item-context";
import {
  createFakeAgentTelemetry,
  createFakeClaimChecks,
  createFakeDesignMockups,
  createFakeDesignRefutations,
  createFakeGateRedos,
  createFakeMockupRevisions,
  createFakeMutationTests,
  createFakeOverviews,
  createFakePrePrReviews,
  createFakeReviewReaders,
  createFakeRunDesigns,
  createFakeRunImages,
  createFakeRunLaunches,
  createFakeRunRecordings,
  createFakeRunRequirements,
  createFakeRunScreenshots,
  createFakeRunSessions,
  createFakeScreenshotFiles,
  NO_IMAGES,
  NO_MOCKUP_FORMAT,
  NO_OBJECTIONS_FORMAT,
} from "@/server/application/run-work-item-context.test-support";
import {
  designPlan,
  designPrompt,
} from "@/server/application/run-work-item-design-prompts";
import type { RedoNote } from "@/server/application/run-work-item-gate-prompts";
import { UNREADABLE_PARENT_PLAN } from "@/server/application/run-work-item-parent-prompts";
import { declaredPhases } from "@/server/application/run-work-item-pattern.test-support";
import {
  continuationPrompt,
  CONTINUE_PROMPT,
  fixPrompt,
  implementPrompt,
} from "@/server/application/run-work-item-prompts";
import {
  requirementsForDesign,
  requirementsPlan,
  requirementsPrompt,
} from "@/server/application/run-work-item-requirements-prompts";
import { MAX_FIXES } from "@/server/application/run-work-item-verify";
import type { SymlinkEntry, TreeChange } from "@/server/domain/ci-files";
import {
  COMMIT_TRAILER,
  UNRECORDED_COMMIT_TRAILER,
} from "@/server/domain/commit-signature";
import type { RunDesign } from "@/server/domain/design";
import { PLAIN_OVERVIEW } from "@/server/domain/design-overview.test-support";
import type {
  MergedExtensions,
  StageExtensions,
} from "@/server/domain/extension";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import { FIX_LIMITS } from "@/server/domain/fix-limits";
import type { FlowPattern, PatternChooser } from "@/server/domain/flow-pattern";
import type { GateDocument, GateRedo } from "@/server/domain/gate-document";
import type { InputRequest } from "@/server/domain/input-request";
import {
  type CommitLeakFinding,
  leakFoundDetail,
  prTextLeakDetail,
  type PrTextLeakFinding,
} from "@/server/domain/leak-findings";
import type { MutationTest } from "@/server/domain/mutation-test";
import type { ClaimCheck } from "@/server/domain/pr-claim-check";
import type { PrePrReview } from "@/server/domain/pre-pr-review";
import type {
  PrePrFindingDraft,
  PrePrReviewFix,
} from "@/server/domain/pre-pr-review-fix";
import type { ProductRunLimits } from "@/server/domain/product-run-limits";
import type {
  FindingLabel,
  ReviewReport,
} from "@/server/domain/pull-request-review";
import type { RunRecording } from "@/server/domain/recording";
import type { RunRequirements } from "@/server/domain/requirements";
import type { FailureKind } from "@/server/domain/run";
import type { RunLaunch } from "@/server/domain/run-launch";
import type { RunScreenshots } from "@/server/domain/screenshots";
import { designMethodsIn } from "@/server/domain/stage-methods";
import type {
  WorkItem,
  WorkItemKind,
  WorkItemStatus,
} from "@/server/domain/work-item";
import { SEMVER_RANGES } from "@/server/infrastructure/npm/semver-range";

// 画面で送った注文。
const person = (note: string) => ({ note, entry: "screen" }) as const;

const NOW = new Date("2026-12-03T09:00:00.000Z");
const SHA = "a".repeat(40);

// 拡張の書き手が、書けずに捨てた部品の記録。
const WRITTEN_SKIP = {
  kind: "skipped",
  name: ".claude/agents/x.md: ignored",
  stage: "repository",
  sha: SHA,
} as const;
const TRAILER = COMMIT_TRAILER;
const RUNS_DIR = "/data/runs";
const WORKTREE = "/data/runs/run-1/worktree";
const SCHEMA = '{"type":"object"}';

const RUN: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/blog",
  branch: "feature/afk-12",
  startedAt: NOW,
  startSha: null,
  phase: "preparing",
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
  commitSignature: TRAILER,
};

const NONCE = "0190-nonce";

// 通常のファイルの、変わった差分。足したファイルの前と、消したファイルの後は、mode を持たない。
function fileChange(status: TreeChange["status"], path: string): TreeChange {
  return {
    status,
    path,
    oldMode: status === "A" ? "000000" : "100644",
    newMode: status === "D" ? "000000" : "100644",
  };
}

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 12,
  title: "Add search",
  kind: "feature",
  description: "Search the posts by title.",
  productId: null,
  repository: "acme/blog",
  status: "running",
  createdAt: NOW,
  updatedAt: NOW,
  position: 1,
  effectiveProductId: null,
};

const CONFIG: RepoConfig = {
  setup: ["bun install"],
  checks: [
    { name: "lint", run: "bun lint" },
    { name: "test", run: "bun test" },
  ],
  prTemplate: null,
  protectedPaths: [],
  workflowChanges: "hold",
};

const FACTORY_STAGE: StageExtensions = {
  stage: "factory",
  sha: null,
  instructions: [{ name: "instructions.md", content: "factory rules" }],
  skills: [],
  agents: [],
  mcpServers: {},
  allow: [],
  deny: [],
  methods: [{ name: "afk-design-data.md", content: "factory method" }],
  reserved: ["afk-review"],
  skipped: [],
};

// 初期設定のタスクにだけ渡す本体。ふつうのタスクには渡さない。
const SETUP_FACTORY_STAGE: StageExtensions = {
  ...FACTORY_STAGE,
  skills: [{ name: "initial-setup", source: "/bundled/initial-setup" }],
  reserved: ["initial-setup"],
};

// プロダクトの拡張リポジトリと、準備のときに読む、その既定のブランチの先頭。
const EXTENSION = "acme/blog-kit";
const EXTENSION_SHA = "e".repeat(40);

const PRODUCT_STAGE: StageExtensions = {
  ...FACTORY_STAGE,
  methods: [],
  stage: "product",
  sha: EXTENSION_SHA,
  instructions: [{ name: "instructions.md", content: "product rules" }],
  reserved: [],
  skipped: [],
};

const REPOSITORY_STAGE: StageExtensions = {
  ...FACTORY_STAGE,
  methods: [],
  stage: "repository",
  sha: SHA,
  instructions: [],
  reserved: [],
  skipped: [],
};

// エージェントが形に沿って返した、PR の題と本文。偽の読み方は、この値だけを読める。
const PR_OUTPUT: ImplementationPrText = {
  title: "feat: add search",
  body: "## 何を変えたか\n\n検索",
  omitted: [],
};

// 入れなかった部分がないときに、ファクトリーが本文の後に足す節。
const NO_OMISSIONS = "## 依頼の範囲で対応しなかったこと\n\nなし";

// 入れなかった部分を読めなかったとき(代わりの本文)に、ファクトリーが本文の後に足す節。
const UNREAD_OMISSIONS =
  "## 依頼の範囲で対応しなかったこと\n\nエージェントの回答から読み取れなかったため、確認できていません。";

// 文で答えさせた起動(`denyToolCalls`)で、エージェントが形に沿って返した、PR の題と本文の文。偽の読み方は、この文だけを読める。
const PR_OUTPUT_TEXT = `===TITLE===\n${PR_OUTPUT.title}\n===BODY===\n${PR_OUTPUT.body}`;

// エージェントが形に沿って返した、要件。偽の読み方は、この値だけを読める。
const REQUIREMENTS_OUTPUT = { summary: "Search the posts by title" };

const REQUIREMENTS = {
  summary: "Search the posts by title",
  acceptanceCriteria: ["Typing in the box narrows the list to matching titles"],
  constraints: [],
  outOfScope: ["Searching the body of a post"],
  openQuestions: [],
};

// 要件と設計を続けて書く実行が、設計の頼みに渡す、分ける案の文脈。
const SPLIT_CONTEXT = {
  criteriaCount: REQUIREMENTS.acceptanceCriteria.length,
  splittable: true,
};

// 設計の頼みに渡す、節の書き方のファイル。この実行のために書いた拡張のフォルダにある。
const METHODS = designMethodsIn(
  "/data/runs/run-1/ext",
  FACTORY_STAGE.methods ?? [],
);

// 実行 `run-1` の、記録済みの要件。
const RECORDED_REQUIREMENTS: RunRequirements = {
  ...REQUIREMENTS,
  runId: "run-1",
  digest: "digest of Search the posts by title",
  costUsd: 0.4,
  activeMs: 1000,
  createdAt: NOW,
  approvedAt: null,
  approvedDigest: null,
  approvedEntry: null,
};

// エージェントが形に沿って返した、設計。偽の読み方は、この値だけを読める。
const DESIGN_OUTPUT = { summary: "Add a search box" };

const DESIGN = {
  summary: "Add a search box",
  approach: "Filter the posts by title in the list component.",
  files: ["src/list.ts"],
  openQuestions: [],
};

// 実行 `run-1` の、記録済みの設計。
const RECORDED_DESIGN: RunDesign = {
  ...DESIGN,
  runId: "run-1",
  digest: "digest of Add a search box",
  costUsd: 0.4,
  activeMs: 1000,
  createdAt: NOW,
  approvedAt: null,
  approvedDigest: null,
  approvedEntry: null,
};

// 要点も記録済みの設計。
const DRAWN_DESIGN: RunDesign = {
  ...RECORDED_DESIGN,
  overview: PLAIN_OVERVIEW,
};

// エージェントが形に沿って返した、PR 前のレビューの報告。偽の読み方は、この値だけを読める。
const REVIEW_OUTPUT = { summary: "Reviewed the change." };
// PR 前のレビューの指摘ごとの答えの、形に沿った結果と、同じ内容の文。
const FINDING_ANSWERS_OUTPUT = { answers: "of the findings" };
const FINDING_ANSWERS_TEXT = `\`\`\`json\n${JSON.stringify(FINDING_ANSWERS_OUTPUT)}\n\`\`\``;

const SIGNED_COMMIT = {
  sha: "b".repeat(40),
  message: `feat: add search\n\n${TRAILER}`,
};

const UNSIGNED_COMMIT = { sha: "c".repeat(40), message: "feat: add search" };

const RATE_LIMIT: RateLimitInfo = {
  status: "allowed",
  resetsAt: null,
  limitType: "five_hour",
  observedAt: new Date("2026-12-03T09:00:00.000Z"),
  windows: [],
};

const RESETS_AT = new Date("2026-12-03T10:00:00.000Z");

// 利用の上限に達した知らせ。解除は1時間後。
const REJECTED: RateLimitInfo = {
  status: "rejected",
  resetsAt: RESETS_AT,
  limitType: "five_hour",
  observedAt: new Date("2026-12-03T09:00:00.000Z"),
  windows: [{ key: "five_hour", utilization: 1, resetsAt: RESETS_AT }],
};

type CommandResult = Awaited<ReturnType<CommandRunner["run"]>>;
type SyncResult = Awaited<ReturnType<GitWorkspace["sync"]>>;
type Commits = Awaited<ReturnType<GitWorkspace["commitsBetween"]>>;
type CreateResult = Awaited<ReturnType<PullRequestHost["create"]>>;
type ParkInput = Parameters<WorkItemRepository["parkForInput"]>[0];

const PASSED: CommandResult = { ok: true, output: "" };

function completed(
  overrides: Partial<Extract<AgentOutcome, { kind: "completed" }>> = {},
): AgentOutcome {
  return {
    kind: "completed",
    sessionId: "session-1",
    totalCostUsd: 1,
    resultText: "Implemented the search.",
    structuredOutput: PR_OUTPUT,
    durationMs: 60_000,
    rateLimit: null,
    ...overrides,
  };
}

// 形に沿った結果(`PR_OUTPUT` と `REVIEW_OUTPUT`)を、同じ内容の文にする。ほかの結果は、そのまま返す。
function inText(outcome: AgentOutcome): AgentOutcome {
  if (outcome.kind !== "completed") return outcome;
  const value = outcome.structuredOutput;
  if (
    value === REVIEW_OUTPUT ||
    value === REQUIREMENTS_OUTPUT ||
    value === DESIGN_OUTPUT
  ) {
    return {
      ...outcome,
      resultText: `\`\`\`json\n${JSON.stringify(value)}\n\`\`\``,
    };
  }
  return outcome.structuredOutput === PR_OUTPUT
    ? { ...outcome, resultText: PR_OUTPUT_TEXT }
    : outcome;
}

// エージェントが途中で止まった結果。`init` を受ける前に止まったものとする。
function stopped(
  kind: "budget_exceeded" | "timed_out" | "error" | "usage_limited",
  rateLimit: RateLimitInfo | null = null,
): AgentOutcome {
  return {
    kind,
    sessionId: null,
    totalCostUsd: null,
    detail: `the agent stopped: ${kind}`,
    durationMs: 100,
    rateLimit,
  };
}

function failedCheck(output: string): CommandResult {
  return { ok: false, output };
}

// 実行に書いた `failedCheck` を、書いた順に取り出す。
function failedCheckWrites(world: { readonly updates: readonly RunChanges[] }) {
  return world.updates.flatMap((changes) =>
    changes.failedCheck === undefined ? [] : [changes.failedCheck],
  );
}

// 呼ぶたびに、次の値を返す。尽きたら最後の値を返し続ける。
function sequence<T>(values: readonly T[], fallback: T): () => T {
  let index = 0;
  return () => {
    const value = values[Math.min(index, values.length - 1)] ?? fallback;
    index += 1;
    return value;
  };
}

type Options = {
  /** 起動の、モデルを呼んだ記録を読む。省くと、記録はない。 */
  listCalls?: RunWorkItemDeps["apiCalls"]["listByLaunch"];
  /** エージェントを起動するたびに、動かす前に呼ぶ。 */
  beforeAgent?: () => void;
  /** セッションの会話が、要約に置き換えられた回数。省くと 0。 */
  summaries?: number;
  run?: Run | null;
  /** null なら、タスクは消してある。 */
  itemStatus?: WorkItemStatus | null;
  /** コマンド1つにかかるミリ秒。偽の時計を、その分だけ進める。 */
  commandMs?: number;
  /** コマンドごとの、かかった時間(ミリ秒)。`commandMs` に足す。省くと、足さない。 */
  slowCommands?: Readonly<Record<string, number>>;
  /** この状態へ移そうとしたときに、タスクが先に動かされていたことにする。 */
  movedBefore?: "in_review" | "paused";
  writePatch?: () => Promise<void>;
  settings?: Partial<FactorySettings>;
  /** タスクのプロダクトの、実行の上限の上書き。渡すと、タスクが `product-1` に属する。 */
  productLimits?: ProductRunLimits;
  /** タスクのプロダクトを消してあるか。消してあると、タスクの効いているプロダクトは未定になる。 */
  productDeleted?: boolean;
  sync?: SyncResult;
  files?: Readonly<Record<string, string>>;
  config?: RepoConfig;
  worktreeCreated?: boolean;
  commandResults?: Readonly<Record<string, readonly CommandResult[]>>;
  repositoryStage?: StageExtensions;
  /** プロダクトの拡張リポジトリを読んだ結果。省くと、`PRODUCT_STAGE`。 */
  productStage?: ProductStageRead;
  /** リポジトリの拡張を読むときに投げる例外。省くと、読める。 */
  repositoryStageError?: Error;
  /** プロダクトの拡張リポジトリを読むときに投げる例外。省くと、読める。 */
  productStageError?: Error;
  /** 拡張リポジトリの PR のテンプレート。省くと、ない。 */
  productTemplate?: string;
  writeExtensions?: () => Promise<never>;
  /** 拡張の書き手が返す記録。省くと、重ねた拡張の記録をそのまま返す。 */
  writtenRecord?: MergedExtensions["record"];
  /** 起動の前に確かめるたびの、書いた後に変わった拡張のファイル。undefined は変わっていない。 */
  extensionChanges?: readonly { path: string | undefined }[];
  outcomes?: readonly AgentOutcome[];
  commits?: readonly Commits[];
  clean?: readonly boolean[];
  /** 確かめるたびの、HEAD が指すブランチ。null は detached HEAD。省くと、いつも実行のブランチ。 */
  heads?: readonly { branch: string | null }[];
  changes?: readonly TreeChange[];
  symlinks?: readonly SymlinkEntry[];
  /**
   * ブランチの先頭を読むたびに返す SHA。尽きたら最後の値を返し続ける。undefined は、ブランチがない。
   * コミットの並び(`commits`)とは別に決める。省くと、次に読むコミットの並びの最後。
   */
  branchHeads?: readonly (string | undefined)[];
  push?: { ok: boolean; detail: string };
  create?: CreateResult;
  removeWorktree?: () => Promise<void>;
  /** 作業のフォルダがあるかの確かめが投げる。 */
  worktreeCheckThrows?: boolean;
  /** 設定のファイルを読むときに投げる失敗。準備の途中の失敗を起こす。省くと、読める。 */
  readConfigThrows?: Error;
  /** タスクの種別。省くと、`ITEM` の種別。 */
  kind?: WorkItemKind;
  /** 止まりの事実を集めるときに、複製から読む、コミットした差分。省くと、空。 */
  diff?: readonly TreeDiffEntry[];
  /** 止まりの事実を集めるときに、作業のフォルダから読む、コミットしていない変更のパス。省くと、なし。 */
  uncommitted?: readonly string[];
  /** 入力待ちにしようとしたときに、保存先が断る(タスクが先に動かされていた)ことにする。 */
  parkRefused?: boolean;
  /** 入力待ちにしようとしたときに、保存先が書けず、例外を投げることにする(開いた止まりが残っていた、など)。 */
  parkThrows?: boolean;
  /** はじめから持つ、PR 前のレビューの記録。省くと、ない。 */
  prePrReviews?: readonly PrePrReview[];
  /** はじめから持つ、ミューテーションテストの記録。省くと、ない。 */
  mutationTests?: readonly MutationTest[];
  /** ミューテーションテストの報告を読んだ結果。省くと、変異のない報告。 */
  mutationReport?: MutationReportRead;
  /** はじめから持つ、録画の記録。省くと、ない。 */
  recordings?: readonly RunRecording[];
  /** 録画の台本と録画のファイルの、パスごとの大きさ(バイト)。省くと、どちらもない。 */
  recordingSizes?: Readonly<Record<string, number>>;
  /** PR に録画と画像を貼った答え。省くと、貼れた。 */
  captureAnswer?: { ok: boolean; detail: string };
  /** はじめから持つ、画面の撮影の記録。省くと、ない。 */
  screenshots?: readonly RunScreenshots[];
  /** 撮影のコマンドが書いた、使える画像の名前。省くと、画面の一覧だけを書く。 */
  screenImages?: readonly string[];
  /** 作業のフォルダを戻せないことにする。 */
  restoreThrows?: boolean;
  /** はじめから持つ、PR 前のレビューの指摘を直した記録。省くと、ない。 */
  prePrFixes?: readonly PrePrReviewFix[];
  /** PR 前のレビューの報告が持つ指摘の印。省くと、指摘なし。 */
  reviewFindings?: readonly FindingLabel[];
  /** 指摘ごとの答え。省くと、最初の指摘を直したと答え、ほかは直さないと答える。 */
  findingAnswers?: readonly PrePrFindingDraft[];
  /** 先頭が、検証したコミットの子孫か。省くと、子孫。 */
  descendant?: boolean;
  /** はじめから持つ、実行ごとの、本文の主張の確認の結果。省くと、ない。 */
  claimRows?: Readonly<Record<string, ClaimCheck>>;
  /** タスクの画像と、書き出し先。省くと、画像のないタスク。 */
  images?: Pick<RunWorkItemDeps, "images" | "imageFiles">;
  /** タスクの題。省くと、`ITEM` の題。 */
  itemTitle?: string;
  /** エージェントが返した、PR の題と本文と、入れなかった部分を読んだ結果。省くと、`PR_OUTPUT`。 */
  prText?: ImplementationPrText;
  /** タスクが選んだパターン。省くと、選んでいない。実行のパターンも、`runPattern` を省くと、これと同じになる。 */
  pattern?: FlowPattern;
  /** 実行が始めたときに決めたパターン。タスクのパターンが選び直された後を表す。省くと、タスクのパターンと同じ。null なら、記録がない。 */
  runPattern?: FlowPattern | null;
  /** タスクのパターンを選んだもの。省くと、誰も選んでいない。 */
  patternChosenBy?: PatternChooser;
  /** はじめから持つ、実行ごとの設計。省くと、ない。 */
  designs?: readonly RunDesign[];
  /** はじめから持つ、実行ごとの要件。省くと、ない。 */
  requirements?: readonly RunRequirements[];
  /** 記録した後に、読み戻せなくなる文書。保存した行が読めない状態を表す。省くと、読み戻せる。 */
  unreadable?: GateDocument;
  /** はじめから持つ、要件のやり直し。省くと、ない。 */
  requirementsRedos?: readonly GateRedo[];
  /** はじめから持つ、設計のやり直し。省くと、ない。 */
  designRedos?: readonly GateRedo[];
  /** 実行が属する流れ(作業のフォルダを持つ実行の ID)。実行の ID から引く。載せていない実行は、自分の流れである。 */
  flows?: Readonly<Record<string, string>>;
  /** 実行の回。文書とやり直しの新旧を決める(`InFlow`)。実行の ID から引く。載せていない実行は、1回目である。 */
  attempts?: Readonly<Record<string, number>>;
  /** 再開のときに、worktree のフォルダが残っているか。省くと残っている。 */
  worktreeExists?: boolean;
  /** 続きの実行が受けた、入力待ちの止まり。省くと、ない。 */
  stop?: InputRequest | undefined;
  /** 止まりが指す、止まった実行。省くと、ない。 */
  stoppedRun?: Run | undefined;
  /** `stop` の実行が、さらに前の止まりの続きだったときの、前の止まり。省くと、ない。 */
  earlierStop?: InputRequest;
  /** 作業のフォルダの上で、続きを始めた止まりの数。省くと 0。 */
  humanInputs?: number;
  /** `humanInputs` のうち、MCP の入口から続けた数。省くと 0。 */
  inputsOverMcp?: number;
  /** 開いている PR を探したときの答え。省くと、ない。 */
  openPullRequest?: { ok: true; number: number; url: string };
  /** 開いている PR の今の本文。省くと、前の流れの記録を持つ本文。 */
  openBody?: string;
  /** 開いている PR の本文を書き換えた結果。省くと、書き換えられる。 */
  rewriteBody?: { ok: boolean; detail: string };
  /** 走査の結果。省くと、見つからない。 */
  leakScan?: LeakScanResult<CommitLeakFinding>;
  /** PR の文の走査の結果。省くと、見つからない。 */
  textScan?:
    | LeakScanResult<PrTextLeakFinding>
    | ((input: LeakTextInput) => LeakScanResult<PrTextLeakFinding>);
  /** push の直前の、向き先の確かめの答え。省くと、push してよい。 */
  pushTarget?: PushTargetOutcome;
  /** 設計から分けたサブタスクの実行にする。親の記録は、消えている。 */
  splitChild?: boolean;
  /** 分けた親の、設計の実行と指紋。省くと、親の記録は読めない。 */
  splitParent?: { readonly runId: string; readonly approvedDigest: string };
  /** 囲いを開いた結果。省くと、囲いが効かない。 */
  confined?: Awaited<ReturnType<RunWorkItemDeps["openConfinement"]>>;
  /** VM を開いた結果。省くと、VM を使えない Mac である。 */
  opened?:
    | Omit<Extract<OpenedSandbox, { ok: true }>, "markPrepared">
    | Extract<OpenedSandbox, { ok: false }>;
  /** この手順の途中で、利用者が止めたことにする。 */
  stopDuring?:
    | "sync"
    | "hasWorktree"
    | "findOpen"
    | "readFile"
    | "command"
    | "readRepositoryStage"
    | "findChange"
    | "agent"
    | "isClean"
    | "push"
    | "writePatch"
    | "setStatus"
    | "leakScan"
    | "textScan"
    /** PR の文を書かせる起動(2回目の起動)の途中。 */
    | "textLaunch"
    | "listSymlinks"
    | "checkPushTarget"
    /** 設定の `prTemplate` のファイル(`docs/pr.md`)の読み取り。 */
    | "readTemplate";
};

// 偽の ports で流れを組み立て、呼び出しと書き込みを記録する。
function setUp(options: Options = {}) {
  const updates: RunChanges[] = [];
  const parks: ParkInput[] = [];
  const statuses: [WorkItemStatus, WorkItemStatus][] = [];
  const changes: StatusChange[] = [];
  const requests: AgentRequest[] = [];
  // PR の本文の主張の判定の起動。ほかの起動と数えない。
  const claimRequests: AgentRequest[] = [];
  const commands: string[] = [];
  const commandTimeouts: number[] = [];
  const commandEnvs: Readonly<Record<string, string>>[] = [];
  const pushes: string[] = [];
  const comparisons: [string, string, string][] = [];
  const diffReads: [string, string, string][] = [];
  const patchStarts: string[] = [];
  let elapsedMs = 0;
  const cleanups: string[] = [];
  const rateLimits: RateLimitInfo[] = [];
  const captureComments: {
    /** 貼る時点で、本文の控えを保存していたか。 */
    readonly keptBody: boolean;
    number: number;
    files: readonly string[];
  }[] = [];
  const created: {
    title: string;
    body: string;
    head: string;
    sha: string;
    base: string;
  }[] = [];
  const written: MergedExtensions[] = [];
  const mcpTargets: { id: string; repository: string }[] = [];
  // VM を開いた頼みと、GitHub の道具を渡した場所。
  const openings: [string, string][] = [];
  const mcpPlaces: string[] = [];
  const events: string[] = [];
  const sources: ExtensionSources[] = [];
  // 拡張の設定に書かせた、コミットの署名。
  const signatures: string[] = [];
  const productReads: [string, string][] = [];
  const logged: [string, unknown][] = [];
  const worktrees: string[] = [];
  const syncs: string[] = [];
  const worktreeChecks: string[] = [];
  const humanInputQueries: string[] = [];
  const readRefs: string[] = [];
  const openLookups: string[] = [];
  const rewritten: { number: number; body: string }[] = [];
  const scheduled: RunCleanup[] = [];
  const leakScans: LeakScanInput[] = [];
  const textScans: LeakTextInput[] = [];
  const gateTargets: unknown[] = [];
  const readPaths: string[] = [];
  const symlinkReads: [string, string][] = [];
  const files: Readonly<Record<string, string>> = options.files ?? {
    ".afktory/config.json": "config",
  };
  const commandResults = new Map(
    Object.entries(options.commandResults ?? {}).map(([command, results]) => [
      command,
      sequence(results, PASSED),
    ]),
  );
  const nextOutcome = sequence(options.outcomes ?? [], completed());
  // `commitsBetween` が呼ばれるたびに、次の並びを返す。尽きたら最後の並びを返し続ける。
  const commitStates: readonly Commits[] = options.commits ?? [];
  let commitCalls = 0;
  const commitsNow = (): Commits =>
    commitStates[Math.min(commitCalls, commitStates.length - 1)] ?? [
      SIGNED_COMMIT,
    ];
  const nextBranchHead =
    options.branchHeads === undefined
      ? undefined
      : sequence<string | undefined>(options.branchHeads, undefined);
  const nextClean = sequence(options.clean ?? [], true);
  const nextHead = sequence(options.heads ?? [], { branch: RUN.branch });
  const nextExtensionChange = sequence(options.extensionChanges ?? [], {
    path: undefined,
  });
  const startedRun = options.run === undefined ? RUN : options.run;
  // 実行のパターンは、省くと、タスクのパターンと同じ。実行の工程は、実行のパターンで決まる。
  const run =
    startedRun === null
      ? null
      : {
          ...startedRun,
          pattern:
            options.runPattern === undefined
              ? (startedRun.pattern ?? options.pattern ?? null)
              : options.runPattern,
        };
  // 主のセッションのほかのセッションが、実行に書く合計は、実物の保存先と同じく、実行の更新に映す。
  const runSessions = createFakeRunSessions([], (totals) => {
    updates.push(totals);
  });
  const runLaunches = createFakeRunLaunches();
  const reviewReaders = createFakeReviewReaders();
  const prePrReviews = createFakePrePrReviews(
    options.prePrReviews,
    options.prePrFixes,
  );
  const mutationTests = createFakeMutationTests(options.mutationTests);
  const runRecordings = createFakeRunRecordings(options.recordings);
  const runScreenshots = createFakeRunScreenshots(options.screenshots);
  const restores: string[] = [];
  const claimChecks = createFakeClaimChecks();
  for (const [runId, row] of Object.entries(options.claimRows ?? {})) {
    claimChecks.save(runId, row, NOW);
  }
  const flowOf = (runId: string) => options.flows?.[runId] ?? runId;
  const attemptOf = (runId: string) => options.attempts?.[runId] ?? 1;
  const runDesigns = createFakeRunDesigns(options.designs, flowOf, attemptOf);
  const designRefutations = createFakeDesignRefutations(runDesigns);
  const designRedos = createFakeGateRedos(
    options.designRedos,
    flowOf,
    attemptOf,
  );
  const runRequirements = createFakeRunRequirements(
    options.requirements,
    flowOf,
    attemptOf,
  );
  const requirementsRedos = createFakeGateRedos(
    options.requirementsRedos,
    flowOf,
    attemptOf,
  );
  const control = createRunControl();
  // 止めようとしたときに、止められたか。
  const canStop: boolean[] = [];
  const stopAt = (step: NonNullable<Options["stopDuring"]>) => {
    if (options.stopDuring !== step) return;
    canStop.push(control.canStop(RUN.id));
    control.stop(RUN.id);
  };

  const runWorkItem = createRunWorkItem({
    runs: {
      findById: (id) => {
        // 実物の保存先と同じく、実行に書いた段階と数字を、読み直した行に映す。
        if (run !== null && id === run.id) {
          const written = latest();
          return {
            ...run,
            ...(written.phase === undefined ? {} : { phase: written.phase }),
            ...(written.fixCount === undefined
              ? {}
              : { fixCount: written.fixCount }),
            ...(written.activeMs === undefined
              ? {}
              : { activeMs: written.activeMs }),
            ...(written.costUsd === undefined
              ? {}
              : { costUsd: written.costUsd }),
            ...(written.failedCheck === undefined
              ? {}
              : { failedCheck: written.failedCheck }),
          };
        }
        return options.stoppedRun !== undefined && id === options.stoppedRun.id
          ? options.stoppedRun
          : undefined;
      },
      update: (_id, changes) => {
        updates.push(changes);
        return true;
      },
      lastPushedSha: () => null,
      listConflictResolutions: () => [],
      listPullRequestCreations: () => [],
      listRevisionPushes: () => [],
      prBodies: () => [],
      prBodyHead: () => null,
      listByWorkItem: () => [],
      targetShas: () => [],
    },
    runSessions,
    runLaunches,
    apiCalls: {
      addAll: () => {},
      listByLaunch: options.listCalls ?? (() => []),
    },
    prePrReviews,
    reviewReaders,
    runOutputs: { prepare: async () => {}, take: async () => {} },
    mutationReport: {
      read: async () =>
        options.mutationReport ?? { kind: "report", mutants: [] },
    },
    mutationTests,
    recordingVideos: { open: async () => undefined },
    recordingFiles: {
      sizeOf: async (path) => options.recordingSizes?.[path],
    },
    runRecordings,
    screenshotFiles: createFakeScreenshotFiles({
      names: ["設定"],
      ...(options.screenImages === undefined
        ? {}
        : { images: options.screenImages }),
    }),
    runScreenshots,
    claimChecks,
    workLog: {
      read: async () => ({ lines: [], headCut: false }),
      countSummaries: async () => options.summaries ?? 0,
    },
    launchRecords: { listByWorkItem: () => new Map() },
    mergedAudits: { findAuditedMergeCommit: () => undefined },
    runRequirements:
      options.unreadable === "requirements"
        ? { ...runRequirements, findByRun: () => undefined }
        : runRequirements,
    requirementsRedos,
    runDesigns:
      options.unreadable === "design"
        ? { ...runDesigns, findByRun: () => undefined }
        : runDesigns,
    designRefutations,
    designRefutationFormat: NO_OBJECTIONS_FORMAT,
    designMockups: createFakeDesignMockups(),
    replaceFile: async () => {},
    ...(options.images ?? NO_IMAGES),
    designMockupFormat: NO_MOCKUP_FORMAT,
    ...createFakeOverviews(),
    designRedos,
    mockupRevisions: createFakeMockupRevisions(),
    inputRequests: {
      findByContinuationRunId: (id) =>
        [options.stop, options.earlierStop].find(
          (stop) => stop?.continuationRunId === id,
        ),
      continuedEntriesOn: (ownerRunId) => {
        humanInputQueries.push(ownerRunId);
        return Array.from({ length: options.humanInputs ?? 0 }, (_, index) =>
          index < (options.inputsOverMcp ?? 0) ? "mcp" : "screen",
        );
      },
    },
    workItems: {
      findById: (id) => {
        const status =
          options.itemStatus === undefined ? "running" : options.itemStatus;
        return id === ITEM.id && status !== null
          ? {
              ...ITEM,
              title: options.itemTitle ?? ITEM.title,
              kind: options.kind ?? ITEM.kind,
              pattern: options.pattern ?? null,
              patternChosenBy: options.patternChosenBy ?? null,
              productId:
                options.productLimits === undefined ? null : "product-1",
              effectiveProductId:
                options.productLimits === undefined ||
                options.productDeleted === true
                  ? null
                  : "product-1",
              status,
            }
          : undefined;
      },
      setStatus: (_id, from, to, change) => {
        stopAt("setStatus");
        statuses.push([from, to]);
        changes.push(change);
        const current =
          options.itemStatus === undefined ? "running" : options.itemStatus;
        const written = current === from && to !== options.movedBefore;
        // 実物の保存先と同じく、状態を移せたときだけ、一緒に渡した実行の変更を書く。
        if (written && change.run !== undefined) updates.push(change.run);
        return written;
      },
      finish: () => true,
      parkForInput: (input) => {
        parks.push(input);
        if (options.parkThrows === true) throw new Error("UNIQUE constraint");
        const current =
          options.itemStatus === undefined ? "running" : options.itemStatus;
        const written = current === "running" && options.parkRefused !== true;
        // 実物の保存先と同じく、書けたときだけ、実行の失敗も一緒に書く。
        if (written && input.change.run !== undefined) {
          updates.push(input.change.run);
        }
        return written;
      },
    },
    settings: {
      get: () => ({ ...DEFAULT_FACTORY_SETTINGS, ...options.settings }),
    },
    git: {
      sync: async (fullName) => {
        stopAt("sync");
        syncs.push(fullName);
        return options.sync ?? { ok: true, defaultBranch: "trunk", sha: SHA };
      },
      branchTaken: async () => false,
      readFile: async (fullName, sha, path) => {
        readPaths.push(path);
        readRefs.push(`${sha}:${path}`);
        stopAt("readFile");
        if (path === "docs/pr.md") stopAt("readTemplate");
        if (options.readConfigThrows !== undefined) {
          throw options.readConfigThrows;
        }
        if (fullName === EXTENSION) {
          return path === "pr-template.md"
            ? options.productTemplate
            : undefined;
        }
        return files[path];
      },
      listFiles: async () => [],
      listPaths: async () => [],
      exportDirectory: async () => {},
      createWorktree: async (_fullName, path) => {
        worktrees.push(path);
        return options.worktreeCreated ?? true;
      },
      hasWorktree: async (path) => {
        worktreeChecks.push(path);
        stopAt("hasWorktree");
        if (options.worktreeCheckThrows === true) {
          throw new Error("git failed");
        }
        return options.worktreeExists ?? true;
      },
      removeWorktree:
        options.removeWorktree ??
        (async (_fullName, path) => {
          cleanups.push(`remove ${path}`);
        }),
      currentBranch: async () => nextHead().branch,
      commitsBetween: async () => {
        const commits = commitsNow();
        commitCalls += 1;
        return commits;
      },
      pullRequestCommits: async () => ({ ok: true, commits: [] }),
      branchHead: async () =>
        nextBranchHead === undefined
          ? commitsNow().at(-1)?.sha
          : nextBranchHead(),
      isClean: async () => {
        stopAt("isClean");
        return nextClean();
      },
      changesSince: async (fullName, from, to) => {
        comparisons.push([fullName, from, to]);
        return options.changes ?? [];
      },
      writePatch:
        options.writePatch ??
        (async (_path, from, file) => {
          stopAt("writePatch");
          patchStarts.push(from);
          cleanups.push(`patch ${file}`);
        }),
      treeDiff: async (fullName, from, to) => {
        diffReads.push([fullName, from, to]);
        return options.diff ?? [];
      },
      fullContextDiff: async () => "",
      textDiff: async () => "",
      writeTextDiff: async (_fullName, from, _to, file) => {
        patchStarts.push(from);
        cleanups.push(`patch ${file}`);
        return "";
      },
      listSymlinks: async (fullName, sha) => {
        symlinkReads.push([fullName, sha]);
        stopAt("listSymlinks");
        return options.symlinks ?? [];
      },
      readBlob: async () => ({ kind: "text", text: "" }),
      readTreeFile: async () => ({ kind: "absent" }),
      blobSizes: async () => new Map(),
      mergeForResolution: async () => ({
        kind: "clean",
        mergeCommit: "0".repeat(40),
      }),
      conflictMarkerPaths: async () => [],
      nameUses: async () => [],
      firstParent: async () => null,
      sealMerge: async () => "0".repeat(40),
      readIdentity: async () => ({ name: "A", email: "a@example.com" }),
      readCommitObject: async () => "",
      supportsMergeResolution: async () => true,
      changedPaths: async () => options.uncommitted ?? [],
      isIgnored: async () => false,
      isAncestor: async () => options.descendant ?? false,
      mergeBase: async () => undefined,
      fetchPullRequestHead: async () => ({ ok: false, detail: "unused" }),
      restoreWorktree: async (_fullName, _path, _branch, sha) => {
        restores.push(sha);
        if (options.restoreThrows === true) throw new Error("index.lock");
      },
    },
    openConfinement: async ({ id }, mode) => {
      events.push(`confine ${id} ${mode}`);
      return options.confined ?? { ok: false, detail: "unused" };
    },
    openSandbox:
      options.opened &&
      (async ({ run: { id }, mode }) => {
        openings.push([id, mode]);
        events.push("open");
        const { opened } = options;
        if (opened?.ok !== true) {
          return opened ?? { ok: false, detail: "unused" };
        }
        return { ...opened, markPrepared: () => events.push("prepared") };
      }),
    commands: {
      run: async (_cwd, command, timeoutMs, _signal, { env, place }) => {
        commands.push(command);
        events.push(`${place.kind}: ${command}`);
        stopAt("command");
        commandTimeouts.push(timeoutMs);
        elapsedMs +=
          (options.commandMs ?? 0) + (options.slowCommands?.[command] ?? 0);
        if (env !== undefined) commandEnvs.push(env);
        return commandResults.get(command)?.() ?? PASSED;
      },
    },
    agentVersion: { read: async () => null },
    agent: {
      run: async (request) => {
        options.beforeAgent?.();
        // PR の本文の主張の判定は、ほかの起動の答えの並びを使わず、`requests` にも数えない。主張は1つも挙げない。
        if (request.launchLabel === "claim_checking") {
          claimRequests.push(request);
          return completed({
            totalCostUsd: 0,
            durationMs: 0,
            structuredOutput: undefined,
          });
        }
        requests.push(request);
        events.push(`${request.place.kind}: agent`);
        stopAt("agent");
        if (requests.length === 2) stopAt("textLaunch");
        const outcome = nextOutcome();
        // 実物のエージェントは、`system/init` を受けた時点で知らせてから、終わる。
        if (outcome.sessionId !== null)
          request.onInit({
            sessionId: outcome.sessionId,
            claudeCodeVersion: null,
            model: null,
          });
        // 文で答えさせた起動は、形に沿った結果を、頼まれた形の文にして返す。
        return request.denyToolCalls === true ? inText(outcome) : outcome;
      },
    },
    pullRequests: {
      addLabel: async () => ({ ok: true, detail: "" }),
      commentWithFiles: async ({ number, files }) => {
        captureComments.push({
          number,
          keptBody: updates.some(({ prBody }) => typeof prBody === "string"),
          files: files.map(({ name }) => name),
        });
        return options.captureAnswer ?? { ok: true, detail: "" };
      },
      push: async ({ fullName, branch, sha }) => {
        pushes.push(`${fullName} ${branch} ${sha}`);
        stopAt("push");
        return options.push ?? { ok: true, detail: "" };
      },
      create: async (input) => {
        created.push(input);
        return (
          options.create ?? {
            ok: true,
            number: 7,
            url: "https://github.com/acme/blog/pull/7",
            reused: false,
          }
        );
      },
      findOpen: async (_fullName, head, sha) => {
        openLookups.push(`${head} ${sha}`);
        stopAt("findOpen");
        return options.openPullRequest;
      },
      rewriteBody: async ({ number, rewrite }) => {
        rewritten.push({
          number,
          body: rewrite(options.openBody ?? OPEN_BODY),
        });
        return options.rewriteBody ?? { ok: true, detail: "" };
      },
      state: async () => ({
        state: "open",
        mergeable: "mergeable",
        baseRefName: "main",
        headSha: null,
        approved: false,
        autoMerge: false,
      }),
    },
    changeRequests: {
      findByRunId: () => undefined,
      recordReplies: () => undefined,
      clearReplies: () => undefined,
    },
    leaks: {
      scan: async (input) => {
        leakScans.push(input);
        stopAt("leakScan");
        return options.leakScan ?? { kind: "clean" };
      },
      scanText: async (input) => {
        textScans.push(input);
        stopAt("textScan");
        return typeof options.textScan === "function"
          ? options.textScan(input)
          : (options.textScan ?? { kind: "clean" });
      },
    },
    packageRegistry: {
      lookup: async () => ({ kind: "missing" }),
      readRecord: async () => ({ kind: "missing" }),
    },
    packageRanges: SEMVER_RANGES,
    readOriginRequest: () => null,
    parseToml: (text: string): unknown => Bun.TOML.parse(text),
    parseYaml: (text: string): unknown => Bun.YAML.parse(text),
    dependencyDeadline: () => new AbortController().signal,
    checkPushTarget: async (target) => {
      gateTargets.push(target);
      stopAt("checkPushTarget");
      return options.pushTarget ?? { kind: "clear" };
    },
    issues: { findByWorkItem: () => undefined },
    splits: {
      findParentOf: () => (options.splitChild === true ? "parent" : undefined),
      findByParent: () =>
        options.splitParent === undefined
          ? undefined
          : { parentId: "parent", createdAt: NOW, ...options.splitParent },
      listChildren: () =>
        options.splitParent === undefined
          ? []
          : [
              {
                childId: ITEM.id,
                parentId: "parent",
                order: 1,
                dependsOn: [],
                criteria: [1],
              },
            ],
      recordArrival: () => undefined,
    },
    products: {
      findRunLimits: (id) =>
        id === "product-1" ? options.productLimits : undefined,
      findRepository: () => undefined,
      listIntakeProducts: () => ({ products: [], unreadable: [] }),
    },
    ciExposure: {
      read: async () => {
        throw new Error("the CI settings are read only for a setup item");
      },
    },
    extensions: {
      write:
        options.writeExtensions ??
        (async (runDir, merged, writeSources, signature) => {
          signatures.push(signature);
          written.push(merged);
          sources.push(writeSources);
          return {
            dir: `${runDir}/ext`,
            expected: {
              tools: ["Bash", "Edit"],
              disallowedTools: [],
              mcpServers: ["docs"],
              pluginName: "afk",
              skills: [],
              agents: [],
              permissionMode: "bypassPermissions",
            },
            record: options.writtenRecord ?? merged.record,
            findChange: async () => {
              stopAt("findChange");
              return nextExtensionChange().path;
            },
          };
        }),
    },
    status: {
      recordRateLimit: (info) => {
        rateLimits.push(info);
      },
    },
    clock: { now: () => new Date(NOW.getTime() + elapsedMs) },
    cleanups: {
      schedule: (cleanup) => {
        scheduled.push(cleanup);
      },
      take: () => undefined,
    },
    control,
    pullRequestConflicts: { set: () => undefined },
    joinableStatus: async () => undefined,
    findingHolds: { labelOf: () => undefined },
    ciJobs: { readHeadChecks: async () => ({ ok: true, value: null }) },
    jobLogs: { readJobLog: async () => ({ ok: true, value: null }) },
    githubBackoff: createQueryBackoff(),
    ids: { generate: () => NONCE },
    agentTelemetry: createFakeAgentTelemetry(),
    dirs: { runs: RUNS_DIR },
    local: { folders: [], people: [], userName: "" },
    logError: (message, error) => {
      logged.push([message, loggableError(error)]);
    },
    log: () => {},
    auditProposals: { known: () => [], numbers: () => new Set<number>() },
    makeDefectItems: () => ({ items: [], left: 0 }),
    addProposalItems: () => {},
    onItemsAdded: () => {},
    readProductStage: async (_git, fullName, sha) => {
      productReads.push([fullName, sha]);
      if (options.productStageError !== undefined) {
        throw options.productStageError;
      }
      return options.productStage ?? { ok: true, stage: PRODUCT_STAGE };
    },
    readRepositoryStage: async () => {
      stopAt("readRepositoryStage");
      if (options.repositoryStageError !== undefined) {
        throw options.repositoryStageError;
      }
      return options.repositoryStage ?? REPOSITORY_STAGE;
    },
    factoryStage: FACTORY_STAGE,
    factorySetupStage: SETUP_FACTORY_STAGE,
    factoryMcpServers: (target, place) => {
      mcpTargets.push(target);
      mcpPlaces.push(place.kind);
      return { "afk-github": { url: "http://127.0.0.1/agent-mcp" } };
    },
    factoryPrTemplate: "factory template",
    parseRepoConfig: (text) => {
      if (text === undefined) return { kind: "missing" };
      if (text === "config") {
        return { kind: "present", config: options.config ?? CONFIG };
      }
      return {
        kind: "invalid",
        issues: { items: [{ kind: "json" }], omitted: 0 },
      };
    },
    prText: {
      jsonSchema: SCHEMA,
      parse: (value): ImplementationPrText | undefined =>
        value === PR_OUTPUT ? { ...PR_OUTPUT, ...options.prText } : undefined,
      parseText: (text): ImplementationPrText | undefined =>
        text === PR_OUTPUT_TEXT
          ? { ...PR_OUTPUT, ...options.prText }
          : undefined,
    },
    // 実装のタスクは、修正の実行ではないので、答えを書かせない。
    entryReplies: {
      jsonSchema: SCHEMA,
      prBodyJsonSchema: SCHEMA,
      parse: () => undefined,
      parsePrBody: () => undefined,
      parseResolvedFindings: () => [],
    },
    findingAnswers: {
      jsonSchema: SCHEMA,
      parse: (value, labels) =>
        typeof value === "object" &&
        value !== null &&
        "answers" in value &&
        value.answers === FINDING_ANSWERS_OUTPUT.answers
          ? (options.findingAnswers ??
            labels.map((_label, index) => ({
              finding: index + 1,
              status: index === 0 ? "fixed" : "declined",
              reply: index === 0 ? "Fixed it" : "Not needed",
            })))
          : undefined,
    },
    unseenScreens: { jsonSchema: SCHEMA, parse: () => [] },
    // PR の本文の主張の判定は、主張を1つも挙げない。
    claimJudge: { jsonSchema: SCHEMA, parse: () => [] },
    // 実装のタスクは、初期設定の PR の文を使わない。
    setupPrText: {
      jsonSchema: SCHEMA,
      parse: () => undefined,
      parseText: () => undefined,
    },
    // 要件の段階が使う。形に沿った要件は、`REQUIREMENTS_OUTPUT` だけである。
    requirementsFormat: {
      jsonSchema: SCHEMA,
      parse: (value) =>
        Bun.deepEquals(value, REQUIREMENTS_OUTPUT)
          ? { kind: "read", requirements: REQUIREMENTS }
          : { kind: "invalid" },
    },
    // 設計の段階が使う。形に沿った設計は、`DESIGN_OUTPUT` だけである。
    designFormat: {
      jsonSchema: SCHEMA,
      parse: (value) =>
        Bun.deepEquals(value, DESIGN_OUTPUT)
          ? { kind: "read", design: DESIGN }
          : { kind: "invalid" },
    },
    // 実装のタスクは、調査の報告を使わない。
    investigationReport: { jsonSchema: SCHEMA, parse: () => undefined },
    // PR 前のレビューが使う。形に沿った報告は、`REVIEW_OUTPUT` と同じ値だけである。
    reviewReport: {
      jsonSchema: SCHEMA,
      parse: (value, facts): ReviewReport | undefined =>
        Bun.deepEquals(value, REVIEW_OUTPUT)
          ? {
              outcome: "reviewed",
              stopReason: null,
              summary: "Reviewed the change.",
              findings: (options.reviewFindings ?? []).map((label, index) => ({
                path: "src/search.ts",
                line: index + 1,
                label,
                depth: null,
                aspect: null,
                title: `Finding ${index + 1}`,
                body: "",
                checked: [],
              })),
              unverified: [],
              checked: [],
              ciFailed: false,
              aspects: null,
              headSha: facts.headSha,
              mode: facts.mode,
              executed: facts.executed,
              ranPrCode: null,
              previous: null,
              unstructured: false,
              truncated: false,
            }
          : undefined,
    },
    reviewCoordination: { jsonSchema: "{}", parse: () => undefined },
    reviewTriage: { jsonSchema: "{}", parse: () => undefined },
    pullRequestIntake: {
      findByWorkItem: () => undefined,
      adoptKeptRelabel: () => {},
    },
    reviewPullRequests: {
      readPullRequest: async () => ({ ok: true, value: null }),
      readHeadChecks: async () => ({ ok: true, value: null }),
      readJobLog: async () => ({ ok: true, value: null }),
    },
    reviews: {
      record: () => {},
      findByRunId: () => undefined,
      findRereview: () => ({ trigger: "label", replies: [], previous: null }),
      changeMode: () => {},
      recordPrevious: () => {},
      settle: () => {},
      beginReads: () => {},
      endReads: () => {},
      recordChanges: () => {},
      markDiffRead: () => {},
    },
    wait: async () => {},
  });

  // 実行に書いた値を、書いた順に重ねたもの。
  const latest = (): RunChanges =>
    updates.reduce<RunChanges>((all, changes) => ({ ...all, ...changes }), {});
  return {
    start: () => runWorkItem(RUN.id),
    updates,
    runSessions,
    runLaunches,
    prePrReviews,
    mutationTests,
    runRecordings,
    runScreenshots,
    restores,
    claimChecks,
    runRequirements,
    runDesigns,
    parks,
    diffReads,
    latest,
    statuses,
    changes,
    requests,
    claimRequests,
    commands,
    commandTimeouts,
    commandEnvs,
    pushes,
    comparisons,
    patchStarts,
    cleanups,
    rateLimits,
    created,
    captureComments,
    written,
    openings,
    mcpPlaces,
    events,
    mcpTargets,
    sources,
    signatures,
    productReads,
    logged,
    worktrees,
    syncs,
    worktreeChecks,
    humanInputQueries,
    readRefs,
    openLookups,
    rewritten,
    scheduled,
    leakScans,
    textScans,
    gateTargets,
    symlinkReads,
    readPaths,
    control,
    canStop,
  };
}

// 実装の途中で一時停止し、再開した実行。準備は終えてあり、時間と金額を使ってある。
const RESUMED: Run = {
  ...RUN,
  startSha: SHA,
  defaultBranch: "release",
  phase: "implementing",
  sessionId: "session-0",
  activeMs: 10 * 60_000,
  costUsd: 2,
  extensions: "[]",
};

// PR の作成の途中で一時停止(かファクトリーの停止)をした実行。前の流れが PR を作り終えていることがある。
const PUBLISHING: Run = { ...RESUMED, phase: "publishing" };
const OPEN_PR = {
  ok: true,
  number: 9,
  url: "https://github.com/acme/blog/pull/9",
} as const;
// 新しく作った PR の本文の、ファクトリーの記録。本文は、エージェントの書いた本文と記録を、空の行でつないだもの。
async function composedRecord(options: Options = {}): Promise<string> {
  const world = setUp(options);
  await world.start();
  return (world.created[0]?.body ?? "").slice(
    `${PR_OUTPUT.body}\n\n${NO_OMISSIONS}\n\n`.length,
  );
}

// 実行が作った PR の記録の後に、再開した実行が使う、本文の主張の確認の結果。作った実行が保存したものである。
async function composedClaimRows(): Promise<Record<string, ClaimCheck>> {
  const world = setUp();
  await world.start();
  return Object.fromEntries(world.claimChecks.rows());
}

// 前の流れが作った PR の本文。エージェントの書いた本文の後に、その時のファクトリーの記録がある。
const OPEN_BODY =
  "人が書いた本文\n\n<details>\n\n<summary>ファクトリーの記録</summary>\n\n古い記録\n\n</details>";

describe("createRunWorkItem", () => {
  describe("the call totals of the launches", () => {
    // 前の流れが、集計を書けずに残した起動。
    const LEFT_BEHIND: RunLaunch = {
      runId: RUN.id,
      label: "implementing",
      claudeCodeVersion: null,
      initializedAt: NOW,
      telemetryKey: "left-behind",
      requestedModel: null,
      requestedEffort: null,
      model: null,
      usedModels: null,
      callTotals: null,
    };

    test("are filled for a launch that was left behind, before the first launch", async () => {
      const seen: unknown[] = [];
      const world = setUp({
        beforeAgent: () => {
          seen.push(world.runLaunches.rows()[0]?.callTotals);
        },
      });
      world.runLaunches.add(LEFT_BEHIND, {
        sessionId: "session-0",
        toolSet: "work",
      });

      await world.start();

      expect(seen[0]).toEqual([]);
    });

    test("are filled at the end of the flow when a launch could not write them", async () => {
      let reads = 0;
      const world = setUp({
        listCalls: () => {
          reads += 1;
          if (reads === 1) throw new Error("database is locked");
          return [];
        },
      });

      await world.start();

      expect(world.runLaunches.rows().map((row) => row.callTotals)).toEqual(
        world.runLaunches.rows().map(() => []),
      );
    });

    test("are filled at the end of a flow that failed", async () => {
      const world = setUp({
        sync: { ok: false, detail: "offline" },
        listCalls: () => {
          reads += 1;
          if (reads === 1) throw new Error("database is locked");
          return [];
        },
      });
      let reads = 0;
      world.runLaunches.add(LEFT_BEHIND, {
        sessionId: "session-0",
        toolSet: "work",
      });

      await world.start();

      expect(world.runLaunches.rows().map((row) => row.callTotals)).toEqual([
        [],
      ]);
    });
  });

  describe("status changes", () => {
    test("records the pull request as a factory change", async () => {
      const world = setUp();

      await world.start();

      expect(world.changes).toEqual([
        expect.objectContaining({
          at: NOW,
          actor: "factory",
          reason: "pr_created",
          runId: RUN.id,
        }),
      ]);
    });

    test("records the failure kind as the reason", async () => {
      const world = setUp({ sync: { ok: false, detail: "offline" } });

      await world.start();

      expect(world.changes).toEqual([
        expect.objectContaining({
          at: NOW,
          actor: "factory",
          reason: "setup_failed",
          runId: RUN.id,
        }),
      ]);
    });

    test("writes the success of the run with the status in one change", async () => {
      const world = setUp();

      await world.start();

      expect(world.changes[0]?.run).toEqual({
        result: "succeeded",
        prNumber: 7,
        prUrl: "https://github.com/acme/blog/pull/7",
        pushedSha: SIGNED_COMMIT.sha,
        finishedAt: NOW,
        changeSummary: {
          fileCount: 0,
          addedLines: 0,
          deletedLines: 0,
          binaryFileCount: 0,
          productionLines: 0,
          flags: [],
        },
        prBody: `${PR_OUTPUT.body}\n\n${NO_OMISSIONS}`,
      });
    });

    test("records the size of the pull request on the success of the run", async () => {
      const world = setUp({
        diff: [
          {
            ...fileChange("M", "src/search.ts"),
            oldOid: "1".repeat(40),
            newOid: "2".repeat(40),
            added: 12,
            deleted: 3,
          },
        ],
      });

      await world.start();

      expect(world.changes[0]?.run?.changeSummary).toMatchObject({
        fileCount: 1,
        addedLines: 12,
        deletedLines: 3,
      });
    });

    test("writes the failure of the run with the status in one change", async () => {
      const world = setUp({ sync: { ok: false, detail: "offline" } });

      await world.start();

      expect(world.changes[0]?.run).toEqual({
        result: "failed",
        failureKind: "setup_failed",
        failureDetail: "offline",
        failedCheck: null,
        finishedAt: NOW,
      });
    });

    test("writes the failure on the run alone when the work item moved", async () => {
      const world = setUp({ itemStatus: "failed" });

      await world.start();

      expect(world.updates.at(-1)).toMatchObject({
        result: "failed",
        failureKind: "agent_error",
      });
    });
  });

  describe("when everything passes", () => {
    test("puts the work item in review", async () => {
      const world = setUp();

      await world.start();

      expect(world.statuses).toEqual([["running", "in_review"]]);
    });

    test("records the success and the pull request on the run", async () => {
      const world = setUp();

      await world.start();

      expect(world.latest()).toEqual(
        expect.objectContaining({
          result: "succeeded",
          prNumber: 7,
          prUrl: "https://github.com/acme/blog/pull/7",
          finishedAt: NOW,
        }),
      );
    });

    test("writes the phases in order", async () => {
      const world = setUp();

      await world.start();

      expect(world.updates.flatMap((changes) => changes.phase ?? [])).toEqual([
        "preparing",
        "implementing",
        "verifying",
        "publishing",
      ]);
    });

    test("writes the phases that the implementation pattern declares", async () => {
      const world = setUp();

      await world.start();

      expect(world.updates.flatMap((changes) => changes.phase ?? [])).toEqual([
        ...declaredPhases("implementation", ["fixing"]),
      ]);
    });

    test("records the start commit", async () => {
      const world = setUp();

      await world.start();

      expect(world.latest().startSha).toBe(SHA);
    });

    test("records the extensions it passed as JSON", async () => {
      const world = setUp();

      await world.start();

      expect(world.latest().extensions).toBe(
        JSON.stringify([
          {
            kind: "instructions",
            name: "instructions.md",
            stage: "factory",
            sha: null,
          },
          { kind: "mcp", name: "afk-github", stage: "factory", sha: null },
        ]),
      );
    });

    test("does not pass the setup skill to an ordinary item", async () => {
      const world = setUp();

      await world.start();

      expect(world.latest().extensions).not.toContain("initial-setup");
    });

    test("lets an ordinary item use the name that only the setup stage reserves", async () => {
      const world = setUp({
        repositoryStage: {
          ...REPOSITORY_STAGE,
          skills: [
            { name: "initial-setup", source: ".claude/skills/initial-setup" },
          ],
        },
      });

      await world.start();

      expect(world.latest().extensions).toContain(
        '{"kind":"skill","name":"initial-setup","stage":"repository"',
      );
    });

    test("names the file of the repository on a section that the factory has none for", async () => {
      const world = setUp({
        run: { ...RUN, pattern: "design_first" },
        repositoryStage: {
          ...REPOSITORY_STAGE,
          methods: [{ name: "afk-design-screen.md", content: "our way" }],
        },
      });

      await world.start();

      expect(world.requests[0]?.prompt).toContain(
        "当てはまるなら、書く前に `/data/runs/run-1/ext/methods/afk-design-screen.md` を Read で読んでください",
      );
    });

    test.each([
      ["implementation", "afk-implement.md"],
      ["design_first", "afk-design.md"],
      ["requirements_first", "afk-requirements.md"],
    ] as const)(
      "puts the method of the repository in the first prompt of %s",
      async (pattern, name) => {
        const world = setUp({
          run: { ...RUN, pattern },
          repositoryStage: {
            ...REPOSITORY_STAGE,
            methods: [{ name, content: "our way" }],
          },
        });

        await world.start();

        expect(world.requests[0]?.prompt).toContain(
          "<method>\nour way\n</method>",
        );
      },
    );

    test("records the extensions as the writer reports them", async () => {
      const world = setUp({ writtenRecord: [WRITTEN_SKIP] });

      await world.start();

      expect(world.latest().extensions).toBe(JSON.stringify([WRITTEN_SKIP]));
    });

    test("lists the extensions as the writer reports them in the body", async () => {
      const world = setUp({ writtenRecord: [WRITTEN_SKIP] });

      await world.start();

      expect(world.created[0]?.body).toContain(
        "- skipped: `.claude/agents/x.md: ignored`（repository aaaaaaa）",
      );
    });

    test("runs the setup commands and then the checks in order", async () => {
      const world = setUp();

      await world.start();

      expect(world.commands).toEqual(["bun install", "bun lint", "bun test"]);
    });

    test("asks the agent for the work item by title and description", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[0]?.prompt).toBe(
        implementPrompt(ITEM, () => NONCE),
      );
    });

    test("opens the pull request from the run branch into the default branch", async () => {
      const world = setUp();

      await world.start();

      expect(world.created[0]).toMatchObject({
        head: "feature/afk-12",
        base: "trunk",
        title: "feat: add search",
      });
    });

    test("passes the pushed commit to check an open pull request against", async () => {
      const world = setUp();

      await world.start();

      expect(world.created[0]?.sha).toBe(SIGNED_COMMIT.sha);
    });

    test("appends the factory record to the body the agent wrote", async () => {
      const world = setUp();

      await world.start();

      expect(world.created[0]?.body).toBe(
        [
          "## 何を変えたか",
          "検索",
          NO_OMISSIONS,
          "<details>",
          "<summary>ファクトリーの記録</summary>",
          "#### 注意が必要な変更",
          "- なし",
          "#### 本文の主張の確認",
          "- 記録と合わない主張は見つかっていません",
          "#### 検証",
          "- 直した回数: 0\n- `lint`: 通った\n- `test`: 通った",
          "#### 拡張",
          "- instructions: `instructions.md`（factory）\n- mcp: `afk-github`（factory）",
          "</details>",
        ].join("\n\n"),
      );
    });

    test("pushes the verified commit to the run branch of the run repository", async () => {
      const world = setUp();

      await world.start();

      expect(world.pushes).toEqual([
        `acme/blog feature/afk-12 ${SIGNED_COMMIT.sha}`,
      ]);
    });

    test("pushes the newest of the verified commits", async () => {
      const newest = { ...SIGNED_COMMIT, sha: "e".repeat(40) };
      const world = setUp({ commits: [[SIGNED_COMMIT, newest]] });

      await world.start();

      expect(world.pushes).toEqual([`acme/blog feature/afk-12 ${newest.sha}`]);
    });

    test("flags the changes up to the verified commit", async () => {
      const world = setUp();

      await world.start();

      // 1回目は、画面のコードを変えたかを、検証の前に読む。
      expect(world.comparisons).toEqual([
        ["acme/blog", SHA, SIGNED_COMMIT.sha],
        ["acme/blog", SHA, SIGNED_COMMIT.sha],
      ]);
    });

    test("asks for the unseen screens after the work, before the checks, when the screen code changed", async () => {
      const world = setUp({ changes: [fileChange("M", "src/search.tsx")] });

      await world.start();

      expect(
        world.requests.map(({ launchLabel, resumeSessionId }) => [
          launchLabel,
          resumeSessionId,
        ]),
      ).toEqual([
        ["implementing", null],
        ["implementing", "session-1"],
        ["publishing", "session-1"],
      ]);
    });

    test("does not ask for the unseen screens when the run goes on from a fix of the checks", async () => {
      const world = setUp({
        run: { ...RESUMED, phase: "fixing", fixCount: 1 },
        changes: [fileChange("M", "src/search.tsx")],
      });

      await world.start();

      expect(world.requests.map(({ launchLabel }) => launchLabel)).toEqual([
        "fixing",
        "publishing",
      ]);
    });

    test("does not ask for the unseen screens when the run goes on from the checks", async () => {
      const world = setUp({
        run: { ...RUN, phase: "verifying", sessionId: "session-1" },
        changes: [fileChange("M", "src/search.tsx")],
      });

      await world.start();

      expect(world.requests.map(({ launchLabel }) => launchLabel)).toEqual([
        "publishing",
      ]);
    });

    test("keeps the worktree for the review", async () => {
      const world = setUp();

      await world.start();

      expect(world.cleanups).toEqual([]);
    });
  });

  test.each<[string, Run | null]>([
    ["missing run", null],
    ["finished run", { ...RUN, result: "failed" }],
    // 着手がタスクと実行を進行中にしてから、流れが始まるまでの間に、一時停止されたとき。
    ["run paused before its flow began", { ...RUN, result: "paused" }],
  ])("does nothing (%s)", async (_case, run) => {
    const world = setUp({ run });

    await world.start();

    expect([world.updates, world.requests]).toEqual([[], []]);
  });

  test.each<[string, WorkItemStatus | null]>([
    ["work item not running", "failed"],
    ["work item deleted", null],
  ])(
    "fails the run without starting the agent (%s)",
    async (_case, itemStatus) => {
      const world = setUp({ itemStatus });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
        world.requests.length,
      ]).toEqual(["agent_error", "the work item is not running", 0]);
    },
  );

  test.each<[string, Options]>([
    ["sync fails", { sync: { ok: false, detail: "fetch failed" } }],
    ["config unreadable", { files: {} }],
    ["worktree not created", { worktreeCreated: false }],
    [
      "setup command fails",
      { commandResults: { "bun install": [failedCheck("no lockfile")] } },
    ],
  ])("fails with setup_failed (%s)", async (_case, options) => {
    const world = setUp(options);

    await world.start();

    expect(world.latest().failureKind).toBe("setup_failed");
  });

  test("fails with setup_failed and says the config is malformed", async () => {
    const world = setUp({ files: { ".afktory/config.json": "malformed" } });

    await world.start();

    expect([world.latest().failureKind, world.latest().failureDetail]).toEqual([
      "setup_failed",
      ".afktory/config.json is malformed",
    ]);
  });

  test("says the config could not be read when the file is missing", async () => {
    const world = setUp({ files: {} });

    await world.start();

    expect(world.latest().failureDetail).toBe(
      "could not read .afktory/config.json",
    );
  });

  test("puts the tail of the setup output in the detail", async () => {
    const output = `HEAD${"x".repeat(5000)}TAIL`;
    const world = setUp({
      commandResults: { "bun install": [failedCheck(output)] },
    });

    await world.start();

    expect(world.latest().failureDetail).toBe(
      `setup command bun install failed:\n${outputTail(output)}`,
    );
  });

  test("fails with extension_mismatch when the repository uses a reserved name", async () => {
    const world = setUp({
      repositoryStage: {
        ...REPOSITORY_STAGE,
        skills: [{ name: "afk-review", source: ".claude/skills/afk-review" }],
      },
    });

    await world.start();

    expect([world.latest().failureKind, world.latest().failureDetail]).toEqual([
      "extension_mismatch",
      "the repository uses names reserved by the factory: afk-review. The factory ships these itself and a repository cannot replace them: rename or remove them in the repository",
    ]);
  });

  test("fails with extension_mismatch when the repository has skills that would overwrite each other", async () => {
    const world = setUp({
      repositoryStage: {
        ...REPOSITORY_STAGE,
        skills: [
          { name: "Foo", source: ".claude/skills/Foo" },
          { name: "foo", source: ".claude/skills/foo" },
        ],
      },
    });

    await world.start();

    expect([world.latest().failureKind, world.latest().failureDetail]).toEqual([
      "extension_mismatch",
      "the repository has parts whose names differ only in case or form, so they would overwrite each other: Foo and foo. Rename or remove one of each pair",
    ]);
  });

  test("reports a reserved name that the repository wrote in another case under the reserved spelling", async () => {
    const world = setUp({
      repositoryStage: {
        ...REPOSITORY_STAGE,
        skills: [{ name: "AFK-Review", source: ".claude/skills/AFK-Review" }],
      },
    });

    await world.start();

    expect(world.latest().failureDetail).toStartWith(
      "the repository uses names reserved by the factory: afk-review.",
    );
  });

  test.each<[string, AgentOutcome, string]>([
    [
      "extension_mismatch",
      {
        kind: "extension_mismatch",
        sessionId: null,
        mismatches: ["unexpected tool: Gmail", "missing skill: afk:x"],
        durationMs: 100,
      },
      "unexpected tool: Gmail\nmissing skill: afk:x",
    ],
    ["time_exceeded", stopped("timed_out"), "the agent stopped: timed_out"],
    [
      "budget_exceeded",
      stopped("budget_exceeded"),
      "the agent stopped: budget_exceeded",
    ],
    ["agent_error", stopped("error"), "the agent stopped: error"],
  ])(
    "fails with the kind of the agent outcome (%s)",
    async (failureKind, outcome, detail) => {
      const world = setUp({ outcomes: [outcome] });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
      ]).toEqual([failureKind, detail]);
    },
  );

  test("fails with extension_mismatch when an extension file changed before a later invocation", async () => {
    const world = setUp({
      extensionChanges: [{ path: undefined }, { path: "settings.json" }],
    });

    await world.start();

    expect([
      world.latest().failureKind,
      world.latest().failureDetail,
      world.requests.length,
    ]).toEqual([
      "extension_mismatch",
      "the extension file ext/settings.json changed after the factory wrote it",
      1,
    ]);
  });

  describe("verification", () => {
    test("fails with no_commits when the agent made no commits", async () => {
      const world = setUp({ commits: [[]] });

      await world.start();

      expect(world.latest().failureKind).toBe("no_commits");
    });

    test("fails with no_commits when the branch is still at the range base", async () => {
      const world = setUp({ commits: [[]], branchHeads: [SHA] });

      await world.start();

      expect(world.latest().failureKind).toBe("no_commits");
    });

    test("does not ask for a fix when the agent made no commits", async () => {
      const world = setUp({ commits: [[]] });

      await world.start();

      expect(world.requests).toHaveLength(1);
    });

    test("keeps the implementing phase when the agent made no commits", async () => {
      const world = setUp({ commits: [[]] });

      await world.start();

      expect(world.latest().phase).toBe("implementing");
    });

    test("writes no verifying phase when the agent made no commits", async () => {
      const world = setUp({ commits: [[]] });

      await world.start();

      expect(world.updates.flatMap((changes) => changes.phase ?? [])).toEqual([
        "preparing",
        "implementing",
      ]);
    });

    test("keeps the fixing phase when a fix round leaves no commits", async () => {
      const world = setUp({
        commandResults: { "bun lint": [failedCheck("lint error")] },
        commits: [[SIGNED_COMMIT], []],
      });

      await world.start();

      expect(world.latest().phase).toBe("fixing");
    });

    test("writes no phase when a resumed run in the fixing phase made no commits", async () => {
      const world = setUp({
        run: { ...RESUMED, phase: "fixing", fixCount: 1 },
        commits: [[]],
      });

      await world.start();

      expect(world.updates.flatMap((changes) => changes.phase ?? [])).toEqual(
        [],
      );
    });

    test("enters the verifying phase when the worktree left the branch", async () => {
      const world = setUp({
        heads: [{ branch: "main" }, { branch: RUN.branch }],
      });

      await world.start();

      expect(world.updates.flatMap((changes) => changes.phase ?? [])).toEqual([
        "preparing",
        "implementing",
        "verifying",
        "fixing",
        "verifying",
        "publishing",
      ]);
    });

    test("opens the pull request after one fix", async () => {
      const world = setUp({
        commandResults: { "bun lint": [failedCheck("lint error"), PASSED] },
      });

      await world.start();

      expect(world.latest()).toMatchObject({
        fixCount: 1,
        result: "succeeded",
      });
    });

    test("writes the fixing phase between verifications", async () => {
      const world = setUp({
        commandResults: { "bun lint": [failedCheck("lint error"), PASSED] },
      });

      await world.start();

      expect(world.updates.flatMap((changes) => changes.phase ?? [])).toEqual([
        "preparing",
        "implementing",
        "verifying",
        "fixing",
        "verifying",
        "publishing",
      ]);
    });

    test.each<[string, Options, FailureKind]>([
      [
        "a check keeps failing",
        { commandResults: { "bun lint": [failedCheck("lint error")] } },
        "checks_failed",
      ],
      ["changes stay uncommitted", { clean: [false] }, "checks_failed"],
      [
        "HEAD stays off the branch",
        { heads: [{ branch: null }] },
        "checks_failed",
      ],
      [
        "a commit keeps missing the trailer",
        { commits: [[SIGNED_COMMIT, UNSIGNED_COMMIT]] },
        "missing_trailer",
      ],
      [
        "a check fails and a commit misses the trailer",
        {
          commandResults: { "bun test": [failedCheck("test error")] },
          commits: [[UNSIGNED_COMMIT]],
        },
        "checks_failed",
      ],
    ])(
      "fails after two fixes with the first problem (%s)",
      async (_case, options, failureKind) => {
        const world = setUp(options);

        await world.start();

        expect([world.latest().failureKind, world.requests.length]).toEqual([
          failureKind,
          3,
        ]);
      },
    );

    test("records the name of the check that keeps failing", async () => {
      const world = setUp({
        commandResults: { "bun test": [failedCheck("test error")] },
      });

      await world.start();

      expect(world.latest().failedCheck).toBe("test");
    });

    test("records the failing check while the agent fixes it", async () => {
      const world = setUp({
        commandResults: { "bun lint": [failedCheck("lint error"), PASSED] },
      });

      await world.start();

      expect(failedCheckWrites(world)).toEqual(["lint", null]);
    });

    test("resets the failed check once the checks pass", async () => {
      const world = setUp({
        commandResults: { "bun lint": [failedCheck("lint error"), PASSED] },
      });

      await world.start();

      expect(world.latest().failedCheck).toBeNull();
    });

    test("follows the last check result when another check fails next", async () => {
      const world = setUp({
        commandResults: {
          "bun lint": [failedCheck("lint error"), PASSED],
          "bun test": [failedCheck("test error")],
        },
      });

      await world.start();

      expect(failedCheckWrites(world)).toEqual(["lint", "test"]);
    });

    test("does not write the failed check again while the same check fails", async () => {
      const world = setUp({
        commandResults: { "bun lint": [failedCheck("lint error")] },
      });

      await world.start();

      expect(failedCheckWrites(world)).toEqual(["lint"]);
    });

    test.each<[string, Options]>([
      ["changes stay uncommitted", { clean: [false] }],
      ["HEAD stays off the branch", { heads: [{ branch: null }] }],
    ])(
      "does not record a failed check when no check failed (%s)",
      async (_case, options) => {
        const world = setUp(options);

        await world.start();

        expect(failedCheckWrites(world)).toEqual([]);
      },
    );

    test("clears the failed check when the commits then miss the trailer", async () => {
      const world = setUp({
        commandResults: { "bun lint": [failedCheck("lint error"), PASSED] },
        commits: [[SIGNED_COMMIT], [UNSIGNED_COMMIT]],
      });

      await world.start();

      expect([world.latest().failureKind, world.latest().failedCheck]).toEqual([
        "missing_trailer",
        null,
      ]);
    });

    test("clears the failed check when the run then fails for another reason", async () => {
      const world = setUp({
        commandResults: { "bun lint": [failedCheck("lint error")] },
        commits: [[SIGNED_COMMIT], []],
      });

      await world.start();

      expect([world.latest().failureKind, world.latest().failedCheck]).toEqual([
        "no_commits",
        null,
      ]);
    });

    test("puts every remaining problem in the detail", async () => {
      const world = setUp({
        clean: [false],
        commandResults: { "bun test": [failedCheck("test error")] },
        commits: [[UNSIGNED_COMMIT]],
      });

      await world.start();

      expect(world.latest().failureDetail).toBe(
        [
          "the worktree has uncommitted changes",
          "check test failed:\ntest error",
          `commits without the commit signature: ccccccc (the signature: "${TRAILER}")`,
        ].join("\n\n"),
      );
    });

    test("asks the agent to come back to the branch with its commits", async () => {
      const world = setUp({
        heads: [{ branch: null }, { branch: RUN.branch }],
      });

      await world.start();

      expect(world.requests[1]?.prompt).toBe(
        fixPrompt(
          [
            {
              detail:
                "the worktree is not on the branch feature/afk-12 (HEAD is detached): switch back to feature/afk-12 and bring your commits to it",
            },
          ],
          () => NONCE,
        ),
      );
    });

    test("fences the branch the agent moved HEAD to", async () => {
      const world = setUp({
        heads: [{ branch: "main" }, { branch: RUN.branch }],
      });

      await world.start();

      expect(world.requests[1]?.prompt).toBe(
        fixPrompt(
          [
            {
              detail:
                "the worktree is not on the branch feature/afk-12 (HEAD is on the branch in the tag below): switch back to feature/afk-12 and bring your commits to it",
              currentBranch: "main",
            },
          ],
          () => NONCE,
        ),
      );
    });

    test("does not run the checks while HEAD is off the branch", async () => {
      const world = setUp({
        heads: [{ branch: "main" }, { branch: RUN.branch }],
      });

      await world.start();

      expect(world.commands).toEqual(["bun install", "bun lint", "bun test"]);
    });

    test.each<[string, string | null, string]>([
      ["detached", null, "HEAD is detached"],
      ["other branch", "main", "HEAD is on main"],
    ])(
      "names where HEAD is when it stays off the branch (%s)",
      async (_case, branch, where) => {
        const world = setUp({ heads: [{ branch }] });

        await world.start();

        expect(world.latest().failureDetail).toBe(
          `the worktree is not on the branch feature/afk-12 (${where}): switch back to feature/afk-12 and bring your commits to it`,
        );
      },
    );

    test("stops the checks at the first failure", async () => {
      const world = setUp({
        commandResults: { "bun lint": [failedCheck("lint error"), PASSED] },
      });

      await world.start();

      expect(world.commands).toEqual([
        "bun install",
        "bun lint",
        "bun lint",
        "bun test",
      ]);
    });

    describe("the budget left for a fix", () => {
      const LINT_FAILS = { "bun lint": [failedCheck("lint error")] };
      // 残りが、直しの下限(1.5 USD)にちょうど足りるだけの費用。
      const JUST_ENOUGH = FIX_LIMITS.minBudgetUsd;

      test("does not start a fix when the budget left is below the minimum", async () => {
        const world = setUp({
          settings: { budgetUsd: 10 },
          outcomes: [completed({ totalCostUsd: 10 - JUST_ENOUGH + 0.1 })],
          commandResults: LINT_FAILS,
        });

        await world.start();

        expect(world.requests).toHaveLength(1);
      });

      test("fails with the kind of the first problem and says why no fix was started", async () => {
        const world = setUp({
          settings: { budgetUsd: 10 },
          outcomes: [completed({ totalCostUsd: 9.4 })],
          commandResults: LINT_FAILS,
        });

        await world.start();

        expect([
          world.latest().failureKind,
          world.latest().failureDetail,
        ]).toEqual([
          "checks_failed",
          "the fix was not started because only $0.60 of the budget was left (it needs at least $1.50)\n\ncheck lint failed:\nlint error",
        ]);
      });

      test("keeps the kind of the first problem when it is not a check", async () => {
        const world = setUp({
          settings: { budgetUsd: 10 },
          outcomes: [completed({ totalCostUsd: 9.4 })],
          commits: [[UNSIGNED_COMMIT]],
        });

        await world.start();

        expect(world.latest().failureKind).toBe("missing_trailer");
      });

      test("counts no fix for the one it did not start", async () => {
        const world = setUp({
          settings: { budgetUsd: 10 },
          outcomes: [completed({ totalCostUsd: 9.4 })],
          commandResults: LINT_FAILS,
        });

        await world.start();

        expect(
          world.updates.flatMap((changes) => changes.fixCount ?? []),
        ).toEqual([]);
      });

      test("writes no fixing phase for the one it did not start", async () => {
        const world = setUp({
          settings: { budgetUsd: 10 },
          outcomes: [completed({ totalCostUsd: 9.4 })],
          commandResults: LINT_FAILS,
        });

        await world.start();

        expect(
          world.updates.flatMap((changes) => changes.phase ?? []),
        ).not.toContain("fixing");
      });

      test("starts a fix when the budget left is exactly the minimum", async () => {
        const world = setUp({
          settings: { budgetUsd: 10 },
          outcomes: [completed({ totalCostUsd: 10 - JUST_ENOUGH })],
          commandResults: { "bun lint": [failedCheck("lint error"), PASSED] },
        });

        await world.start();

        expect(world.latest().fixCount).toBe(1);
      });

      test("keeps the budget_exceeded failure when nothing is left", async () => {
        const world = setUp({
          settings: { budgetUsd: 10 },
          outcomes: [completed({ totalCostUsd: 10 })],
          commandResults: LINT_FAILS,
        });

        await world.start();

        expect(world.latest().failureKind).toBe("budget_exceeded");
      });

      test("keeps the problems in the detail when nothing is left", async () => {
        const world = setUp({
          settings: { budgetUsd: 10 },
          outcomes: [completed({ totalCostUsd: 10 })],
          commandResults: LINT_FAILS,
        });

        await world.start();

        expect(world.latest().failureDetail).toBe(
          "used up the budget of $10\n\ncheck lint failed:\nlint error",
        );
      });

      test("does not record the failed check for a failure of the budget", async () => {
        const world = setUp({
          settings: { budgetUsd: 10 },
          outcomes: [completed({ totalCostUsd: 10 })],
          commandResults: LINT_FAILS,
        });

        await world.start();

        expect(world.latest().failedCheck).toBeNull();
      });

      describe("for the format failure only", () => {
        const FORMAT_ONLY = {
          config: {
            ...CONFIG,
            checks: [
              { name: "format", run: "bun fmt --check", kind: "format" },
              ...CONFIG.checks,
            ],
          } satisfies RepoConfig,
          commandResults: { "bun fmt --check": [failedCheck("not formatted")] },
        } as const;

        test("starts a fix that is not counted when only the reserve is left", async () => {
          const world = setUp({
            ...FORMAT_ONLY,
            settings: { budgetUsd: 10 },
            outcomes: [completed({ totalCostUsd: 9.4 })],
            commandResults: { "bun fmt --check": [failedCheck("x"), PASSED] },
          });

          await world.start();

          expect(world.latest().result).toBe("succeeded");
        });

        test("does not start a fix that is not counted when the reserve is not left", async () => {
          const world = setUp({
            ...FORMAT_ONLY,
            settings: { budgetUsd: 10 },
            outcomes: [completed({ totalCostUsd: 9.6 })],
          });

          await world.start();

          expect(world.latest().failureDetail).toBe(
            "the fix was not started because only $0.40 of the budget was left (it needs at least $0.50)\n\ncheck format failed:\nnot formatted",
          );
        });

        test("asks for the minimum of a counted fix once the free rounds are used", async () => {
          const world = setUp({
            ...FORMAT_ONLY,
            settings: { budgetUsd: 10 },
            // 数えない2回は通る。3回目は数える直しなので、残り1.1 USD では足りない。
            outcomes: [
              completed({ totalCostUsd: 1 }),
              completed({ totalCostUsd: 2 }),
              completed({ totalCostUsd: 8.9 }),
            ],
          });

          await world.start();

          expect([
            world.latest().failureDetail?.split("\n")[0],
            world.requests.length,
          ]).toEqual([
            "the fix was not started because only $1.10 of the budget was left (it needs at least $1.50)",
            3,
          ]);
        });
      });

      test("checks the budget again before each fix", async () => {
        const world = setUp({
          settings: { budgetUsd: 10 },
          outcomes: [
            completed({ totalCostUsd: 1 }),
            completed({ totalCostUsd: 9 }),
          ],
          commandResults: LINT_FAILS,
        });

        await world.start();

        expect([world.latest().fixCount, world.requests.length]).toEqual([
          1, 2,
        ]);
      });
    });

    describe("a format check", () => {
      const FORMAT_CHECK = {
        name: "format",
        run: "bun fmt --check",
        kind: "format",
      } as const;
      const WITH_FORMAT: RepoConfig = {
        ...CONFIG,
        checks: [FORMAT_CHECK, ...CONFIG.checks],
      };
      const formatFailed = failedCheck("not formatted");

      test("keeps running the checks after it fails", async () => {
        const world = setUp({
          config: WITH_FORMAT,
          commandResults: {
            "bun fmt --check": [formatFailed],
            "bun lint": [failedCheck("lint error")],
          },
        });

        await world.start();

        expect(world.commands.slice(0, 3)).toEqual([
          "bun install",
          "bun fmt --check",
          "bun lint",
        ]);
      });

      test("stops the checks at the first failure after it", async () => {
        const world = setUp({
          config: WITH_FORMAT,
          commandResults: {
            "bun fmt --check": [formatFailed],
            "bun lint": [failedCheck("lint error")],
          },
        });

        await world.start();

        expect(world.commands.slice(0, 3).includes("bun test")).toBe(false);
      });

      test("asks for the fix of the format failure together with the next failure", async () => {
        const world = setUp({
          config: WITH_FORMAT,
          commandResults: {
            "bun fmt --check": [formatFailed, PASSED],
            "bun lint": [failedCheck("lint error"), PASSED],
          },
        });

        await world.start();

        expect(world.requests[1]?.prompt).toBe(
          fixPrompt(
            [
              { check: { name: "format", output: "not formatted" } },
              { check: { name: "lint", output: "lint error" } },
            ],
            () => NONCE,
          ),
        );
      });

      test("records the next failure, not the format failure, as the failed check", async () => {
        const world = setUp({
          config: WITH_FORMAT,
          commandResults: {
            "bun fmt --check": [formatFailed, PASSED],
            "bun lint": [failedCheck("lint error"), PASSED],
          },
        });

        await world.start();

        expect(failedCheckWrites(world)).toEqual(["lint", null]);
      });

      test("records the format check when nothing else fails", async () => {
        const world = setUp({
          config: WITH_FORMAT,
          commandResults: { "bun fmt --check": [formatFailed, PASSED] },
        });

        await world.start();

        expect(failedCheckWrites(world)).toEqual(["format", null]);
      });

      test("does not count a fix that is for the format failure only", async () => {
        const world = setUp({
          config: WITH_FORMAT,
          commandResults: { "bun fmt --check": [formatFailed, PASSED] },
        });

        await world.start();

        expect(world.latest()).toMatchObject({
          fixCount: 0,
          result: "succeeded",
        });
      });

      test("enters the fixing phase for a fix that is not counted", async () => {
        const world = setUp({
          config: WITH_FORMAT,
          commandResults: { "bun fmt --check": [formatFailed, PASSED] },
        });

        await world.start();

        expect(world.updates.flatMap((changes) => changes.phase ?? [])).toEqual(
          [
            "preparing",
            "implementing",
            "verifying",
            "fixing",
            "verifying",
            "publishing",
          ],
        );
      });

      test("counts a fix for the format failure and another failure", async () => {
        const world = setUp({
          config: WITH_FORMAT,
          commandResults: {
            "bun fmt --check": [formatFailed, PASSED],
            "bun lint": [failedCheck("lint error"), PASSED],
          },
        });

        await world.start();

        expect(world.latest().fixCount).toBe(1);
      });

      test("counts a fix for the format failure and another kind of problem", async () => {
        const world = setUp({
          config: WITH_FORMAT,
          clean: [false, true],
          commandResults: { "bun fmt --check": [formatFailed, PASSED] },
        });

        await world.start();

        expect(world.latest().fixCount).toBe(1);
      });

      test("stops counting for free after the bound, and fails when the limit is used up", async () => {
        const world = setUp({
          config: WITH_FORMAT,
          commandResults: { "bun fmt --check": [formatFailed] },
        });

        await world.start();

        expect([
          world.latest().failureKind,
          world.latest().fixCount,
          world.requests.length,
        ]).toEqual([
          "checks_failed",
          MAX_FIXES,
          1 + FIX_LIMITS.formatRounds + MAX_FIXES,
        ]);
      });

      test("still gives a resumed run at the fix limit a fix for the format failure only", async () => {
        const world = setUp({
          run: { ...RESUMED, phase: "fixing", fixCount: MAX_FIXES },
          config: WITH_FORMAT,
          commandResults: { "bun fmt --check": [formatFailed, PASSED] },
        });

        await world.start();

        expect(world.latest().result).toBe("succeeded");
      });

      test("fails with the detail of the format failure when it keeps failing", async () => {
        const world = setUp({
          config: WITH_FORMAT,
          commandResults: { "bun fmt --check": [formatFailed] },
        });

        await world.start();

        expect(world.latest().failureDetail).toBe(
          "check format failed:\nnot formatted",
        );
      });
    });

    test("resumes the same session with the tail of the failing output", async () => {
      const output = `HEAD${"x".repeat(5000)}TAIL`;
      const world = setUp({
        commandResults: { "bun lint": [failedCheck(output)] },
      });

      await world.start();

      expect(world.requests[1]).toMatchObject({
        resumeSessionId: "session-1",
        jsonSchema: null,
        prompt: fixPrompt(
          [{ check: { name: "lint", output: outputTail(output) } }],
          () => NONCE,
        ),
      });
    });
  });

  describe("the phase of each launch", () => {
    test("records implementing for the work", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[0]?.launchLabel).toBe("implementing");
    });

    test("records fixing for the fix after a failed check", async () => {
      const world = setUp({
        commandResults: { "bun lint": [failedCheck("boom")] },
      });

      await world.start();

      expect(world.requests[1]?.launchLabel).toBe("fixing");
    });

    test("records publishing for the pull request text", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests.at(-1)?.launchLabel).toBe("publishing");
    });
  });

  describe("the model and the effort of each launch", () => {
    const CHOSEN = {
      agentModel: "opus",
      agentEffort: "high",
      planModel: "haiku",
      reviewModel: "haiku",
      textModel: "sonnet",
    } as const;
    // 検証が1回だけ落ちて、直しの後に通る。
    const FIXING = { "bun lint": [failedCheck("boom"), PASSED] };

    test("switches the model only for the pull request text in an implementation: the work, the fix, the pull request text", async () => {
      const world = setUp({ commandResults: FIXING, settings: CHOSEN });

      await world.start();

      expect(
        world.requests.map((request) => [request.model, request.effort]),
      ).toEqual([
        ["opus", "high"],
        ["opus", "high"],
        ["sonnet", "high"],
      ]);
    });

    test("names no model and no effort in any launch when none is chosen", async () => {
      const world = setUp({ commandResults: FIXING });

      await world.start();

      expect(
        world.requests.map((request) => [request.model, request.effort]),
      ).toEqual([
        [null, null],
        [null, null],
        [null, null],
      ]);
    });

    test("keeps the settings of the start for the later launches of the run", async () => {
      const settings: { agentModel: FactorySettings["agentModel"] } = {
        agentModel: "opus",
      };
      // 最初の起動の終わりで、設定を変える。実行が写した設定は、変わらない。
      const first = completed();
      Object.defineProperty(first, "sessionId", {
        get: () => {
          settings.agentModel = "haiku";
          return "session-1";
        },
      });
      const world = setUp({
        commandResults: FIXING,
        settings,
        outcomes: [first],
      });

      await world.start();

      expect(world.requests.map((request) => request.model)).toEqual([
        "opus",
        "opus",
        "opus",
      ]);
    });

    test("takes the model from the settings at the resume of a paused run", async () => {
      const world = setUp({
        run: RESUMED,
        settings: { agentModel: "haiku" },
      });

      await world.start();

      expect(world.requests.map((request) => request.model)).toEqual([
        "haiku",
        "haiku",
      ]);
    });

    // 限界(docs/factory/agent.md の「起動のモデルと effort」)。選んだ後に空へ戻した実行を再開すると、渡すものがなくなる。
    // 続けた起動は、前の起動のモデルのままで動く。ここでは、渡さないことだけを固定する。
    test("names no model at the resume when the base was cleared while the run was paused", async () => {
      const world = setUp({ run: RESUMED, settings: { agentModel: null } });

      await world.start();

      expect(
        world.requests.map((request) => [request.model, request.effort]),
      ).toEqual([
        [null, null],
        [null, null],
      ]);
    });
  });

  describe("session", () => {
    test("keeps the session on disk so that the next step can resume it", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[0]?.persistSession).toBe(true);
    });

    test("writes the session id when the agent reports it", async () => {
      const world = setUp();

      await world.start();

      expect(world.updates).toContainEqual({ sessionId: "session-1" });
    });

    test("writes the session id before the agent finishes", async () => {
      const world = setUp();

      await world.start();

      const written = world.updates.map((changes) => Object.keys(changes));
      expect(
        written.findIndex((keys) => keys.includes("sessionId")),
      ).toBeLessThan(written.findIndex((keys) => keys.includes("costUsd")));
    });

    test("keeps the session id of a run the agent stopped after init", async () => {
      const world = setUp({
        outcomes: [
          {
            kind: "error",
            sessionId: "session-9",
            totalCostUsd: null,
            detail: "crashed",
            durationMs: 10,
            rateLimit: null,
          },
        ],
      });

      await world.start();

      expect(world.latest().sessionId).toBe("session-9");
    });

    test("keeps the session id of a run whose extensions differed", async () => {
      const world = setUp({
        outcomes: [
          {
            kind: "extension_mismatch",
            sessionId: "session-9",
            mismatches: ["unexpected tool: Bash"],
            durationMs: 10,
          },
        ],
      });

      await world.start();

      expect(world.latest().sessionId).toBe("session-9");
    });

    test("writes no session id for a run that stopped before init", async () => {
      const world = setUp({ outcomes: [stopped("timed_out")] });

      await world.start();

      expect(world.latest().sessionId).toBeUndefined();
    });
  });

  describe("limits", () => {
    test("passes the budget left after the cost so far", async () => {
      const world = setUp({
        settings: { budgetUsd: 10 },
        outcomes: [completed({ totalCostUsd: 4 })],
      });

      await world.start();

      expect(world.requests.map((request) => request.budgetUsd)).toEqual([
        10, 6,
      ]);
    });

    test("passes the budget of the product of the item instead of the factory one", async () => {
      const world = setUp({
        settings: { budgetUsd: 10 },
        productLimits: { timeLimitMinutes: null, budgetUsd: 4 },
        outcomes: [completed({ totalCostUsd: 1 })],
      });

      await world.start();

      expect(world.requests.map((request) => request.budgetUsd)).toEqual([
        4, 3,
      ]);
    });

    test("fails with time_exceeded at the time limit of the product of the item", async () => {
      const world = setUp({
        settings: { timeLimitMinutes: 60 },
        productLimits: { timeLimitMinutes: 30, budgetUsd: null },
        outcomes: [completed({ durationMs: 30 * 60_000 })],
      });

      await world.start();

      expect([world.latest().failureKind, world.requests.length]).toEqual([
        "time_exceeded",
        1,
      ]);
    });

    test("counts the factory limits when the product of the item is deleted", async () => {
      const world = setUp({
        settings: { budgetUsd: 10 },
        productLimits: { timeLimitMinutes: null, budgetUsd: 4 },
        productDeleted: true,
        outcomes: [completed({ totalCostUsd: 1 })],
      });

      await world.start();

      expect(world.requests.map((request) => request.budgetUsd)).toEqual([
        10, 9,
      ]);
    });

    test("counts the factory limits when the product follows them", async () => {
      const world = setUp({
        settings: { budgetUsd: 10, timeLimitMinutes: 60 },
        productLimits: { timeLimitMinutes: null, budgetUsd: null },
        outcomes: [completed({ totalCostUsd: 4, durationMs: 20 * 60_000 })],
      });

      await world.start();

      expect(
        world.requests.map((request) => [request.budgetUsd, request.timeoutMs]),
      ).toEqual([
        [10, 60 * 60_000],
        [6, 40 * 60_000],
      ]);
    });

    test("passes the time left after the active time so far", async () => {
      const world = setUp({
        settings: { timeLimitMinutes: 60 },
        outcomes: [completed({ durationMs: 20 * 60_000 })],
      });

      await world.start();

      expect(world.requests.map((request) => request.timeoutMs)).toEqual([
        60 * 60_000,
        40 * 60_000,
      ]);
    });

    test("adds up the active time and keeps the latest total cost", async () => {
      const world = setUp({
        outcomes: [
          completed({ totalCostUsd: 1, durationMs: 1000 }),
          completed({ totalCostUsd: 3, durationMs: 2000 }),
        ],
      });

      await world.start();

      expect(world.latest()).toMatchObject({ costUsd: 3, activeMs: 3000 });
    });

    test("keeps the cost so far when the agent reports none", async () => {
      const world = setUp({
        outcomes: [
          completed({ totalCostUsd: 2 }),
          {
            kind: "error",
            sessionId: "session-1",
            totalCostUsd: null,
            detail: "crashed",
            durationMs: 10,
            rateLimit: null,
          },
        ],
      });

      await world.start();

      expect(world.latest().costUsd).toBe(2);
    });

    test.each<[string, Options, FailureKind]>([
      [
        "budget",
        {
          settings: { budgetUsd: 10 },
          outcomes: [completed({ totalCostUsd: 10 })],
          // 検証が通らないと、直しの起動が、残りのない金額を読んで止まる。通ったときの PR の文は、代わりの文で書く。
          commandResults: { "bun lint": [failedCheck("lint error")] },
        },
        "budget_exceeded",
      ],
      [
        "time",
        {
          settings: { timeLimitMinutes: 60 },
          outcomes: [completed({ durationMs: 60 * 60_000 })],
        },
        "time_exceeded",
      ],
    ])(
      "fails without starting the agent when nothing is left (%s)",
      async (_case, options, failureKind) => {
        const world = setUp(options);

        await world.start();

        expect([world.latest().failureKind, world.requests.length]).toEqual([
          failureKind,
          1,
        ]);
      },
    );

    test("adds the time of the commands to the active time", async () => {
      const world = setUp({
        commandMs: 1000,
        outcomes: [completed({ durationMs: 60_000 })],
      });

      await world.start();

      expect(world.latest().activeMs).toBe(3 * 1000 + 2 * 60_000);
    });

    test("gives each command only the time left", async () => {
      const world = setUp({
        settings: { timeLimitMinutes: 60 },
        commandMs: 1000,
        outcomes: [completed({ durationMs: 20 * 60_000 })],
      });

      await world.start();

      expect(world.commandTimeouts).toEqual([
        60 * 60_000,
        40 * 60_000 - 1000,
        40 * 60_000 - 2000,
      ]);
    });

    test("fails with time_exceeded when a command uses up the time", async () => {
      const world = setUp({
        settings: { timeLimitMinutes: 60 },
        commandMs: 60 * 60_000,
      });

      await world.start();

      expect([world.latest().failureKind, world.requests.length]).toEqual([
        "time_exceeded",
        0,
      ]);
    });

    test.each<[string, AgentOutcome]>([
      ["completed", completed({ rateLimit: RATE_LIMIT })],
      ["usage limited", stopped("usage_limited", RATE_LIMIT)],
    ])(
      "records the rate limit the agent reported (%s)",
      async (_case, outcome) => {
        const world = setUp({ outcomes: [outcome, completed()] });

        await world.start();

        expect(world.rateLimits).toEqual([RATE_LIMIT]);
      },
    );
  });

  describe("leak scan", () => {
    const FOUND: LeakScanResult<CommitLeakFinding> = {
      kind: "found",
      findings: [
        {
          kind: "file",
          rule: "github-pat",
          file: "a.txt",
          line: 1,
          commit: SIGNED_COMMIT.sha,
          fingerprint: "e".repeat(64),
        },
      ],
    };
    const SCAN_FAILED: LeakScanResult<CommitLeakFinding> = {
      kind: "failed",
      detail: "betterleaks exited with code 1",
    };

    test("scans from the start commit to the verified commit", async () => {
      const world = setUp();

      await world.start();

      expect(
        world.leakScans.map(({ fullName, from, to }) => [fullName, from, to]),
      ).toEqual([["acme/blog", SHA, SIGNED_COMMIT.sha]]);
    });

    test("fails with leak_found and the findings", async () => {
      const world = setUp({ leakScan: FOUND });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
      ]).toEqual(["leak_found", leakFoundDetail(FOUND.findings, 7)]);
    });

    test("does not push when leaks are found", async () => {
      const world = setUp({ leakScan: FOUND });

      await world.start();

      expect(world.pushes).toEqual([]);
    });

    test("does not create a pull request when leaks are found", async () => {
      const world = setUp({ leakScan: FOUND });

      await world.start();

      expect(world.created).toEqual([]);
    });

    test("does not ask for the pull request text when leaks are found", async () => {
      const world = setUp({ leakScan: FOUND });

      await world.start();

      expect(
        world.requests.some((request) => request.denyToolCalls === true),
      ).toBe(false);
    });

    test("fails with leak_scan_failed and the detail when the scan fails", async () => {
      const world = setUp({ leakScan: SCAN_FAILED });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
      ]).toEqual(["leak_scan_failed", "betterleaks exited with code 1"]);
    });

    test.each<[string, LeakScanResult<CommitLeakFinding>]>([
      ["found", FOUND],
      ["failed", SCAN_FAILED],
    ])("checks no push target when the scan %s", async (_case, leakScan) => {
      const world = setUp({ leakScan });

      await world.start();

      expect(world.gateTargets).toEqual([]);
    });

    test("scans before pushing to a pull request found open on resume", async () => {
      const world = setUp({
        run: PUBLISHING,
        openPullRequest: OPEN_PR,
        leakScan: FOUND,
      });

      await world.start();

      expect(world.pushes).toEqual([]);
    });

    test("does not rewrite the pull request found open on resume when leaks are found", async () => {
      const world = setUp({
        run: PUBLISHING,
        openPullRequest: OPEN_PR,
        leakScan: FOUND,
      });

      await world.start();

      expect(world.rewritten).toEqual([]);
    });

    test("writes no failure when stopped during the scan", async () => {
      const world = setUp({ stopDuring: "leakScan", leakScan: SCAN_FAILED });

      await world.start();

      expect(world.latest().result).toBeUndefined();
    });
  });

  describe("references to the images of the item", () => {
    const ADDRESS =
      "https://private-user-images.githubusercontent.com/1/2-01234567-89ab-4cde-8f01-23456789abcd.png?jwt=secret";
    const FILE =
      "/data/runs/01a2afe9-8f04-760a-bf67-019af4430f31/images/image-1.png";

    test("are removed from the title and the body on GitHub", async () => {
      const world = setUp({
        prText: {
          title: `feat: add search ${ADDRESS}`,
          body: `Before\n\n![the bug](${ADDRESS})\n\nAfter ${FILE}`,
        },
      });

      await world.start();

      expect(world.created[0]?.title).toBe("feat: add search");
      expect(world.created[0]?.body).toStartWith("Before\n\n");
      expect(world.created[0]?.body).not.toMatch(
        /private-user-images|the bug|image-1/,
      );
    });

    test("are removed from the copy of the body and from the claims to check", async () => {
      const world = setUp({
        prText: { title: "feat: add search", body: `Text ${ADDRESS}` },
      });

      await world.start();

      expect(world.latest().prBody).toBe(`Text\n\n${NO_OMISSIONS}`);
      expect(world.claimRequests).toHaveLength(1);
      expect(world.claimRequests[0]?.prompt).not.toContain(
        "private-user-images",
      );
    });

    test.each([
      [
        "a body that its removal joined together",
        { prText: { title: "feat: a", body: `Token gh<${ADDRESS}>p_1` } },
        /ghp_1/,
      ],
      [
        "a title that took the place of a reference",
        {
          itemTitle: "Use ghp_1",
          prText: { title: ADDRESS, body: "Text" },
        },
        /ghp_1/,
      ],
    ])("are not a way around the scan of %s", async (_case, options, leak) => {
      const world = setUp({
        ...options,
        textScan: ({ title, body }) =>
          leak.test(`${title}\n${body}`)
            ? {
                kind: "found",
                findings: [
                  { kind: "pr_text", rule: "x", field: "body", line: 1 },
                ],
              }
            : { kind: "clean" },
      });

      await world.start();

      expect([world.latest().failureKind, world.pushes, world.created]).toEqual(
        ["leak_found", [], []],
      );
    });

    test("do not join a closing word and a reference when they are removed", async () => {
      const world = setUp({
        prText: { title: "feat: a", body: `Fixes ${ADDRESS} #12` },
      });

      await world.start();

      expect(world.created[0]?.body).toStartWith("`Fixes`");
    });

    test.each([
      ["the title of the item", "Add search", "Add search"],
      [
        "a fixed title when the title of the item is also only a reference",
        ADDRESS,
        "chore: update the repository",
      ],
    ])(
      "leave %s when the title was only a reference",
      async (_case, itemTitle, title) => {
        const world = setUp({
          itemTitle,
          prText: { title: `![shot](${ADDRESS})`, body: "Text" },
        });

        await world.start();

        expect(world.created[0]?.title).toBe(title);
      },
    );

    test.each([
      ["a type", "docs: "],
      ["a type and a scope", "fix(ui): "],
      ["a breaking type", "feat!: "],
    ])(
      "leave the title of the item when the title was only %s and a reference",
      async (_case, type) => {
        const world = setUp({
          itemTitle: "Add search",
          prText: { title: `${type}${ADDRESS}`, body: "Text" },
        });

        await world.start();

        expect(world.created[0]?.title).toBe("Add search");
      },
    );
  });

  describe("pull request text scan", () => {
    const TEXT_FOUND: LeakScanResult<PrTextLeakFinding> = {
      kind: "found",
      findings: [
        { kind: "pr_text", rule: "github-pat", field: "body", line: 3 },
      ],
    };
    const TEXT_SCAN_FAILED: LeakScanResult<PrTextLeakFinding> = {
      kind: "failed",
      detail: "betterleaks exited with code 1",
    };

    test("scans the title and body the agent wrote", async () => {
      const world = setUp();

      await world.start();

      expect(world.textScans.map(({ title, body }) => [title, body])).toEqual([
        [PR_OUTPUT.title, `${PR_OUTPUT.body}\n\n${NO_OMISSIONS}`],
      ]);
    });

    test("scans the left out parts before the marks are arranged, after the body", async () => {
      const world = setUp({
        prText: {
          ...PR_OUTPUT,
          omitted: [
            { part: "the key", reason: 'key="a b"', decidedBy: "agent" },
          ],
        },
      });

      await world.start();

      expect(world.textScans.at(-1)).toMatchObject({
        title: "",
        body: 'the key\n\nkey="a b"',
      });
    });

    test("does not push when only the left out parts before the marks are arranged have secrets", async () => {
      const world = setUp({
        prText: {
          ...PR_OUTPUT,
          omitted: [
            { part: "the key", reason: 'key="a b"', decidedBy: "agent" },
          ],
        },
        textScan: ({ body }) =>
          body.includes('key="a b"') ? TEXT_FOUND : { kind: "clean" },
      });

      await world.start();

      expect([world.latest().failureKind, world.pushes]).toEqual([
        "leak_found",
        [],
      ]);
    });

    test("scans the fallback text when the agent gives no structured output", async () => {
      const world = setUp({
        outcomes: [completed(), completed({ structuredOutput: undefined })],
      });

      await world.start();

      expect(world.textScans.map(({ title, body }) => [title, body])).toEqual([
        ["Add search", `Implemented the search.\n\n${UNREAD_OMISSIONS}`],
      ]);
    });

    test("puts the last message of the work, not the unread answer, in the body", async () => {
      const world = setUp({
        outcomes: [
          completed({ resultText: "Work summary." }),
          completed({
            structuredOutput: undefined,
            resultText: "===TITLE===\n===BODY===\nraw answer",
          }),
        ],
      });

      await world.start();

      expect(world.textScans.map(({ title, body }) => [title, body])).toEqual([
        ["Add search", `Work summary.\n\n${UNREAD_OMISSIONS}`],
      ]);
    });

    test("puts the unread answer without the marker lines in the body when no last message is left", async () => {
      const world = setUp({
        run: { ...RESUMED, phase: "verifying" },
        outcomes: [
          completed({
            structuredOutput: undefined,
            resultText: "Sure.\n===TITLE===\n===BODY===\nraw answer",
          }),
        ],
      });

      await world.start();

      expect(world.textScans.map(({ body }) => body)).toEqual([
        `Sure.\nraw answer\n\n${UNREAD_OMISSIONS}`,
      ]);
    });

    test("puts the last sentence of the agent in the body when the structured answer is not readable", async () => {
      const world = setUp({
        settings: { agentModel: "opus", textModel: "sonnet" },
        outcomes: [
          completed({ resultText: "Work summary." }),
          completed({ structuredOutput: undefined, resultText: "The text." }),
        ],
      });

      await world.start();

      expect(world.textScans.map(({ body }) => body)).toEqual([
        `The text.\n\n${UNREAD_OMISSIONS}`,
      ]);
    });

    test("fails with leak_found and the findings", async () => {
      const world = setUp({ textScan: TEXT_FOUND });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
      ]).toEqual(["leak_found", prTextLeakDetail(TEXT_FOUND.findings)]);
    });

    test("does not push when the text has secrets", async () => {
      const world = setUp({ textScan: TEXT_FOUND });

      await world.start();

      expect(world.pushes).toEqual([]);
    });

    test("does not create a pull request when the text has secrets", async () => {
      const world = setUp({ textScan: TEXT_FOUND });

      await world.start();

      expect(world.created).toEqual([]);
    });

    test("fails with leak_scan_failed and the detail when the scan fails", async () => {
      const world = setUp({ textScan: TEXT_SCAN_FAILED });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
      ]).toEqual(["leak_scan_failed", "betterleaks exited with code 1"]);
    });

    test("does not scan when it reuses the pull request found open on resume", async () => {
      const world = setUp({ run: PUBLISHING, openPullRequest: OPEN_PR });

      await world.start();

      expect(world.textScans).toEqual([]);
    });

    test("writes no failure when stopped during the scan", async () => {
      const world = setUp({
        stopDuring: "textScan",
        textScan: TEXT_SCAN_FAILED,
      });

      await world.start();

      expect(world.latest().result).toBeUndefined();
    });
  });

  describe("pull request text", () => {
    test("resumes the session without a JSON schema", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[1]).toMatchObject({
        resumeSessionId: "session-1",
        jsonSchema: null,
      });
    });

    test("denies the tool calls of the launch", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[1]?.denyToolCalls).toBe(true);
    });

    test("asks for the title and the body in the marked lines", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[1]?.prompt).toContain(
        `- 答えは、次の形の文字列だけにしてください。`,
      );
    });

    test("shows the subjects of the verified commits as the model of the title", async () => {
      const newest = {
        sha: "e".repeat(40),
        message: `fix: keep the order\n\nThe body.\n\n${TRAILER}`,
      };
      const world = setUp({ commits: [[SIGNED_COMMIT, newest]] });

      await world.start();

      expect(world.requests[1]?.prompt).toContain(
        `<commit-subjects-${NONCE}>\nfeat: add search\nfix: keep the order\n</commit-subjects-${NONCE}>`,
      );
    });

    test("reads the title and the body from the last sentence of the agent", async () => {
      const world = setUp();

      await world.start();

      expect(world.created.map(({ title }) => title)).toEqual([
        PR_OUTPUT.title,
      ]);
    });

    describe("when the text model differs from the base model", () => {
      const DIFFERENT = { agentModel: "opus", textModel: "sonnet" } as const;

      test("resumes the session with the JSON schema", async () => {
        const world = setUp({ settings: DIFFERENT });

        await world.start();

        expect(world.requests[1]).toMatchObject({
          resumeSessionId: "session-1",
          jsonSchema: SCHEMA,
        });
      });

      test("does not deny the tool calls", async () => {
        const world = setUp({ settings: DIFFERENT });

        await world.start();

        expect(world.requests[1]?.denyToolCalls).toBeUndefined();
      });

      test("does not ask for the marked lines", async () => {
        const world = setUp({ settings: DIFFERENT });

        await world.start();

        expect(world.requests[1]?.prompt).not.toContain("===TITLE===");
      });

      test("writes the text without any tools", async () => {
        const world = setUp({ settings: DIFFERENT });

        await world.start();

        expect(world.requests.map((request) => request.expected.tools)).toEqual(
          [["Bash", "Edit"], []],
        );
      });

      test("writes the text without any MCP servers", async () => {
        const world = setUp({ settings: DIFFERENT });

        await world.start();

        expect(
          world.requests.map((request) => request.expected.mcpServers),
        ).toEqual([["docs"], []]);
      });

      test("reads the title from the structured output", async () => {
        const world = setUp({ settings: DIFFERENT });

        await world.start();

        expect(world.created.map(({ title }) => title)).toEqual([
          PR_OUTPUT.title,
        ]);
      });
    });

    describe("when the text model is the same as the base model", () => {
      test("keeps the JSON schema out of the launch", async () => {
        const world = setUp({
          settings: { agentModel: "opus", textModel: "opus" },
        });

        await world.start();

        expect(world.requests[1]?.jsonSchema).toBeNull();
      });
    });

    const CONFIGURED: RepoConfig = { ...CONFIG, prTemplate: "docs/pr.md" };
    const BASE_FENCE = `<pr-template-${NONCE}>\nfactory template\n</pr-template-${NONCE}>`;

    test("adds the sections of the template named in the config after the factory template", async () => {
      const world = setUp({
        config: CONFIGURED,
        files: {
          ".afktory/config.json": "config",
          "docs/pr.md": "config template",
        },
      });

      await world.start();

      expect(world.requests[1]?.prompt).toEndWith(
        `${BASE_FENCE}\n\n<additional-sections-${NONCE}>\nconfig template\n</additional-sections-${NONCE}>`,
      );
    });

    test.each([
      ".github/pull_request_template.md",
      "pull_request_template.md",
      "docs/pull_request_template.md",
    ])(
      "uses only the factory template when the repository has %s",
      async (path) => {
        const world = setUp({
          files: {
            ".afktory/config.json": "config",
            [path]: "repository template",
          },
        });

        await world.start();

        expect(world.requests[1]?.prompt).toEndWith(BASE_FENCE);
      },
    );

    test("uses only the factory template when the template named in the config is missing", async () => {
      const world = setUp({ config: CONFIGURED });

      await world.start();

      expect(world.requests[1]?.prompt).toEndWith(BASE_FENCE);
    });

    test("writes in the record that the template named in the config is missing", async () => {
      const world = setUp({ config: CONFIGURED });

      await world.start();

      expect(world.created[0]?.body).toContain(
        "設定の `prTemplate` のファイルが見つからないので、その欄を本文に追加できません: `docs/pr.md`",
      );
    });

    test("treats a template in another letter case as missing", async () => {
      const world = setUp({
        config: CONFIGURED,
        files: {
          ".afktory/config.json": "config",
          "docs/PR.md": "config template",
        },
      });

      await world.start();

      expect(world.requests[1]?.prompt).toEndWith(BASE_FENCE);
    });

    test("adds no sections when the template named in the config is blank", async () => {
      const world = setUp({
        config: CONFIGURED,
        files: { ".afktory/config.json": "config", "docs/pr.md": " \n" },
      });

      await world.start();

      expect(world.requests[1]?.prompt).toEndWith(BASE_FENCE);
    });

    test("writes the missing template in the record of a pull request found open on resume", async () => {
      const world = setUp({
        run: PUBLISHING,
        openPullRequest: OPEN_PR,
        config: CONFIGURED,
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        "設定の `prTemplate` のファイルが見つからないので、その欄を本文に追加できません: `docs/pr.md`",
      );
    });

    test("does not push after a stop while looking for the template named in the config", async () => {
      const world = setUp({
        run: PUBLISHING,
        openPullRequest: OPEN_PR,
        config: CONFIGURED,
        stopDuring: "readTemplate",
      });

      await world.start();

      expect(world.pushes).toEqual([]);
    });

    test("does not write it in the record when the template is there", async () => {
      const world = setUp({
        config: CONFIGURED,
        files: {
          ".afktory/config.json": "config",
          "docs/pr.md": "config template",
        },
      });

      await world.start();

      expect(world.created[0]?.body).not.toContain("prTemplate");
    });

    test("tells the agent not to write a number after a hash", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[1]?.prompt).toContain(
        "- `#` に続けて数字を書かないでください。",
      );
    });

    test("writes the text with the tools of the work launch", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests.map((request) => request.expected.tools)).toEqual([
        ["Bash", "Edit"],
        ["Bash", "Edit"],
      ]);
    });

    test("writes the text with the MCP servers of the work launch", async () => {
      const world = setUp();

      await world.start();

      expect(
        world.requests.map((request) => request.expected.mcpServers),
      ).toEqual([["docs"], ["docs"]]);
    });

    test("tells the agent not to edit files or commit", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[1]?.prompt).toContain(
        "ファイルの編集も、コミットもしないでください。",
      );
    });

    test.each<[string, Options]>([
      [
        "new commit",
        {
          commits: [
            [SIGNED_COMMIT],
            [SIGNED_COMMIT, { ...SIGNED_COMMIT, sha: "d".repeat(40) }],
          ],
        },
      ],
      ["uncommitted changes", { clean: [true, false] }],
    ])(
      "fails without pushing when the branch changed after verification (%s)",
      async (_case, options) => {
        const world = setUp(options);

        await world.start();

        expect([
          world.latest().failureKind,
          world.latest().failureDetail,
          world.pushes,
        ]).toEqual([
          "checks_failed",
          "the branch changed after verification",
          [],
        ]);
      },
    );

    test.each<[string, string | null, string]>([
      ["detached", null, "HEAD is detached"],
      ["other branch", "main", "HEAD is on main"],
    ])(
      "fails with publish_failed without pushing when HEAD left the branch after verification (%s)",
      async (_case, branch, where) => {
        const world = setUp({
          heads: [{ branch: RUN.branch }, { branch }],
        });

        await world.start();

        expect([
          world.latest().failureKind,
          world.latest().failureDetail,
          world.pushes,
        ]).toEqual([
          "publish_failed",
          `the worktree is not on the branch feature/afk-12 (${where})`,
          [],
        ]);
      },
    );

    test.each<[string, string | undefined, string]>([
      ["moved", "f".repeat(40), "now at fffffff"],
      ["deleted", undefined, "now deleted"],
    ])(
      "fails with publish_failed without pushing when the branch moved right before the push (%s)",
      async (_case, sha, now) => {
        const world = setUp({
          branchHeads: [SIGNED_COMMIT.sha, SIGNED_COMMIT.sha, sha],
        });

        await world.start();

        expect([
          world.latest().failureKind,
          world.latest().failureDetail,
          world.pushes,
        ]).toEqual([
          "publish_failed",
          `the branch feature/afk-12 is not at the verified commit bbbbbbb (${now})`,
          [],
        ]);
      },
    );

    test("keeps the run succeeded when the work item moved before review", async () => {
      const world = setUp({ movedBefore: "in_review" });

      await world.start();

      expect(world.latest()).toMatchObject({
        result: "succeeded",
        prNumber: 7,
        failureDetail: "work item moved before review",
      });
    });

    test("falls back to the work item title and the agent text", async () => {
      const world = setUp({
        outcomes: [completed(), completed({ structuredOutput: undefined })],
      });

      await world.start();

      expect([
        world.created[0]?.title,
        world.created[0]?.body.split("\n\n")[0],
      ]).toEqual(["Add search", "Implemented the search."]);
    });

    describe("when the run reaches a limit while the pull request text is written", () => {
      const BUDGET_STOP: Options = {
        outcomes: [completed(), stopped("budget_exceeded")],
      };
      const TIME_STOP: Options = {
        outcomes: [completed(), stopped("timed_out")],
      };

      test("opens the pull request with the title of the work item", async () => {
        const world = setUp(BUDGET_STOP);

        await world.start();

        expect(world.created[0]?.title).toBe("Add search");
      });

      test("puts the last message of the work in the body", async () => {
        const world = setUp(BUDGET_STOP);

        await world.start();

        expect(world.created[0]?.body).toContain("\n\nImplemented the search.");
      });

      test("says in the body that the budget was used up", async () => {
        const world = setUp(BUDGET_STOP);

        await world.start();

        expect(world.created[0]?.body).toStartWith(
          "> この題と本文は、PR の文を書く段が金額の上限に達したため、ファクトリーが代わりに置いた文です。\n> 題はタスクの題で、本文は作業の最後の文です。\n\n",
        );
      });

      test("says in the body that the time limit was used up", async () => {
        const world = setUp(TIME_STOP);

        await world.start();

        expect(world.created[0]?.body).toContain("時間の上限に達したため");
      });

      test("still puts the record of the factory after the text", async () => {
        const world = setUp(BUDGET_STOP);

        await world.start();

        expect(world.created[0]?.body).toContain(
          `Implemented the search.\n\n${UNREAD_OMISSIONS}\n\n<details>\n\n<summary>ファクトリーの記録`,
        );
      });

      test("keeps the run succeeded with the pull request", async () => {
        const world = setUp(BUDGET_STOP);

        await world.start();

        expect(world.latest()).toMatchObject({
          result: "succeeded",
          prNumber: 7,
        });
      });

      test("moves the work item to review instead of waiting for input", async () => {
        const world = setUp(BUDGET_STOP);

        await world.start();

        expect([world.parks.length, world.statuses]).toEqual([
          0,
          [["running", "in_review"]],
        ]);
      });

      test("keeps the budget that the run used up in the failure detail", async () => {
        const world = setUp(BUDGET_STOP);

        await world.start();

        expect(world.latest().failureDetail).toBe(
          "the pull request text was not written because the run used up the budget",
        );
      });

      test("keeps the time limit that the run used up in the failure detail", async () => {
        const world = setUp(TIME_STOP);

        await world.start();

        expect(world.latest().failureDetail).toBe(
          "the pull request text was not written because the run used up the time limit",
        );
      });

      test("does not launch the agent when the budget is already used up", async () => {
        const world = setUp({ settings: { budgetUsd: 1 } });

        await world.start();

        expect(world.requests.length).toBe(1);
      });

      test("opens the pull request when the budget is already used up", async () => {
        const world = setUp({ settings: { budgetUsd: 1 } });

        await world.start();

        expect(world.created[0]?.title).toBe("Add search");
      });

      test("scans the text that stands in", async () => {
        const world = setUp(BUDGET_STOP);

        await world.start();

        expect(world.textScans.map(({ title }) => title)).toEqual([
          "Add search",
        ]);
      });

      // 代わりの本文に入れた、エージェントの最後の文だけを、走査が見つけたことにする。
      const FLAGS_THE_MESSAGE = (input: LeakTextInput) =>
        input.body.includes("Implemented the search.")
          ? ({
              kind: "found",
              findings: [
                { kind: "pr_text", rule: "github-pat", field: "body", line: 5 },
              ],
            } as const)
          : ({ kind: "clean" } as const);

      test("opens the pull request without the message when the scan flags the message", async () => {
        const world = setUp({ ...BUDGET_STOP, textScan: FLAGS_THE_MESSAGE });

        await world.start();

        expect(world.created[0]?.body).not.toContain("Implemented the search.");
      });

      test("says that the message was left out because of the scan, and quotes nothing", async () => {
        const world = setUp({ ...BUDGET_STOP, textScan: FLAGS_THE_MESSAGE });

        await world.start();

        expect(world.created[0]?.body).toContain(
          "> 題はタスクの題です。作業の最後の文は、秘密の値の走査に引っかかったため、省きました。",
        );
      });

      test("scans the text again after it leaves the message out", async () => {
        const world = setUp({ ...BUDGET_STOP, textScan: FLAGS_THE_MESSAGE });

        await world.start();

        expect(world.textScans.length).toBe(2);
      });

      test("pushes when the text without the message is clean", async () => {
        const world = setUp({ ...BUDGET_STOP, textScan: FLAGS_THE_MESSAGE });

        await world.start();

        expect(world.pushes.length).toBe(1);
      });

      test("keeps the run succeeded when it leaves the message out", async () => {
        const world = setUp({ ...BUDGET_STOP, textScan: FLAGS_THE_MESSAGE });

        await world.start();

        expect(world.latest().result).toBe("succeeded");
      });

      test("fails with leak_found when the text is flagged even without the message", async () => {
        const world = setUp({
          ...BUDGET_STOP,
          textScan: {
            kind: "found",
            findings: [
              { kind: "pr_text", rule: "github-pat", field: "title", line: 1 },
            ],
          },
        });

        await world.start();

        expect(world.latest().failureKind).toBe("leak_found");
      });

      test("does not push when the text is flagged even without the message", async () => {
        const world = setUp({
          ...BUDGET_STOP,
          textScan: {
            kind: "found",
            findings: [
              { kind: "pr_text", rule: "github-pat", field: "title", line: 1 },
            ],
          },
        });

        await world.start();

        expect(world.pushes).toEqual([]);
      });

      test("fails with leak_scan_failed when the scan cannot run, without trying again", async () => {
        const world = setUp({
          ...BUDGET_STOP,
          textScan: {
            kind: "failed",
            detail: "betterleaks exited with code 1",
          },
        });

        await world.start();

        expect([world.latest().failureKind, world.textScans.length]).toEqual([
          "leak_scan_failed",
          1,
        ]);
      });

      test("does not push when the scan cannot run", async () => {
        const world = setUp({
          ...BUDGET_STOP,
          textScan: {
            kind: "failed",
            detail: "betterleaks exited with code 1",
          },
        });

        await world.start();

        expect(world.pushes).toEqual([]);
      });

      test("stops without opening the pull request when a stop comes with the limit", async () => {
        const world = setUp({ ...BUDGET_STOP, stopDuring: "textLaunch" });

        await world.start();

        expect([world.created, world.pushes, world.statuses]).toEqual([
          [],
          [],
          [],
        ]);
      });

      test("uses the message of the fix round when the limit follows a fix", async () => {
        const world = setUp({
          commandResults: { "bun lint": [failedCheck("lint error"), PASSED] },
          outcomes: [
            completed({ resultText: "Implemented the search." }),
            completed({ resultText: "Fixed the lint error." }),
            stopped("budget_exceeded"),
          ],
        });

        await world.start();

        expect(world.created[0]?.body).toContain("\n\nFixed the lint error.");
      });

      test("wraps the closing words of the last message", async () => {
        const world = setUp({
          outcomes: [
            completed({ resultText: "Closes #9 as asked." }),
            stopped("budget_exceeded"),
          ],
        });

        await world.start();

        expect(world.created[0]?.body).toContain("`Closes` #9 as asked.");
      });

      test("cuts the last message of the work when it is long", async () => {
        const world = setUp({
          outcomes: [
            completed({ resultText: "x".repeat(20_000) }),
            stopped("budget_exceeded"),
          ],
        });

        await world.start();

        expect(world.created[0]?.body).toContain(
          `${"x".repeat(16_000)}\n\n（本文が長いため、ここで省略しました）`,
        );
      });

      test("keeps the text that stands in as the copy of the body that the factory wrote", async () => {
        const world = setUp(BUDGET_STOP);

        await world.start();

        expect(world.latest().prBody).toContain("Implemented the search.");
      });

      test("says that there is no last message when the run was resumed at the publishing phase", async () => {
        const world = setUp({
          run: PUBLISHING,
          outcomes: [stopped("budget_exceeded")],
        });

        await world.start();

        expect(world.created[0]?.body).toContain(
          "> 題はタスクの題です。作業の最後の文は残っていません。",
        );
      });

      test("does not put a message when the last message is blank", async () => {
        const world = setUp({
          outcomes: [
            completed({ resultText: " \n " }),
            stopped("budget_exceeded"),
          ],
        });

        await world.start();

        expect(world.created[0]?.body).toContain(
          `作業の最後の文は残っていません。\n\n${UNREAD_OMISSIONS}\n\n<details>`,
        );
      });

      test("still pauses when the usage limit is reached while the text is written", async () => {
        const world = setUp({
          outcomes: [completed(), stopped("usage_limited", REJECTED)],
        });

        await world.start();

        expect(world.changes.at(-1)?.run?.result).toBe("paused");
      });
    });

    test("cuts the text of the agent when it stands in for a long body", async () => {
      const world = withBody("x".repeat(20_000));

      await world.start();

      expect(world.created[0]?.body).toContain(
        `${"x".repeat(16_000)}\n\n（本文が長いため、ここで省略しました）`,
      );
    });

    test("closes the code fence that the text of the agent leaves open when it stands in for the body", async () => {
      const world = withBody("done\n```ts\ncode");

      await world.start();

      expect(world.created[0]?.body).toContain(
        `done\n\`\`\`ts\ncode\n\`\`\`\n\n${UNREAD_OMISSIONS}\n\n<details>`,
      );
    });

    test("marks the record when a change needs a human review", async () => {
      const world = setUp({
        changes: [fileChange("M", ".claude/settings.json")],
      });

      await world.start();

      expect(world.created[0]?.body).toContain(
        "<summary>ファクトリーの記録（注意が必要な変更あり）</summary>\n\n#### 注意が必要な変更\n\n- Claude Code の設定（.claude/）を変えた: `.claude/settings.json`",
      );
    });

    test("flags the protected paths of the repository", async () => {
      const world = setUp({
        config: { ...CONFIG, protectedPaths: ["infra/**"] },
        changes: [fileChange("M", "infra/main.tf")],
      });

      await world.start();

      expect(world.created[0]?.body).toContain(
        "- protectedPaths に書いたパスを変えた: `infra/main.tf`",
      );
    });

    test("lists the repository extensions with their commit", async () => {
      const world = setUp({
        repositoryStage: {
          ...REPOSITORY_STAGE,
          skipped: [".mcp.json: ignored"],
        },
      });

      await world.start();

      expect(world.created[0]?.body).toContain(
        "- skipped: `.mcp.json: ignored`（repository aaaaaaa）",
      );
    });

    test("does not write a reason for a skipped extension that holds an angle bracket", async () => {
      const world = setUp({
        repositoryStage: {
          ...REPOSITORY_STAGE,
          skipped: ["<script>: ignored"],
        },
      });

      await world.start();

      expect(world.created[0]?.body).toContain(
        "- skipped: 表示できない名前（repository aaaaaaa）",
      );
    });

    // 作業の最後の文を、読めなかった答えの代わりの本文として使わせる。
    function withBody(body: string, options: Options = {}) {
      return setUp({
        ...options,
        outcomes: [
          completed({ resultText: body }),
          completed({ structuredOutput: undefined, resultText: "unreadable" }),
        ],
      });
    }

    test.each([
      [
        "open comment",
        "text\n<!-- note",
        `text\n<!-- note\n\n-->\n\n${UNREAD_OMISSIONS}\n\n<details>`,
      ],
      [
        "open details",
        "<details><summary>a</summary>\n\n<details>\n\nb\n\n</details>",
        `</details>\n\n</details>\n\n${UNREAD_OMISSIONS}\n\n<details>\n\n<summary>ファクトリーの記録`,
      ],
      [
        "open details with attributes",
        "<DETAILS open>\n\nb",
        `b\n\n</details>\n\n${UNREAD_OMISSIONS}\n\n<details>\n\n<summary>ファクトリーの記録`,
      ],
      [
        "open comment after open details",
        "<details>\n\n<!-- note",
        `<!-- note\n\n-->\n\n</details>\n\n${UNREAD_OMISSIONS}\n\n<details>`,
      ],
    ])(
      "closes what the agent left open before the record (%s)",
      async (_case, body, expected) => {
        const world = withBody(body);

        await world.start();

        expect(world.created[0]?.body).toContain(expected);
      },
    );

    test.each([
      ["closed comment", "a <!-- note --> b"],
      ["details in a comment", "a <!-- <details> --> b"],
      ["closed details", "<details>\n\nb\n\n</details>"],
    ])("adds nothing when everything is closed (%s)", async (_case, body) => {
      const world = withBody(body);

      await world.start();

      expect(world.created[0]?.body).toStartWith(
        `${body}\n\n${UNREAD_OMISSIONS}\n\n<details>`,
      );
    });

    test.each([
      ["mention", "@acme/team", "- `@acme/team`: 通った"],
      ["backtick", "a`b", "- ``a`b``: 通った"],
      ["backtick at the edge", "`a", "- `` `a ``: 通った"],
      ["line break", "a\n\n@acme/team", "- `a @acme/team`: 通った"],
    ])("writes a name as one code span (%s)", async (_case, name, expected) => {
      const world = setUp({
        config: { ...CONFIG, checks: [{ name, run: "bun test" }] },
      });

      await world.start();

      expect(world.created[0]?.body).toContain(expected);
    });

    test("writes each flagged path as a code span", async () => {
      const world = setUp({
        changes: [
          fileChange("M", "CLAUDE.md"),
          fileChange("A", "docs/@acme/CLAUDE.md"),
        ],
      });

      await world.start();

      expect(world.created[0]?.body).toContain(
        "- エージェントへの指示（CLAUDE.md、AGENTS.md）を変えた: `CLAUDE.md`, `docs/@acme/CLAUDE.md`",
      );
    });
  });

  test.each<[string, Options, string]>([
    ["push", { push: { ok: false, detail: "rejected" } }, "rejected"],
    [
      "create",
      { create: { ok: false, detail: "no permission" } },
      "no permission",
    ],
  ])("fails with publish_failed (%s)", async (_case, options, detail) => {
    const world = setUp(options);

    await world.start();

    expect([world.latest().failureKind, world.latest().failureDetail]).toEqual([
      "publish_failed",
      detail,
    ]);
  });

  describe("a stop that waits for input", () => {
    const KEEPS_FAILING: Options = {
      commandResults: { "bun lint": [failedCheck("lint error")] },
    };
    const LEAK_FOUND: LeakScanResult<CommitLeakFinding> = {
      kind: "found",
      findings: [
        {
          kind: "file",
          rule: "github-pat",
          file: "a.txt",
          line: 1,
          commit: SIGNED_COMMIT.sha,
          fingerprint: "e".repeat(64),
        },
      ],
    };

    test.each<[string, Options]>([
      ["a check keeps failing", KEEPS_FAILING],
      ["changes stay uncommitted", { clean: [false] }],
      ["HEAD stays off the branch", { heads: [{ branch: null }] }],
      [
        "a commit keeps missing the trailer",
        { commits: [[SIGNED_COMMIT, UNSIGNED_COMMIT]] },
      ],
      ["the agent made no commits", { commits: [[]] }],
      ["the agent runs out of time", { outcomes: [stopped("timed_out")] }],
      [
        "the agent runs out of money",
        { outcomes: [stopped("budget_exceeded")] },
      ],
    ])("waits for input instead of failing when %s", async (_case, options) => {
      const world = setUp(options);

      await world.start();

      expect([world.parks.length, world.statuses]).toEqual([1, []]);
    });

    test.each<[string, Options]>([
      ["the branch moved after the verification", { clean: [true, false] }],
      ["the push is refused", { push: { ok: false, detail: "rejected" } }],
      ["a secret is found", { leakScan: LEAK_FOUND }],
      [
        "the scan of secrets fails",
        {
          leakScan: {
            kind: "failed",
            detail: "betterleaks exited with code 1",
          },
        },
      ],
      ["the agent fails", { outcomes: [stopped("error")] }],
      [
        "the agent fails while it writes the pull request",
        { outcomes: [completed(), stopped("error")] },
      ],
      [
        "an extension file changed",
        { extensionChanges: [{ path: undefined }, { path: "settings.json" }] },
      ],
      ["the setup fails", { sync: { ok: false, detail: "fetch failed" } }],
      [
        "a setup command runs out of time",
        { settings: { timeLimitMinutes: 60 }, commandMs: 60 * 60_000 },
      ],
      [
        "the worktree of a resumed run is gone",
        { run: RESUMED, worktreeExists: false },
      ],
    ])("still fails when %s", async (_case, options) => {
      const world = setUp(options);

      await world.start();

      expect([world.parks.length, world.statuses]).toEqual([
        0,
        [["running", "failed"]],
      ]);
    });

    test.each<[string, Options]>([
      [
        "an item of the initial setup",
        { kind: "setup", outcomes: [stopped("timed_out")] },
      ],
      [
        "an item of the investigation",
        { kind: "investigation", outcomes: [stopped("timed_out")] },
      ],
    ])("still fails for %s", async (_case, options) => {
      const world = setUp(options);

      await world.start();

      expect([world.parks.length, world.statuses]).toEqual([
        0,
        [["running", "failed"]],
      ]);
    });

    // 指摘を運ぶ修正の実行は、続きの実行を持てない。続きの実行の先頭は、再レビューの同意の根拠にならない。
    test("still fails for a fix run, so that no fix run is ever continued", async () => {
      const world = setUp({
        run: { ...RESUMED, originRunId: "run-origin" },
        outcomes: [stopped("timed_out")],
      });

      await world.start();

      expect(world.parks.length).toBe(0);
    });

    test("keeps the worktree and the branch", async () => {
      const world = setUp(KEEPS_FAILING);

      await world.start();

      expect(world.cleanups).toEqual(["patch /data/runs/run-1/changes.patch"]);
    });

    test("schedules no cleanup", async () => {
      const world = setUp(KEEPS_FAILING);

      await world.start();

      expect(world.scheduled).toEqual([]);
    });

    test("writes the patch of the work since the start commit", async () => {
      const world = setUp(KEEPS_FAILING);

      await world.start();

      expect(world.patchStarts).toEqual([SHA]);
    });

    test("waits for input even when the patch cannot be written", async () => {
      const world = setUp({
        ...KEEPS_FAILING,
        writePatch: async () => {
          throw new Error("disk full");
        },
      });

      await world.start();

      expect(world.parks.length).toBe(1);
    });

    test("writes the stop, the failure of the run and the history in one change", async () => {
      const world = setUp(KEEPS_FAILING);

      await world.start();

      expect(world.parks[0]).toEqual({
        request: {
          id: NONCE,
          workItemId: ITEM.id,
          runId: RUN.id,
          failureKind: "checks_failed",
          facts: expect.anything(),
          agentMessage: "Implemented the search.",
          agentMessageTruncated: false,
          askedAt: NOW,
        },
        change: {
          at: NOW,
          actor: "factory",
          reason: "checks_failed",
          runId: RUN.id,
          run: {
            result: "failed",
            failureKind: "checks_failed",
            failureDetail: "check lint failed:\nlint error",
            finishedAt: NOW,
          },
        },
      });
    });

    test("writes the run as failed, so that the stop is the only difference from a failure", async () => {
      const world = setUp(KEEPS_FAILING);

      await world.start();

      expect(world.latest()).toEqual(
        expect.objectContaining({
          result: "failed",
          failureKind: "checks_failed",
          failedCheck: "lint",
          finishedAt: NOW,
        }),
      );
    });

    test("keeps the name of the failed check only for a failed check", async () => {
      const world = setUp({ commits: [[]] });

      await world.start();

      expect(world.parks[0]?.change.run?.failedCheck).toBeNull();
    });

    test("falls back to a failure when the item was moved before the write", async () => {
      const world = setUp({ ...KEEPS_FAILING, parkRefused: true });

      await world.start();

      expect([world.statuses, world.cleanups]).toEqual([
        [["running", "failed"]],
        [
          // 入力待ちにしようとして書いた patch を、失敗の後始末が、もう一度書く。
          "patch /data/runs/run-1/changes.patch",
          "patch /data/runs/run-1/changes.patch",
          `remove ${WORKTREE}`,
        ],
      ]);
    });

    test("falls back to a failure when the store cannot write the stop", async () => {
      const world = setUp({ ...KEEPS_FAILING, parkThrows: true });

      await world.start();

      expect(world.statuses).toEqual([["running", "failed"]]);
    });

    test("writes the name of the error when the store cannot write the stop", async () => {
      const world = setUp({ ...KEEPS_FAILING, parkThrows: true });

      await world.start();

      expect(world.logged).toContainEqual([
        "Failed to write the input request of run run-1; failing the run:",
        "Error",
      ]);
    });

    test("falls back to a failure when the worktree is gone", async () => {
      const world = setUp({ ...KEEPS_FAILING, worktreeExists: false });

      await world.start();

      expect([world.parks.length, world.statuses]).toEqual([
        0,
        [["running", "failed"]],
      ]);
    });

    test("falls back to a failure when it cannot check the folder of the worktree", async () => {
      const world = setUp({ ...KEEPS_FAILING, worktreeCheckThrows: true });

      await world.start();

      expect([world.parks.length, world.statuses]).toEqual([
        0,
        [["running", "failed"]],
      ]);
    });

    test("writes nothing when the person stopped the run", async () => {
      const world = setUp({
        outcomes: [stopped("timed_out")],
        stopDuring: "agent",
      });

      await world.start();

      expect([world.parks.length, world.statuses]).toEqual([0, []]);
    });

    describe("the facts", () => {
      test("counts the fixes and the time and the money of the run", async () => {
        const world = setUp(KEEPS_FAILING);

        await world.start();

        expect(world.parks[0]?.request.facts).toMatchObject({
          failedCheck: "lint",
          fixCount: MAX_FIXES,
          fixLimit: MAX_FIXES,
          activeMs: world.latest().activeMs,
          costUsd: world.latest().costUsd,
        });
      });

      test("remembers the budget limit that the run counted against, not the one set while it ran", async () => {
        const settings = { budgetUsd: 10 };
        // 最初の起動の終わりで、上限を変える。実行が数えた上限は、始めに読んだ10米ドルのまま。
        const first = completed();
        Object.defineProperty(first, "sessionId", {
          get: () => {
            settings.budgetUsd = 50;
            return "session-1";
          },
        });
        const world = setUp({ ...KEEPS_FAILING, settings, outcomes: [first] });

        await world.start();

        expect(world.parks[0]?.request.facts.budgetUsd).toBe(10);
      });

      test("remembers that no fix was started for want of budget", async () => {
        const world = setUp({
          ...KEEPS_FAILING,
          settings: { budgetUsd: 10 },
          outcomes: [completed({ totalCostUsd: 9.4 })],
        });

        await world.start();

        expect(world.parks[0]?.request.facts.fixNotStarted).toBe(true);
      });

      test("remembers that the fixes ran out and not the budget", async () => {
        const world = setUp(KEEPS_FAILING);

        await world.start();

        expect(world.parks[0]?.request.facts.fixNotStarted).toBe(false);
      });

      test("remembers the budget limit of the run", async () => {
        const world = setUp({ ...KEEPS_FAILING, settings: { budgetUsd: 25 } });

        await world.start();

        expect(world.parks[0]?.request.facts.budgetUsd).toBe(25);
      });

      test("remembers the budget limit of the product of the item", async () => {
        const world = setUp({
          ...KEEPS_FAILING,
          settings: { budgetUsd: 25 },
          productLimits: { timeLimitMinutes: null, budgetUsd: 40 },
        });

        await world.start();

        expect(world.parks[0]?.request.facts.budgetUsd).toBe(40);
      });

      test("reads the difference from the start commit to the head", async () => {
        const world = setUp(KEEPS_FAILING);

        await world.start();

        expect(world.diffReads).toEqual([
          ["acme/blog", SHA, SIGNED_COMMIT.sha],
        ]);
      });

      test("counts the files and the lines of the commits", async () => {
        const world = setUp({
          ...KEEPS_FAILING,
          diff: [
            {
              ...fileChange("M", "src/search.ts"),
              oldOid: "1".repeat(40),
              newOid: "2".repeat(40),
              added: 12,
              deleted: 3,
            },
          ],
        });

        await world.start();

        expect(world.parks[0]?.request.facts.changes).toEqual({
          files: 1,
          additions: 12,
          deletions: 3,
          paths: ["src/search.ts"],
          omitted: 0,
        });
      });

      test("gives the paths that are not committed apart from the commits", async () => {
        const world = setUp({
          ...KEEPS_FAILING,
          uncommitted: ["notes.md", "tmp/out.txt"],
        });

        await world.start();

        expect(world.parks[0]?.request.facts.uncommitted).toEqual({
          paths: ["notes.md", "tmp/out.txt"],
          omitted: 0,
        });
      });

      test("flags the changes that need the eyes of a person", async () => {
        const world = setUp({
          ...KEEPS_FAILING,
          diff: [
            {
              ...fileChange("M", "package.json"),
              oldOid: "1".repeat(40),
              newOid: "2".repeat(40),
              added: 1,
              deleted: 1,
            },
          ],
        });

        await world.start();

        expect(world.parks[0]?.request.facts.reviewFlags).toEqual([
          {
            reason: "依存の宣言かロックファイルを変えた",
            paths: ["package.json"],
            omitted: 0,
          },
        ]);
      });

      test("still waits for input when git cannot tell the facts", async () => {
        const world = setUp({ ...KEEPS_FAILING, branchHeads: [undefined] });

        await world.start();

        expect(world.parks[0]?.request.facts).toMatchObject({
          headSha: null,
          changes: null,
          reviewFlags: null,
        });
      });
    });

    describe("the last message of the agent", () => {
      test("keeps the message of the last work that completed", async () => {
        const world = setUp({
          ...KEEPS_FAILING,
          outcomes: [
            completed({ resultText: "first" }),
            completed({ resultText: "second" }),
            completed({ resultText: "third" }),
          ],
        });

        await world.start();

        expect(world.parks[0]?.request.agentMessage).toBe("third");
      });

      test("keeps nothing when no work completed", async () => {
        const world = setUp({ outcomes: [stopped("timed_out")] });

        await world.start();

        expect([
          world.parks[0]?.request.agentMessage,
          world.parks[0]?.request.agentMessageTruncated,
        ]).toEqual([null, false]);
      });

      test("keeps the end of a long message and says that it was cut", async () => {
        const world = setUp({
          commits: [[]],
          outcomes: [
            completed({ resultText: `${"a".repeat(5000)}Which one?` }),
          ],
        });

        await world.start();

        expect([
          world.parks[0]?.request.agentMessage?.endsWith("Which one?"),
          world.parks[0]?.request.agentMessageTruncated,
        ]).toEqual([true, true]);
      });

      test("keeps nothing for a message of blanks", async () => {
        const world = setUp({
          commits: [[]],
          outcomes: [completed({ resultText: " \n " })],
        });

        await world.start();

        expect(world.parks[0]?.request.agentMessage).toBeNull();
      });
    });
  });

  describe("on failure", () => {
    // 入力待ちにならない失敗。作業のフォルダを片付け、タスクを失敗にする。
    const failing: Options = { outcomes: [stopped("error")] };

    test("writes a patch and then removes the worktree", async () => {
      const world = setUp(failing);

      await world.start();

      expect(world.cleanups).toEqual([
        "patch /data/runs/run-1/changes.patch",
        `remove ${WORKTREE}`,
      ]);
    });

    test("writes the patch of the changes since the start commit", async () => {
      const world = setUp(failing);

      await world.start();

      expect(world.patchStarts).toEqual([SHA]);
    });

    test("does not touch a worktree it did not create", async () => {
      const world = setUp({ worktreeCreated: false });

      await world.start();

      expect(world.cleanups).toEqual([]);
    });

    test("records the failure and the finish time on the run", async () => {
      const world = setUp(failing);

      await world.start();

      expect(world.latest()).toEqual(
        expect.objectContaining({
          result: "failed",
          finishedAt: NOW,
        }),
      );
    });

    test("marks the work item as failed", async () => {
      const world = setUp(failing);

      await world.start();

      expect(world.statuses).toEqual([["running", "failed"]]);
    });

    test("notes a cleanup failure in the detail", async () => {
      const world = setUp({
        ...failing,
        removeWorktree: async () => {
          throw new Error("worktree is locked");
        },
      });

      await world.start();

      expect(world.latest().failureDetail).toBe(
        "the agent stopped: error\n\ncleanup failed: Error: worktree is locked",
      );
    });

    test("keeps the worktree when the patch cannot be written", async () => {
      const world = setUp({
        ...failing,
        writePatch: async () => {
          throw new Error("disk full");
        },
      });

      await world.start();

      expect([world.cleanups, world.latest().result]).toEqual([[], "failed"]);
    });

    test("schedules the cleanup when the worktree cannot be removed", async () => {
      const world = setUp({
        ...failing,
        removeWorktree: async () => {
          throw new Error("worktree is locked");
        },
      });

      await world.start();

      expect(world.scheduled).toEqual([
        {
          runId: RUN.id,
          repository: RUN.repository,
          branch: RUN.branch,
          removeRunFolder: false,
          dueAtMs: NOW.getTime(),
        },
      ]);
    });

    test("schedules nothing when the worktree is removed", async () => {
      const world = setUp(failing);

      await world.start();

      expect(world.scheduled).toEqual([]);
    });

    test("keeps the worktree unscheduled when the patch cannot be written", async () => {
      const world = setUp({
        ...failing,
        writePatch: async () => {
          throw new Error("disk full");
        },
      });

      await world.start();

      expect(world.scheduled).toEqual([]);
    });

    test("turns an unexpected exception into agent_error", async () => {
      const world = setUp({
        writeExtensions: async () => {
          throw new Error("disk full");
        },
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
      ]).toEqual(["agent_error", "Error: disk full"]);
    });

    test.each<["budget" | "time", FailureKind]>([
      ["budget", "budget_exceeded"],
      ["time", "time_exceeded"],
    ])(
      "ends the run for a session cap nobody caught like the limit of the run (%s)",
      async (limit, kind) => {
        const world = setUp({
          writeExtensions: async () => {
            throw new SessionCapReached(
              "pre_review",
              limit,
              "used up the cap of the pre_review session",
            );
          },
        });

        await world.start();

        expect([
          world.latest().failureKind,
          world.latest().failureDetail,
        ]).toEqual([kind, "used up the cap of the pre_review session"]);
      },
    );
  });

  describe("at the usage limit", () => {
    test("pauses the item and the run in one factory change", async () => {
      const world = setUp({ outcomes: [stopped("usage_limited", REJECTED)] });

      await world.start();

      expect(world.changes).toEqual([
        {
          at: NOW,
          actor: "factory",
          reason: "usage_limit",
          runId: RUN.id,
          run: {
            result: "paused",
            pauseReason: "usage_limit",
            pausedAt: NOW,
            resumeAt: RESETS_AT,
            resumeRequestedAt: null,
          },
        },
      ]);
    });

    test("writes no reset time when none was reported", async () => {
      const world = setUp({ outcomes: [stopped("usage_limited")] });

      await world.start();

      expect(world.changes[0]?.run?.resumeAt).toBeNull();
    });

    test("keeps the worktree", async () => {
      const world = setUp({ outcomes: [stopped("usage_limited", REJECTED)] });

      await world.start();

      expect(world.cleanups).toEqual([]);
    });

    test("cannot be stopped while the pause is written", async () => {
      const world = setUp({
        outcomes: [stopped("usage_limited", REJECTED)],
        stopDuring: "setStatus",
      });

      await world.start();

      expect(world.canStop).toEqual([false]);
    });

    test("fails the run when the work item moved before the pause", async () => {
      const world = setUp({
        outcomes: [stopped("usage_limited", REJECTED)],
        movedBefore: "paused",
      });

      await world.start();

      expect(world.latest()).toMatchObject({
        result: "failed",
        failureKind: "agent_error",
        failureDetail: "the work item is not running",
      });
    });

    test("writes nothing when stopped before the limit was reported", async () => {
      const world = setUp({
        outcomes: [stopped("usage_limited", REJECTED)],
        stopDuring: "agent",
      });

      await world.start();

      expect(world.changes).toEqual([]);
    });
  });

  describe("before the push", () => {
    const WORKFLOW = fileChange("M", ".github/workflows/ci.yml");
    const HEAD = SIGNED_COMMIT.sha;
    const HELD_AT = new Date(NOW.getTime() - 60_000);

    test("checks the push target with the work item and the repository of the run", async () => {
      const world = setUp();

      await world.start();

      expect(world.gateTargets).toEqual([
        { workItemId: ITEM.id, repository: RUN.repository },
      ]);
    });

    test("fails the run when the push target cannot be verified", async () => {
      const world = setUp({
        pushTarget: { kind: "blocked", detail: "the target moved" },
      });

      await world.start();

      expect(world.latest()).toMatchObject({
        result: "failed",
        failureKind: "publish_failed",
        failureDetail: "the target moved",
      });
    });

    test.each<[string, Options]>([
      ["blocked", { pushTarget: { kind: "blocked", detail: "moved" } }],
      ["CI files held", { changes: [WORKFLOW] }],
      [
        "blocked with an open PR",
        {
          run: PUBLISHING,
          openPullRequest: OPEN_PR,
          pushTarget: { kind: "blocked", detail: "moved" },
        },
      ],
      [
        "CI files held with an open PR",
        { run: PUBLISHING, openPullRequest: OPEN_PR, changes: [WORKFLOW] },
      ],
    ])("does not push (%s)", async (_case, options) => {
      const world = setUp(options);

      await world.start();

      expect(world.pushes).toEqual([]);
    });

    test.each<[string, Options]>([
      ["blocked", { pushTarget: { kind: "blocked", detail: "moved" } }],
      ["CI files held", { changes: [WORKFLOW] }],
    ])(
      "does not ask for the pull request text (%s)",
      async (_case, options) => {
        const world = setUp(options);

        await world.start();

        expect(
          world.requests.some((request) => request.denyToolCalls === true),
        ).toBe(false);
      },
    );

    test("keeps the worktree when it pauses", async () => {
      const world = setUp({ changes: [WORKFLOW] });

      await world.start();

      expect(world.cleanups).toEqual([]);
    });

    test("holds the CI files when the config says hold", async () => {
      const world = setUp({
        config: { ...CONFIG, workflowChanges: "hold" },
        changes: [WORKFLOW],
      });

      await world.start();

      expect(world.changes[0]?.run?.pauseReason).toBe("ci_files_changed");
    });

    test("pauses the run for the CI files and records the held commit", async () => {
      const world = setUp({ changes: [WORKFLOW] });

      await world.start();

      expect(world.changes[0]).toEqual({
        at: NOW,
        actor: "factory",
        reason: "ci_files_changed",
        runId: RUN.id,
        run: {
          result: "paused",
          pauseReason: "ci_files_changed",
          pausedAt: NOW,
          resumeAt: null,
          resumeRequestedAt: null,
          heldSha: HEAD,
          heldAt: NOW,
          pushAllowedSha: null,
          pushAllowedAt: null,
          pushAllowedEntry: null,
        },
      });
    });

    test.each<[string, Options]>([
      [
        "a symbolic link anywhere",
        { changes: [{ ...fileChange("A", "src/link"), newMode: "120000" }] },
      ],
      [
        "the target of a CI link",
        {
          changes: [fileChange("M", "scripts/deploy.yml")],
          symlinks: [{ path: ".github/workflows/deploy.yml" }],
        },
      ],
    ])("holds other CI files (%s)", async (_case, options) => {
      const world = setUp(options);

      await world.start();

      expect(world.changes[0]?.run?.pauseReason).toBe("ci_files_changed");
    });

    test("reads the links from the start commit", async () => {
      const world = setUp();

      await world.start();

      expect(world.symlinkReads).toEqual([[RUN.repository, SHA]]);
    });

    test.each<[string, Options]>([
      [
        "the config allows the workflow changes",
        {
          config: { ...CONFIG, workflowChanges: "allow" },
          changes: [WORKFLOW],
        },
      ],
      ["no CI files", { changes: [fileChange("M", "src/index.ts")] }],
      [
        "the held commit approved",
        {
          run: {
            ...PUBLISHING,
            heldSha: HEAD,
            heldAt: HELD_AT,
            pushAllowedSha: HEAD,
            pushAllowedAt: NOW,
          },
          changes: [WORKFLOW],
        },
      ],
    ])("pushes without holding (%s)", async (_case, options) => {
      const world = setUp(options);

      await world.start();

      expect(world.pushes).toHaveLength(1);
    });

    test.each<[string, Partial<Run>]>([
      ["approved before the hold", { heldAt: NOW, pushAllowedAt: HELD_AT }],
      ["another commit approved", { pushAllowedSha: "d".repeat(40) }],
      [
        "another commit held",
        { heldSha: "d".repeat(40), pushAllowedSha: "d".repeat(40) },
      ],
    ])("holds again without a valid approval (%s)", async (_case, hold) => {
      const world = setUp({
        run: {
          ...PUBLISHING,
          heldSha: HEAD,
          heldAt: HELD_AT,
          pushAllowedSha: HEAD,
          pushAllowedAt: NOW,
          ...hold,
        },
        changes: [WORKFLOW],
      });

      await world.start();

      expect(world.changes[0]?.run?.pauseReason).toBe("ci_files_changed");
    });

    test("flags the CI files in the record when the config allows them", async () => {
      const world = setUp({
        config: { ...CONFIG, workflowChanges: "allow" },
        changes: [WORKFLOW],
      });

      await world.start();

      expect(world.created[0]?.body).toContain(
        "- CI のファイル（ワークフロー、action、シンボリックリンク）を変えた: `.github/workflows/ci.yml`",
      );
    });

    test("fails the run when the work item moved before the CI pause", async () => {
      const world = setUp({ changes: [WORKFLOW], movedBefore: "paused" });

      await world.start();

      expect(world.latest()).toMatchObject({
        result: "failed",
        failureKind: "agent_error",
        failureDetail: "the work item is not running",
      });
    });

    test("writes nothing when stopped during the check", async () => {
      const world = setUp({ stopDuring: "checkPushTarget" });

      await world.start();

      expect(world.changes).toEqual([]);
    });

    test("checks no push target after a stop while reading the links", async () => {
      const world = setUp({ stopDuring: "listSymlinks" });

      await world.start();

      expect(world.gateTargets).toEqual([]);
    });

    test("reads the template named in the config when nothing stops the check", async () => {
      const world = setUp({
        run: RESUMED,
        config: { ...CONFIG, prTemplate: "docs/pr.md" },
      });

      await world.start();

      expect(world.readPaths).toContain("docs/pr.md");
    });

    test("reads no pull request template after a stop during the check", async () => {
      const world = setUp({
        run: RESUMED,
        stopDuring: "checkPushTarget",
        config: { ...CONFIG, prTemplate: "docs/pr.md" },
      });

      await world.start();

      expect(
        world.readPaths.filter((path) => path.endsWith("docs/pr.md")),
      ).toEqual([]);
    });
  });

  describe("when stopped", () => {
    test("writes no status after a stop during the agent", async () => {
      const world = setUp({ stopDuring: "agent" });

      await world.start();

      expect(world.statuses).toEqual([]);
    });

    test("writes no failure on the run", async () => {
      const world = setUp({ stopDuring: "agent" });

      await world.start();

      expect(world.latest().result).toBeUndefined();
    });

    test("keeps the worktree", async () => {
      const world = setUp({ stopDuring: "agent" });

      await world.start();

      expect(world.cleanups).toEqual([]);
    });

    test("aborts the signal passed to the agent", async () => {
      const world = setUp({ stopDuring: "agent" });

      await world.start();

      expect(world.requests[0]?.signal.aborted).toBe(true);
    });

    test("writes no later phase after a stop during the agent", async () => {
      const world = setUp({ stopDuring: "agent" });

      await world.start();

      expect(world.updates.flatMap((changes) => changes.phase ?? [])).toEqual([
        "preparing",
        "implementing",
      ]);
    });

    test("counts no fix after a stop during a git check", async () => {
      const world = setUp({
        stopDuring: "isClean",
        clean: [false],
        config: { ...CONFIG, checks: [] },
      });

      await world.start();

      expect(
        world.updates.filter((changes) => changes.fixCount !== undefined),
      ).toEqual([]);
    });

    test("writes no publishing phase after a stop during the last git check", async () => {
      const world = setUp({
        stopDuring: "isClean",
        clean: [true],
        config: { ...CONFIG, checks: [] },
      });

      await world.start();

      expect(world.updates.flatMap((changes) => changes.phase ?? [])).toEqual([
        "preparing",
        "implementing",
        "verifying",
      ]);
    });

    test("creates no worktree after a stop while reading the config", async () => {
      const world = setUp({ stopDuring: "readFile" });

      await world.start();

      expect(world.worktrees).toEqual([]);
    });

    test("writes no extensions after a stop while reading them", async () => {
      const world = setUp({ stopDuring: "readRepositoryStage" });

      await world.start();

      expect(world.written).toEqual([]);
    });

    test("starts no agent after a stop while checking the extensions", async () => {
      const world = setUp({ stopDuring: "findChange" });

      await world.start();

      expect(world.requests).toEqual([]);
    });

    test("starts no agent after a stop during the preparation", async () => {
      const world = setUp({ stopDuring: "sync" });

      await world.start();

      expect(world.requests).toEqual([]);
    });

    test("runs no further command after a stop during a command", async () => {
      const world = setUp({ stopDuring: "command" });

      await world.start();

      expect(world.commands).toEqual(["bun install"]);
    });

    test("cannot be stopped once the push begins", async () => {
      const world = setUp({ stopDuring: "push" });

      await world.start();

      expect(world.canStop).toEqual([false]);
    });

    test("opens the pull request when asked to stop during the push", async () => {
      const world = setUp({ stopDuring: "push" });

      await world.start();

      expect(world.statuses).toEqual([["running", "in_review"]]);
    });

    test("ends the flow when the run is over", async () => {
      const world = setUp();

      await world.start();

      expect(world.control.isActive(RUN.id)).toBe(false);
    });

    test("cannot be stopped while a failing run cleans up", async () => {
      const world = setUp({
        outcomes: [stopped("timed_out")],
        stopDuring: "writePatch",
      });

      await world.start();

      expect(world.canStop).toEqual([false]);
    });

    test("fails the item when asked to stop during the cleanup", async () => {
      const world = setUp({
        outcomes: [stopped("error")],
        stopDuring: "writePatch",
      });

      await world.start();

      expect(world.statuses).toEqual([["running", "failed"]]);
    });

    test("parks the item when asked to stop while the patch of a stop that waits for input is written", async () => {
      const world = setUp({
        outcomes: [stopped("timed_out")],
        stopDuring: "writePatch",
      });

      await world.start();

      expect(world.parks.length).toBe(1);
    });

    test("writes nothing after every flow was stopped", async () => {
      const world = setUp({ outcomes: [stopped("timed_out")] });
      world.control.stopAll();

      await world.start();

      expect([world.statuses, world.cleanups]).toEqual([[], []]);
    });
  });

  describe("the images of the item", () => {
    const IMAGE = {
      id: "image-a",
      mediaType: "image/png" as const,
      data: new Uint8Array([1, 2, 3]),
      sourceUrl: null,
    };
    const PATH = "/data/runs/run-1/images/image-1.png";

    test.each<[string, Options]>([
      ["a first run", { run: RUN }],
      ["a resumed run", { run: RESUMED }],
      [
        "a run that continues the work of another run",
        {
          run: {
            ...RUN,
            attempt: 2,
            startSha: SHA,
            defaultBranch: "main",
            continuesRunId: "run-0",
          },
          stop: {
            id: "input-1",
            workItemId: ITEM.id,
            runId: "run-0",
            failureKind: "checks_failed",
            facts: null,
            factsUnreadable: false,
            brief: null,
            agentMessage: null,
            agentMessageTruncated: false,
            askedAt: NOW,
            note: "Use the second option.",
            answeredAt: NOW,
            answeredEntry: null,
            continuationRunId: RUN.id,
            closedAt: null,
          },
          stoppedRun: {
            ...RUN,
            id: "run-0",
            result: "failed",
            failureKind: "checks_failed",
            failureDetail: "check test failed:\n1 fail",
          },
        },
      ],
      ["a run that starts over", { run: { ...RUN, attempt: 2 } }],
    ])(
      "are there, and told, when the agent of %s starts",
      async (_case, options) => {
        const fake = createFakeRunImages({ [ITEM.id]: [IMAGE] });
        const seen: unknown[] = [];
        const world = setUp({
          ...options,
          images: fake.deps,
          beforeAgent: () => seen.push([...fake.files]),
        });

        await world.start();

        expect(seen[0]).toEqual([[PATH, IMAGE.data]]);
        expect(world.requests[0]?.prompt).toContain(`- 画像1: ${PATH}`);
      },
    );

    test("are gone when the run ends", async () => {
      const fake = createFakeRunImages({ [ITEM.id]: [IMAGE] });

      await setUp({ images: fake.deps }).start();

      expect([fake.written, [...fake.files]]).toEqual([[PATH], []]);
    });

    test("are gone when a person stops the run while the agent works", async () => {
      const fake = createFakeRunImages({ [ITEM.id]: [IMAGE] });

      await setUp({ images: fake.deps, stopDuring: "agent" }).start();

      expect([fake.written, [...fake.files]]).toEqual([[PATH], []]);
    });

    test("are written outside the worktree, so that no commit holds them", async () => {
      const fake = createFakeRunImages({ [ITEM.id]: [IMAGE] });
      const world = setUp({ images: fake.deps });

      await world.start();

      expect(PATH).not.toStartWith(`${world.requests[0]?.cwd}/`);
    });
  });

  describe("when resuming", () => {
    test("continues the same session", async () => {
      const world = setUp({ run: RESUMED });

      await world.start();

      expect(world.requests[0]).toMatchObject({
        resumeSessionId: "session-0",
        prompt: CONTINUE_PROMPT,
      });
    });

    test("keeps the worktree", async () => {
      const world = setUp({ run: RESUMED });

      await world.start();

      expect(world.worktrees).toEqual([]);
    });

    test("does not run the setup again", async () => {
      const world = setUp({ run: RESUMED });

      await world.start();

      expect(world.commands).not.toContain("bun install");
    });

    test("keeps the start commit", async () => {
      const world = setUp({ run: RESUMED });

      await world.start();

      expect(world.updates.some((changes) => "startSha" in changes)).toBe(
        false,
      );
    });

    test("passes the budget left after the earlier cost", async () => {
      const world = setUp({ run: RESUMED });

      await world.start();

      expect(world.requests[0]?.budgetUsd).toBe(
        DEFAULT_FACTORY_SETTINGS.budgetUsd - 2,
      );
    });

    test("passes the time left after the earlier time", async () => {
      const world = setUp({ run: RESUMED });

      await world.start();

      expect(world.requests[0]?.timeoutMs).toBe(
        (DEFAULT_FACTORY_SETTINGS.timeLimitMinutes - 10) * 60_000,
      );
    });

    test("reads the limits from the settings at the resume", async () => {
      const world = setUp({ run: RESUMED, settings: { budgetUsd: 30 } });

      await world.start();

      expect(world.requests[0]?.budgetUsd).toBe(28);
    });

    test("asks for the work item when no session was recorded", async () => {
      const world = setUp({ run: { ...RESUMED, sessionId: null } });

      await world.start();

      expect(world.requests[0]?.prompt).toBe(
        implementPrompt(ITEM, () => NONCE),
      );
    });

    test("records fixing for the launch that continues a fix", async () => {
      const world = setUp({
        run: { ...RESUMED, phase: "fixing", fixCount: 1 },
      });

      await world.start();

      expect(world.requests[0]?.launchLabel).toBe("fixing");
    });

    test("continues a fix without moving back to implementing", async () => {
      const world = setUp({
        run: { ...RESUMED, phase: "fixing", fixCount: 1 },
      });

      await world.start();

      expect(world.updates).not.toContainEqual({ phase: "implementing" });
    });

    test.each([
      ["at the limit", MAX_FIXES],
      ["past the limit", MAX_FIXES + 1],
    ])("keeps counting the fixes (%s)", async (_case, fixCount) => {
      const world = setUp({
        run: { ...RESUMED, phase: "fixing", fixCount },
        // 回数を数え続けなければ、直させた後に通る。
        commandResults: {
          "bun lint": [failedCheck("boom"), failedCheck("boom"), PASSED],
        },
      });

      await world.start();

      expect([
        world.requests.map((request) => request.prompt),
        world.latest().failureKind,
      ]).toEqual([[CONTINUE_PROMPT], "checks_failed"]);
    });

    test("keeps the name of the check that the run already holds", async () => {
      const world = setUp({
        run: { ...RESUMED, phase: "fixing", fixCount: 1, failedCheck: "lint" },
        commandResults: { "bun lint": [failedCheck("boom"), PASSED] },
      });

      await world.start();

      expect(failedCheckWrites(world)).toEqual([null]);
    });

    test("verifies again without the agent when paused while verifying", async () => {
      const world = setUp({ run: { ...RESUMED, phase: "verifying" } });

      await world.start();

      expect(world.requests[0]?.denyToolCalls).toBe(true);
    });

    test("removes the half-made worktree when paused while preparing", async () => {
      const world = setUp({ run: { ...RUN, startSha: SHA } });

      await world.start();

      expect(world.cleanups[0]).toBe(`remove ${WORKTREE}`);
    });

    test("prepares the worktree again when paused while preparing", async () => {
      const world = setUp({ run: { ...RUN, startSha: SHA } });

      await world.start();

      expect(world.worktrees).toEqual([WORKTREE]);
    });

    test("stores the default branch while preparing", async () => {
      const world = setUp();

      await world.start();

      expect(world.latest().defaultBranch).toBe("trunk");
    });

    test("does not go to the network before the agent", async () => {
      const world = setUp({ run: RESUMED });

      await world.start();

      expect(world.syncs).toEqual([]);
    });

    test("fails the setup when the config is gone", async () => {
      const world = setUp({ run: RESUMED, files: {} });

      await world.start();

      expect(world.latest().failureKind).toBe("setup_failed");
    });

    test("fails with a missing worktree when its folder is gone", async () => {
      const world = setUp({ run: RESUMED, worktreeExists: false });

      await world.start();

      expect(world.latest().failureKind).toBe("worktree_missing");
    });

    // 前の版が作った作業のフォルダには、変更が残っている。
    test("keeps the changes of a worktree that it cannot use", async () => {
      const world = setUp({ run: RESUMED, worktreeExists: false });

      await world.start();

      expect([world.latest().failureDetail, world.cleanups]).toEqual([
        `the worktree ${WORKTREE} is gone or was made by an older version, so the paused run cannot continue; its changes are in /data/runs/run-1/changes.patch`,
        ["patch /data/runs/run-1/changes.patch"],
      ]);
    });

    test("removes nothing when it cannot keep the changes", async () => {
      const world = setUp({
        run: RESUMED,
        worktreeExists: false,
        writePatch: async () => {
          throw new Error("no worktree");
        },
      });

      await world.start();

      expect([
        world.latest().failureDetail,
        world.cleanups,
        world.scheduled,
      ]).toEqual([
        `the worktree ${WORKTREE} is gone or was made by an older version, so the paused run cannot continue`,
        [],
        [],
      ]);
    });

    test("opens the pull request to the stored default branch", async () => {
      const world = setUp({ run: RESUMED });

      await world.start();

      expect(world.created[0]?.base).toBe("release");
    });

    test("reads the default branch of a run prepared before it was stored", async () => {
      const world = setUp({ run: { ...RESUMED, defaultBranch: null } });

      await world.start();

      expect(world.created[0]?.base).toBe("trunk");
    });

    test("fails the publish when the default branch cannot be read", async () => {
      const world = setUp({
        run: { ...RESUMED, defaultBranch: null },
        sync: { ok: false, detail: "offline" },
      });

      await world.start();

      expect(world.latest().failureKind).toBe("publish_failed");
    });

    test("asks for no pull request text when the default branch cannot be read", async () => {
      const world = setUp({
        run: { ...RESUMED, defaultBranch: null },
        sync: { ok: false, detail: "offline" },
      });

      await world.start();

      expect(world.requests.map((request) => request.jsonSchema)).toEqual([
        null,
      ]);
    });
  });

  describe("the review before the pull request", () => {
    const CHANGE: TreeDiffEntry = {
      ...fileChange("M", "src/search.ts"),
      oldOid: null,
      newOid: null,
      added: 3,
      deleted: 1,
    };

    // 実装、PR 前のレビューの読む起動と報告の起動、PR の文の順に、エージェントが答える。主のセッションと、レビューのセッションの ID は、別である。
    const REVIEWED_OUTCOMES = [
      completed({ sessionId: "session-1", totalCostUsd: 1 }),
      completed({
        sessionId: "session-pre",
        totalCostUsd: 0.4,
        durationMs: 10_000,
        structuredOutput: undefined,
      }),
      completed({
        sessionId: "session-pre",
        totalCostUsd: 0.9,
        durationMs: 5000,
        structuredOutput: REVIEW_OUTPUT,
      }),
      completed({ sessionId: "session-1", totalCostUsd: 1.5 }),
    ];

    const ON = {
      settings: { prePrReview: true },
      diff: [CHANGE],
      outcomes: REVIEWED_OUTCOMES,
    } satisfies Options;

    test("asks the agent in the order: implement, read, report, pull request text", async () => {
      const world = setUp(ON);

      await world.start();

      expect(
        world.requests.map((request) => [
          request.launchLabel,
          request.readOnly,
          request.jsonSchema === null ? "text" : "json",
        ]),
      ).toEqual([
        ["implementing", false, "text"],
        ["pre_reviewing", true, "text"],
        ["pre_reviewing", true, "text"],
        ["publishing", false, "text"],
      ]);
    });

    test("starts the review in a new session, not in the main one", async () => {
      const world = setUp(ON);

      await world.start();

      expect(world.requests[1]?.resumeSessionId).toBeNull();
    });

    test("continues the session of the review for the report", async () => {
      const world = setUp(ON);

      await world.start();

      expect(world.requests[2]?.resumeSessionId).toBe("session-pre");
    });

    test("resumes the main session for the text of the pull request", async () => {
      const world = setUp(ON);

      await world.start();

      expect(world.requests[3]?.resumeSessionId).toBe("session-1");
    });

    test("gives the report the same tools to read and no server as the review, and denies its calls", async () => {
      const world = setUp(ON);

      await world.start();

      expect(
        world.requests
          .slice(1, 3)
          .map((request) => [
            request.expected.tools,
            request.expected.mcpServers,
            request.denyToolCalls === true,
          ]),
      ).toEqual([
        [["Read", "Grep", "Glob"], [], false],
        [["Read", "Grep", "Glob"], [], true],
      ]);
    });

    test("keeps the session id of the run as the main session's", async () => {
      const world = setUp(ON);

      await world.start();

      expect(world.latest().sessionId).toBe("session-1");
    });

    test("keeps the session id of the review in its own row", async () => {
      const world = setUp(ON);

      await world.start();

      expect(
        world.runSessions.rows().map((row) => [row.role, row.sessionId]),
      ).toEqual([
        ["claim_check", null],
        ["pre_review", "session-pre"],
      ]);
    });

    test("records the launches of the run, the review among them", async () => {
      const world = setUp(ON);

      await world.start();

      expect(world.runLaunches.rows().map((row) => row.label)).toContain(
        "pre_reviewing",
      );
    });

    test("records the launches under the id of the run", async () => {
      const world = setUp(ON);

      await world.start();

      expect(new Set(world.runLaunches.rows().map((row) => row.runId))).toEqual(
        new Set([RUN.id]),
      );
    });

    test("adds the cost of the review to the cost of the run", async () => {
      const world = setUp(ON);

      await world.start();

      expect(world.latest().costUsd).toBe(1.5 + 0.9);
    });

    test("adds the time of the review to the time of the run", async () => {
      const world = setUp(ON);

      await world.start();

      expect(world.latest().activeMs).toBe(60_000 + 10_000 + 5000 + 60_000);
    });

    test("records the review with its own cost and time", async () => {
      const world = setUp(ON);

      await world.start();

      expect(
        world.prePrReviews
          .rows()
          .map((review) => [
            review.outcome,
            review.headSha,
            review.costUsd,
            review.activeMs,
          ]),
      ).toEqual([["reviewed", SIGNED_COMMIT.sha, 0.9, 15_000]]);
    });

    test("writes the patch into the run folder, from the start commit", async () => {
      const world = setUp(ON);

      await world.start();

      expect(world.cleanups).toContain(
        `patch ${RUNS_DIR}/run-1/pre-pr-review.patch`,
      );
    });

    test("creates the pull request and puts the item in review", async () => {
      const world = setUp(ON);

      await world.start();

      expect(world.statuses).toEqual([["running", "in_review"]]);
    });

    test("creates the same pull request as without the review", async () => {
      const off = setUp();
      const on = setUp(ON);
      await off.start();
      await on.start();

      expect(on.created).toEqual(off.created);
    });

    test("does not review when the setting is off", async () => {
      const world = setUp({ ...ON, settings: { prePrReview: false } });

      await world.start();

      expect(world.requests).toHaveLength(2);
    });

    test("does not review a setup item", async () => {
      const world = setUp({ ...ON, kind: "setup", files: {} });

      await world.start();

      expect(world.prePrReviews.rows()).toEqual([]);
    });

    test("skips an empty diff and records it", async () => {
      const world = setUp({ ...ON, diff: [] });

      await world.start();

      expect(
        world.prePrReviews
          .rows()
          .map((review) => [review.outcome, review.reason]),
      ).toEqual([["skipped", "empty_diff"]]);
    });

    test("skips when the budget left cannot hold the review and the pull request text", async () => {
      const world = setUp({
        ...ON,
        settings: { prePrReview: true, budgetUsd: 3 },
      });

      await world.start();

      expect(
        world.prePrReviews
          .rows()
          .map((review) => [review.outcome, review.reason]),
      ).toEqual([["skipped", "budget_short"]]);
    });

    test("still asks for the pull request text after a skipped review", async () => {
      const world = setUp({
        ...ON,
        settings: { prePrReview: true, budgetUsd: 3 },
      });

      await world.start();

      expect(world.created).toHaveLength(1);
    });

    test("says in the record of the pull request that the review did not run for lack of budget", async () => {
      const world = setUp({
        ...ON,
        settings: { prePrReview: true, budgetUsd: 3 },
      });

      await world.start();

      expect(world.created[0]?.body).toContain(
        "<summary>ファクトリーの記録</summary>\n\nPR 前のレビュー: 行っていません（1回の実行の残りの金額が足りなかったため）\n\n#### 注意が必要な変更",
      );
    });

    test("says in the record of the pull request that the review did not run for lack of time", async () => {
      const world = setUp({
        ...ON,
        settings: { prePrReview: true, timeLimitMinutes: 10 },
      });

      await world.start();

      expect(world.created[0]?.body).toContain(
        "PR 前のレビュー: 行っていません（1回の実行の残りの時間が足りなかったため）",
      );
    });

    test("does not say that the review did not run when it skipped an empty diff", async () => {
      const world = setUp({ ...ON, diff: [] });

      await world.start();

      expect(world.created[0]?.body).not.toContain("PR 前のレビュー");
    });

    test("does not say that the review did not run when the review ran", async () => {
      const world = setUp(ON);

      await world.start();

      expect(world.created[0]?.body).not.toContain("PR 前のレビュー");
    });

    test("opens the pull request of a run that used up its budget in the work, with the stand-in text and the missing review in the record", async () => {
      const world = setUp({
        ...ON,
        settings: { prePrReview: true, budgetUsd: 10 },
        outcomes: [completed({ totalCostUsd: 10 })],
      });

      await world.start();

      expect(
        [
          "金額の上限に達したため、ファクトリーが代わりに置いた文です",
          "PR 前のレビュー: 行っていません（1回の実行の残りの金額が足りなかったため）",
        ].map((line) => world.created[0]?.body.includes(line)),
      ).toEqual([true, true]);
    });

    test("records a review that the agent could not finish, and creates the pull request", async () => {
      const world = setUp({
        ...ON,
        outcomes: [
          completed({ sessionId: "session-1", totalCostUsd: 1 }),
          stopped("error"),
          completed({ sessionId: "session-1", totalCostUsd: 1.5 }),
        ],
      });

      await world.start();

      expect([
        world.prePrReviews.rows().map((review) => review.reason),
        world.created.length,
      ]).toEqual([["agent_error"], 1]);
    });

    test("says in the record of the pull request that the review did not finish, and why", async () => {
      const world = setUp({
        ...ON,
        outcomes: [
          completed({ sessionId: "session-1", totalCostUsd: 1 }),
          stopped("budget_exceeded"),
          completed({ sessionId: "session-1", totalCostUsd: 1.5 }),
        ],
      });

      await world.start();

      expect(world.created[0]?.body).toContain(
        "<summary>ファクトリーの記録</summary>\n\nPR 前のレビュー: 終えられませんでした（レビューの金額の上限に達したため）\n\n#### 注意が必要な変更",
      );
    });

    test("records a review that used up its own budget as budget_cap", async () => {
      const world = setUp({
        ...ON,
        outcomes: [
          completed({ sessionId: "session-1", totalCostUsd: 1 }),
          stopped("budget_exceeded"),
          completed({ sessionId: "session-1", totalCostUsd: 1.5 }),
        ],
      });

      await world.start();

      expect(world.prePrReviews.rows().map((review) => review.reason)).toEqual([
        "budget_cap",
      ]);
    });

    test("limits the review to its cap, in the budget and the time given to the agent", async () => {
      const world = setUp(ON);

      await world.start();

      expect([
        world.requests[1]?.budgetUsd,
        world.requests[1]?.timeoutMs,
      ]).toEqual([4, 600_000]);
    });

    test("pauses the run at the usage limit of the review, without a record", async () => {
      const world = setUp({
        ...ON,
        outcomes: [
          completed({ sessionId: "session-1", totalCostUsd: 1 }),
          stopped("usage_limited", REJECTED),
        ],
      });

      await world.start();

      expect([
        world.latest().result,
        world.latest().pauseReason,
        world.prePrReviews.rows(),
      ]).toEqual(["paused", "usage_limit", []]);
    });

    test("does not review the head again when the run resumes after its record", async () => {
      const world = setUp({
        ...ON,
        run: PUBLISHING,
        prePrReviews: [
          {
            runId: "run-1",
            headSha: SIGNED_COMMIT.sha,
            outcome: "skipped",
            reason: "empty_diff",
            report: null,
            costUsd: 0,
            activeMs: 0,
            outsideReadCount: 0,
            forcedReason: null,
            createdAt: NOW,
          },
        ],
        outcomes: [completed({ sessionId: "session-0", totalCostUsd: 2.5 })],
      });

      await world.start();

      expect(world.requests.map((request) => request.launchLabel)).toEqual([
        "publishing",
      ]);
    });

    test("does not review when it uses a pull request that a previous flow opened", async () => {
      const world = setUp({
        ...ON,
        run: PUBLISHING,
        openPullRequest: OPEN_PR,
      });

      await world.start();

      expect(world.prePrReviews.rows()).toEqual([]);
    });

    describe("the mutation test", () => {
      const MUTATING = {
        ...ON,
        config: { ...CONFIG, mutation: { run: "bun mutate" } },
      } satisfies Options;
      const OUTPUT = "stack trace of the mutation command";
      const EMPTY_LINE =
        "ミューテーションテスト: 変えた行の変異0件、PR 前のレビューに渡した生き残り0件";
      // 本文の、ミューテーションテストの行。
      const lineOf = (body: string | undefined) =>
        body
          ?.split("\n")
          .find((line) => line.startsWith("ミューテーションテスト"));

      test.each([
        [
          "timed_out",
          "コマンドが時間の上限までに終わらなかったため",
          {
            commandResults: {
              "bun mutate": [{ ok: false, output: OUTPUT, timedOut: true }],
            },
          },
        ],
        [
          "no_report",
          "コマンドが報告を書かなかったため",
          {
            commandResults: { "bun mutate": [failedCheck(OUTPUT)] },
            mutationReport: { kind: "missing" },
          },
        ],
        [
          "report_invalid",
          "報告の形が合わなかったため",
          {
            commandResults: { "bun mutate": [failedCheck(OUTPUT)] },
            mutationReport: { kind: "invalid" },
          },
        ],
        [
          "time_short",
          "1回の実行の残りの時間が足りなかったため",
          { settings: { prePrReview: true, timeLimitMinutes: 17 } },
        ],
      ] as const)(
        "reviews, creates the pull request, and leaves the reason in the records: %s",
        async (reason, text, options) => {
          const world = setUp({ ...MUTATING, ...options });

          await world.start();

          const body = world.created[0]?.body;
          expect([
            world.statuses,
            world.prePrReviews.rows().map((review) => review.outcome),
            world.commands.includes("bun mutate"),
            world.mutationTests
              .rows()
              .map((row) => row.state === "finished" && row.reason),
            lineOf(body),
            body?.includes(OUTPUT),
          ]).toEqual([
            [["running", "in_review"]],
            ["reviewed"],
            reason !== "time_short",
            [reason],
            `ミューテーションテスト: 結果なし（${text}）`,
            false,
          ]);
        },
      );

      test("writes that no review ran when the setting is off", async () => {
        const world = setUp({ ...MUTATING, settings: { prePrReview: false } });

        await world.start();

        expect(lineOf(world.created[0]?.body)).toBe(
          "ミューテーションテスト: 結果なし（PR 前のレビューを行わなかったため）",
        );
      });

      test("changes only the line of the record, against a repository without the command", async () => {
        const without = setUp(ON);
        const mutating = setUp(MUTATING);
        await without.start();
        await mutating.start();

        expect([
          without.mutationTests.saved(),
          without.requests.map((request) => request.prompt),
          without.created[0]?.body,
        ]).toEqual([
          [],
          mutating.requests.map((request) => request.prompt),
          mutating.created[0]?.body.replace(`${EMPTY_LINE}\n\n`, ""),
        ]);
      });

      test("writes the line in the record of a pull request that a previous flow opened", async () => {
        const world = setUp({
          ...MUTATING,
          run: PUBLISHING,
          openPullRequest: OPEN_PR,
          mutationTests: [
            {
              runId: "run-1",
              headSha: SIGNED_COMMIT.sha,
              createdAt: NOW,
              state: "finished",
              outcome: "reported",
              reason: null,
              mutantCount: 42,
              handedCount: 7,
            },
          ],
        });

        await world.start();

        expect(lineOf(world.rewritten[0]?.body)).toBe(
          "ミューテーションテスト: 変えた行の変異42件、PR 前のレビューに渡した生き残り7件",
        );
      });
    });

    describe("the fix of the findings", () => {
      const FIXED_COMMIT = {
        sha: "e".repeat(40),
        message: `fix: handle the finding\n\n${TRAILER}`,
      };
      // 実装、レビューの読む起動と報告の起動、指摘を直す起動、答えを書かせる起動、PR の文の順に、エージェントが答える。
      // 直す起動と答えを書かせる起動は、主のセッションを続ける。
      const FIX_OUTCOMES = [
        ...REVIEWED_OUTCOMES.slice(0, 3),
        completed({ sessionId: "session-1", totalCostUsd: 1.4 }),
        completed({
          sessionId: "session-1",
          totalCostUsd: 1.5,
          structuredOutput: FINDING_ANSWERS_OUTPUT,
          resultText: FINDING_ANSWERS_TEXT,
        }),
        completed({ sessionId: "session-1", totalCostUsd: 1.6 }),
      ];
      // 見ていない画面を挙げさせる起動の答え。画面のコードを変えたときだけ起きる。残りはない。
      const LOOKED = completed({ sessionId: "session-1" });
      const FIXING = {
        ...ON,
        outcomes: FIX_OUTCOMES,
        reviewFindings: ["must"],
        descendant: true,
        // 直す前は、検証したコミットだけ。直す起動の後は、直したコミットを足す。
        commits: [[SIGNED_COMMIT], [SIGNED_COMMIT, FIXED_COMMIT]],
        // 画面を変えたかの確かめ、検証、直す前の確かめ、直した後の確かめの順に、先頭を読む。
        branchHeads: [
          SIGNED_COMMIT.sha,
          SIGNED_COMMIT.sha,
          SIGNED_COMMIT.sha,
          FIXED_COMMIT.sha,
        ],
      } satisfies Options;

      test("continues the main session to fix the findings, and to write the answers", async () => {
        const world = setUp(FIXING);

        await world.start();

        expect(
          world.requests.map((request) => [
            request.launchLabel,
            request.resumeSessionId,
          ]),
        ).toEqual([
          ["implementing", null],
          ["pre_reviewing", null],
          ["pre_reviewing", "session-pre"],
          ["fixing_findings", "session-1"],
          ["fixing_findings", "session-1"],
          ["publishing", "session-1"],
        ]);
      });

      test("hands the cap of the stage to the agent that fixes", async () => {
        const world = setUp(FIXING);

        await world.start();

        expect([
          world.requests[3]?.budgetUsd,
          world.requests[3]?.timeoutMs,
        ]).toEqual([4, 15 * 60_000]);
      });

      test("records the fix with the head that it kept", async () => {
        const world = setUp(FIXING);

        await world.start();

        expect(
          world.prePrReviews
            .fixRows()
            .map((fix) => [fix.headSha, fix.state, "fixedHeadSha" in fix]),
        ).toEqual([[SIGNED_COMMIT.sha, "finished", true]]);
      });

      test("writes the fix in the record of the pull request", async () => {
        const world = setUp(FIXING);

        await world.start();

        expect(world.created[0]?.body).toContain(
          "#### PR 前のレビューの指摘\n\n直した1件",
        );
      });

      test("does not fail the run when the findings cannot be fixed", async () => {
        const world = setUp({
          ...FIXING,
          findingAnswers: [
            { finding: 1, status: "declined", reply: "No change needed" },
          ],
          commits: [[SIGNED_COMMIT]],
          branchHeads: [SIGNED_COMMIT.sha],
        });

        await world.start();

        expect(world.statuses).toEqual([["running", "in_review"]]);
      });

      test("puts the branch back to the reviewed commit before it verifies a run that was interrupted during the fix", async () => {
        const world = setUp({
          ...ON,
          run: PUBLISHING,
          reviewFindings: ["must"],
          outcomes: [completed({ sessionId: "session-0", totalCostUsd: 2.5 })],
          prePrReviews: [
            {
              runId: "run-1",
              headSha: SIGNED_COMMIT.sha,
              outcome: "reviewed",
              reason: null,
              report: {
                outcome: "reviewed",
                stopReason: null,
                summary: "s",
                findings: [
                  {
                    path: "src/search.ts",
                    line: 1,
                    label: "must",
                    depth: null,
                    aspect: null,
                    title: "Finding 1",
                    body: "",
                    checked: [],
                  },
                ],
                unverified: [],
                checked: [],
                ciFailed: false,
                aspects: null,
                headSha: SIGNED_COMMIT.sha,
                mode: "read_only",
                executed: false,
                ranPrCode: null,
                previous: null,
                unstructured: false,
                truncated: false,
              },
              costUsd: 1,
              activeMs: 1000,
              outsideReadCount: 0,
              forcedReason: null,
              createdAt: NOW,
            },
          ],
          prePrFixes: [
            {
              runId: "run-1",
              headSha: SIGNED_COMMIT.sha,
              createdAt: NOW,
              state: "started",
            },
          ],
          // 作業のフォルダは、直しのコミットを持つ。
          branchHeads: [FIXED_COMMIT.sha, SIGNED_COMMIT.sha],
          commits: [[SIGNED_COMMIT]],
        });

        await world.start();

        expect(world.restores).toEqual([SIGNED_COMMIT.sha]);
      });

      test("puts the branch back before it verifies a run that was interrupted during the mutation test", async () => {
        const world = setUp({
          run: PUBLISHING,
          mutationTests: [
            {
              runId: "run-1",
              headSha: SIGNED_COMMIT.sha,
              createdAt: NOW,
              state: "started",
            },
          ],
          // 作業のフォルダは、コマンドが作ったコミットを持つ。
          branchHeads: [FIXED_COMMIT.sha, SIGNED_COMMIT.sha],
          commits: [[SIGNED_COMMIT]],
        });

        await world.start();

        expect([world.restores, world.mutationTests.rows()]).toEqual([
          [SIGNED_COMMIT.sha],
          [],
        ]);
      });

      test("runs the mutation command once, before the review, and not after the findings were fixed", async () => {
        const world = setUp({
          ...FIXING,
          config: { ...CONFIG, mutation: { run: "bun mutate" } },
          // 画面を変えたかの確かめ、検証、コマンドを流した後の確かめ、直す前の確かめ、直した後の確かめの順に、先頭を読む。
          branchHeads: [
            SIGNED_COMMIT.sha,
            SIGNED_COMMIT.sha,
            SIGNED_COMMIT.sha,
            SIGNED_COMMIT.sha,
            FIXED_COMMIT.sha,
          ],
        });

        await world.start();

        expect([
          world.commands,
          world.prePrReviews.fixRows().map((fix) => "fixedHeadSha" in fix),
          world.created[0]?.body.includes(
            "\n\nミューテーションテスト: 変えた行の変異0件、PR 前のレビューに渡した生き残り0件。PR 前のレビューの指摘を直す前の結果です\n\n",
          ),
        ]).toEqual([
          // 直した後は、検証だけをもう一度流す。
          [
            "bun install",
            "bun lint",
            "bun test",
            "bun mutate",
            "bun lint",
            "bun test",
          ],
          [true],
          true,
        ]);
      });

      describe("the recording", () => {
        const SCRIPT = "/data/runs/run-1/out/recording-script.ts";
        const VIDEO = "/data/runs/run-1/recording.webm";
        const RECORDING = {
          run: { ...RUN, recording: true },
          config: { ...CONFIG, recording: { run: "bun record" } },
          changes: [fileChange("M", "src/search.tsx")],
          recordingSizes: { [SCRIPT]: 100, [VIDEO]: 1000 },
        } satisfies Options;
        const recordedAs = (headSha: string): RunRecording => ({
          runId: "run-1",
          headSha,
          createdAt: NOW,
          state: "finished",
          outcome: "recorded",
          reason: null,
        });
        // PR の作り方と、実行とタスクの結果。録画の成否で変わってはいけないもの。
        const outcomeOf = (world: ReturnType<typeof setUp>) => ({
          statuses: world.statuses,
          pushes: world.pushes,
          created: world.created,
          result: world.latest().result,
          failureKind: world.latest().failureKind,
          failureDetail: world.latest().failureDetail,
        });

        test("records the head of the pull request once, after the agent wrote the text", async () => {
          const world = setUp(RECORDING);

          await world.start();

          expect([
            world.commands,
            world.commandEnvs,
            world.runRecordings.rows(),
            world.created[0]?.sha,
          ]).toEqual([
            ["bun install", "bun lint", "bun test", "bun record"],
            [
              {
                AFK_RECORDING_SCRIPT: SCRIPT,
                AFK_RECORDING_OUTPUT: "/data/runs/run-1/out/recording.webm",
              },
            ],
            [recordedAs(SIGNED_COMMIT.sha)],
            SIGNED_COMMIT.sha,
          ]);
        });

        test("records the fixed commit when the findings of the review were fixed", async () => {
          const world = setUp({
            ...FIXING,
            ...RECORDING,
            outcomes: [
              ...FIX_OUTCOMES.slice(0, 1),
              LOOKED,
              ...FIX_OUTCOMES.slice(1, 5),
              LOOKED,
              ...FIX_OUTCOMES.slice(5),
            ],
            // 画面を変えたかの確かめ、検証、直す前の確かめ、直した後の確かめ、push の直前の確かめ、録画の後の確かめの順に、先頭を読む。
            // 画面のコードを変えたので、2回の画面の確かめは、先頭を2度ずつ読む。
            branchHeads: [
              SIGNED_COMMIT.sha,
              SIGNED_COMMIT.sha,
              SIGNED_COMMIT.sha,
              SIGNED_COMMIT.sha,
              FIXED_COMMIT.sha,
              FIXED_COMMIT.sha,
              FIXED_COMMIT.sha,
              FIXED_COMMIT.sha,
              FIXED_COMMIT.sha,
            ],
          });

          await world.start();

          expect([
            world.commands.filter((command) => command === "bun record"),
            world.runRecordings.rows(),
            world.created[0]?.sha,
          ]).toEqual([
            ["bun record"],
            [recordedAs(FIXED_COMMIT.sha)],
            FIXED_COMMIT.sha,
          ]);
        });

        test("tells the agent where to write the script only when the run keeps a recording", async () => {
          const on = setUp(RECORDING);
          const off = setUp({ ...RECORDING, run: RUN });
          await on.start();
          await off.start();

          expect([
            on.requests[0]?.prompt,
            off.requests[0]?.prompt,
            off.commands.includes("bun record"),
            off.runRecordings.saved(),
          ]).toEqual([
            implementPrompt(ITEM, () => NONCE, [], SCRIPT),
            implementPrompt(ITEM, () => NONCE),
            false,
            [],
          ]);
        });

        test.each([
          ["no_script", { recordingSizes: {} }],
          [
            "command_failed",
            { commandResults: { "bun record": [failedCheck("boom")] } },
          ],
          [
            "timed_out",
            {
              commandResults: {
                "bun record": [{ ok: false, output: "", timedOut: true }],
              },
            },
          ],
          ["time_short", { slowCommands: { "bun record": 600 * 60_000 } }],
          ["no_video", { recordingSizes: { [SCRIPT]: 100 } }],
          [
            "too_large",
            { recordingSizes: { [SCRIPT]: 100, [VIDEO]: 60 * 1024 * 1024 } },
          ],
        ] as const)(
          "creates the same pull request when nothing was recorded: %s",
          async (reason, options) => {
            const recorded = setUp(RECORDING);
            const world = setUp({ ...RECORDING, ...options });
            await recorded.start();
            await world.start();

            expect([
              world.runRecordings
                .rows()
                .map((row) => row.state === "finished" && row.reason),
              outcomeOf(world),
              world.latest().result,
            ]).toEqual([[reason], outcomeOf(recorded), "succeeded"]);
          },
        );

        test.each([[false], [true]])(
          "pushes the verified commit when the command left a commit, even if the branch cannot be put back (%p)",
          async (restoreThrows) => {
            const recorded = setUp(RECORDING);
            const world = setUp({
              ...RECORDING,
              restoreThrows,
              // 画面を変えたかの確かめ、検証、push の直前の確かめ、録画の後の確かめの順に、先頭を読む。コマンドが、コミットを残した。
              branchHeads: [
                SIGNED_COMMIT.sha,
                SIGNED_COMMIT.sha,
                SIGNED_COMMIT.sha,
                SIGNED_COMMIT.sha,
                FIXED_COMMIT.sha,
              ],
            });
            await recorded.start();
            await world.start();

            expect([world.restores, outcomeOf(world)]).toEqual([
              [SIGNED_COMMIT.sha],
              outcomeOf(recorded),
            ]);
          },
        );

        const INTERRUPTED = {
          ...RECORDING,
          run: { ...PUBLISHING, recording: true },
          recordings: [
            {
              runId: "run-1",
              headSha: SIGNED_COMMIT.sha,
              createdAt: NOW,
              state: "started",
            },
          ],
          commits: [[SIGNED_COMMIT]],
        } satisfies Options;

        test("puts the branch back, and records again, after a stop during the command", async () => {
          const world = setUp({
            ...INTERRUPTED,
            // 作業のフォルダは、コマンドが作ったコミットを持つ。
            branchHeads: [
              FIXED_COMMIT.sha,
              SIGNED_COMMIT.sha,
              SIGNED_COMMIT.sha,
              SIGNED_COMMIT.sha,
            ],
          });

          await world.start();

          expect([
            world.restores,
            world.commands,
            world.runRecordings.rows(),
          ]).toEqual([
            [SIGNED_COMMIT.sha],
            ["bun lint", "bun test", "bun record"],
            [recordedAs(SIGNED_COMMIT.sha)],
          ]);
        });

        test("fails without a pull request when the interrupted branch cannot be put back", async () => {
          const world = setUp({
            ...INTERRUPTED,
            branchHeads: [FIXED_COMMIT.sha],
            restoreThrows: true,
          });

          await world.start();

          expect([
            world.latest().failureKind,
            world.commands,
            world.pushes,
          ]).toEqual(["publish_failed", [], []]);
        });

        test.each([[false], [true]])(
          "does not verify what the command left when a flow stopped after it could not put the branch back (the resumed flow cannot either: %p)",
          async (restoreThrows) => {
            const first = setUp({
              ...RECORDING,
              restoreThrows: true,
              branchHeads: [
                SIGNED_COMMIT.sha,
                SIGNED_COMMIT.sha,
                SIGNED_COMMIT.sha,
                SIGNED_COMMIT.sha,
                FIXED_COMMIT.sha,
              ],
            });
            await first.start();
            // 最初の流れは、push の途中で落ちた。録画の行と、コマンドが作ったコミットが残っている。
            const resumed = setUp({
              ...INTERRUPTED,
              recordings: first.runRecordings.rows(),
              restoreThrows,
              branchHeads: [
                FIXED_COMMIT.sha,
                SIGNED_COMMIT.sha,
                SIGNED_COMMIT.sha,
              ],
            });

            await resumed.start();

            expect([
              resumed.restores,
              resumed.commands,
              resumed.created.map(({ sha }) => sha),
              resumed.latest().failureKind,
            ]).toEqual(
              restoreThrows
                ? [[SIGNED_COMMIT.sha], [], [], "publish_failed"]
                : [
                    [SIGNED_COMMIT.sha],
                    ["bun lint", "bun test"],
                    [SIGNED_COMMIT.sha],
                    undefined,
                  ],
            );
          },
        );

        test("does not record again for a pull request that a previous flow opened", async () => {
          const world = setUp({
            ...INTERRUPTED,
            openPullRequest: OPEN_PR,
            recordings: [
              {
                runId: "run-1",
                headSha: SIGNED_COMMIT.sha,
                createdAt: NOW,
                state: "finished",
                outcome: "recorded",
                reason: null,
              },
            ],
          });

          await world.start();

          expect([world.commands, world.latest().result]).toEqual([
            ["bun lint", "bun test"],
            "succeeded",
          ]);
        });
      });

      describe("the screenshots", () => {
        const SCRIPT = "/data/runs/run-1/out/recording-script.ts";
        const VIDEO = "/data/runs/run-1/recording.webm";
        const RECORDED = {
          AFK_RECORDING_SCRIPT: SCRIPT,
          AFK_RECORDING_OUTPUT: "/data/runs/run-1/out/recording.webm",
        };
        const SHOT = {
          AFK_RECORDING_SCRIPT: SCRIPT,
          AFK_SCREENSHOTS_DIR: "/data/runs/run-1/out/screenshots",
        };
        const RECORDS_ONLY = { ...CONFIG, recording: { run: "bun record" } };
        const SHOOTS = {
          ...CONFIG,
          recording: { run: "bun record", screenshots: true },
        };
        const SHOOTING = {
          config: SHOOTS,
          changes: [fileChange("M", "src/search.tsx")],
          recordingSizes: { [SCRIPT]: 100, [VIDEO]: 1000 },
          screenImages: ["1-wide.png", "1-narrow.png"],
          designs: [
            {
              ...RECORDED_DESIGN,
              details: {
                impact: "The list.",
                sections: [{ kind: "screen", text: "Add a box." }],
              },
              mockup: { outcome: "drawn", reason: null, assumptions: [] },
            },
          ],
        } satisfies Options;
        const baseAt = (headSha: string) => ({
          runId: "run-1",
          headSha,
          mockupRunId: "run-1",
          mockupApproved: false,
          createdAt: NOW,
        });
        const capturedAt = (headSha: string): RunScreenshots => ({
          ...baseAt(headSha),
          state: "finished",
          outcome: "captured",
          reason: null,
          screens: [{ name: "設定", wide: true, narrow: true }],
        });
        // PR の作り方と、実行とタスクの結果。撮影の成否で変わってはいけないもの。
        const outcomeOf = (world: ReturnType<typeof setUp>) => ({
          statuses: world.statuses,
          pushes: world.pushes,
          created: world.created,
          result: world.latest().result,
          failureKind: world.latest().failureKind,
          failureDetail: world.latest().failureDetail,
        });

        test.each([
          ["neither", false, RECORDS_ONLY, []],
          ["only the recording", true, RECORDS_ONLY, [RECORDED]],
          ["only the screenshots", false, SHOOTS, [SHOT]],
          [
            "the recording first, and then both",
            true,
            SHOOTS,
            [RECORDED, SHOT],
          ],
        ] as const)(
          "runs the command for %s",
          async (_case, recording, config, envs) => {
            const world = setUp({
              ...SHOOTING,
              run: { ...RUN, recording },
              config,
            });

            await world.start();

            expect([
              world.commandEnvs,
              world.runRecordings.rows().length,
              world.runScreenshots.rows(),
              world.created[0]?.sha,
            ]).toEqual([
              [...envs],
              recording ? 1 : 0,
              config === SHOOTS ? [capturedAt(SIGNED_COMMIT.sha)] : [],
              SIGNED_COMMIT.sha,
            ]);
          },
        );

        test("tells the agent where to write the screens only when the run captures them", async () => {
          const on = setUp(SHOOTING);
          const off = setUp({ ...SHOOTING, config: RECORDS_ONLY });
          await on.start();
          await off.start();

          expect([on.requests[0]?.prompt, off.requests[0]?.prompt]).toEqual([
            implementPrompt(
              ITEM,
              () => NONCE,
              [],
              undefined,
              undefined,
              SCRIPT,
            ),
            implementPrompt(ITEM, () => NONCE),
          ]);
        });

        describe("posting to the pull request", () => {
          const POSTING = {
            ...SHOOTING,
            run: { ...RUN, recording: true },
            config: {
              ...CONFIG,
              recording: {
                run: "bun record",
                screenshots: true,
                comment: true,
              },
            },
          } satisfies Options;
          const FILES = ["1-wide.png", "1-narrow.png", "recording.webm"];

          test("posts the images and the recording in one comment, and not in the body", async () => {
            const world = setUp(POSTING);

            await world.start();

            expect([
              world.captureComments.map(({ files }) => files),
              world.created[0]?.body.includes("1-wide.png"),
              world.latest().result,
              world.latest().failureDetail,
            ]).toEqual([[FILES], false, "succeeded", undefined]);
          });

          test("keeps the copy of the body before it posts", async () => {
            const world = setUp(POSTING);

            await world.start();

            expect(world.captureComments[0]?.keptBody).toBe(true);
          });

          test("posts nothing when the config does not ask for it", async () => {
            const world = setUp({ ...POSTING, config: SHOOTS });

            await world.start();

            expect([
              world.captureComments,
              world.runScreenshots.rows().length,
            ]).toEqual([[], 1]);
          });

          test("succeeds and tells why when it cannot post", async () => {
            const world = setUp({
              ...POSTING,
              captureAnswer: { ok: false, detail: "no access" },
            });

            await world.start();

            expect([
              world.latest().result,
              world.latest().failureDetail,
            ]).toEqual([
              "succeeded",
              "could not post all of the recording and the screenshots to the pull request: no access",
            ]);
          });
        });

        // PR 前のレビューの指摘を直して、先頭が替わる実行。
        const FIXING_SHOOTING = {
          ...FIXING,
          ...SHOOTING,
          // 設計があると、読み手が2人増え、まとめ役も3回起きる(形の合う答えを返さないので、報告は合わせるだけになる)。
          outcomes: [
            ...FIX_OUTCOMES.slice(0, 1),
            LOOKED,
            ...FIX_OUTCOMES.slice(1, 3),
            ...FIX_OUTCOMES.slice(1, 3),
            ...FIX_OUTCOMES.slice(1, 3),
            ...FIX_OUTCOMES.slice(1, 2),
            ...FIX_OUTCOMES.slice(1, 2),
            ...FIX_OUTCOMES.slice(1, 2),
            ...FIX_OUTCOMES.slice(3, 5),
            LOOKED,
            ...FIX_OUTCOMES.slice(5),
          ],
          // 画面を変えたかの確かめ、検証、直す前の確かめ、直した後の確かめ、push の直前の確かめ、撮影の後の確かめの順に、先頭を読む。
          // 画面のコードを変えたので、2回の画面の確かめは、先頭を2度ずつ読む。
          branchHeads: [
            SIGNED_COMMIT.sha,
            SIGNED_COMMIT.sha,
            SIGNED_COMMIT.sha,
            SIGNED_COMMIT.sha,
            FIXED_COMMIT.sha,
            FIXED_COMMIT.sha,
            FIXED_COMMIT.sha,
            FIXED_COMMIT.sha,
            FIXED_COMMIT.sha,
          ],
        } satisfies Options;

        test("captures the fixed commit when the findings of the review were fixed", async () => {
          const world = setUp(FIXING_SHOOTING);

          await world.start();

          expect([
            world.commandEnvs,
            world.runScreenshots.rows(),
            world.created[0]?.sha,
          ]).toEqual([
            [SHOT],
            [capturedAt(FIXED_COMMIT.sha)],
            FIXED_COMMIT.sha,
          ]);
        });

        test.each([
          ["not_captured", "no_script", { recordingSizes: {} }],
          [
            "partial",
            "command_failed",
            { commandResults: { "bun record": [failedCheck("boom")] } },
          ],
          [
            "partial",
            "timed_out",
            {
              commandResults: {
                "bun record": [{ ok: false, output: "", timedOut: true }],
              },
            },
          ],
          [
            "partial",
            "time_short",
            { slowCommands: { "bun record": 600 * 60_000 } },
          ],
          ["partial", "missing_images", { screenImages: ["1-wide.png"] }],
          ["not_captured", "no_images", { screenImages: [] }],
        ] as const)(
          "creates the same pull request when the result is %s: %s",
          async (outcome, reason, options) => {
            const captured = setUp(SHOOTING);
            const world = setUp({ ...SHOOTING, ...options });
            await captured.start();
            await world.start();

            expect([
              world.runScreenshots.rows(),
              outcomeOf(world),
              world.latest().result,
            ]).toEqual([
              [expect.objectContaining({ outcome, reason })],
              outcomeOf(captured),
              "succeeded",
            ]);
          },
        );

        test.each([[false], [true]])(
          "pushes the verified commit when the command left a commit, even if the branch cannot be put back (%p)",
          async (restoreThrows) => {
            const captured = setUp(SHOOTING);
            const world = setUp({
              ...SHOOTING,
              restoreThrows,
              // 画面を変えたかの確かめ、検証、push の直前の確かめ、撮影の後の確かめの順に、先頭を読む。コマンドが、コミットを残した。
              branchHeads: [
                SIGNED_COMMIT.sha,
                SIGNED_COMMIT.sha,
                SIGNED_COMMIT.sha,
                SIGNED_COMMIT.sha,
                FIXED_COMMIT.sha,
              ],
            });
            await captured.start();
            await world.start();

            expect([world.restores, outcomeOf(world)]).toEqual([
              [SIGNED_COMMIT.sha],
              outcomeOf(captured),
            ]);
          },
        );

        const INTERRUPTED = {
          ...SHOOTING,
          run: PUBLISHING,
          screenshots: [{ ...baseAt(SIGNED_COMMIT.sha), state: "started" }],
          commits: [[SIGNED_COMMIT]],
        } satisfies Options;

        test("puts the branch back, and captures again, after a stop during the command", async () => {
          const world = setUp({
            ...INTERRUPTED,
            // 作業のフォルダは、コマンドが作ったコミットを持つ。
            branchHeads: [
              FIXED_COMMIT.sha,
              SIGNED_COMMIT.sha,
              SIGNED_COMMIT.sha,
              SIGNED_COMMIT.sha,
            ],
          });

          await world.start();

          expect([
            world.restores,
            world.commands,
            world.runScreenshots.rows(),
          ]).toEqual([
            [SIGNED_COMMIT.sha],
            ["bun lint", "bun test", "bun record"],
            [capturedAt(SIGNED_COMMIT.sha)],
          ]);
        });

        test("fails without a pull request when the interrupted branch cannot be put back", async () => {
          const world = setUp({
            ...INTERRUPTED,
            branchHeads: [FIXED_COMMIT.sha],
            restoreThrows: true,
          });

          await world.start();

          expect([
            world.latest().failureKind,
            world.commands,
            world.pushes,
          ]).toEqual(["publish_failed", [], []]);
        });

        test("leaves no images of an older commit when the user stops the run during the recording", async () => {
          const world = setUp({
            ...INTERRUPTED,
            run: { ...PUBLISHING, recording: true },
            // 検証がないので、最初のコマンドは録画である。
            config: { ...SHOOTS, checks: [] },
            screenshots: [capturedAt(FIXED_COMMIT.sha)],
            stopDuring: "command",
          });

          await world.start();

          expect([
            world.commandEnvs,
            world.runRecordings.rows().length,
            world.runScreenshots.rows(),
            world.pushes,
          ]).toEqual([[RECORDED], 1, [], []]);
        });

        test("leaves no images of an older commit when the user stops the run before the review", async () => {
          const world = setUp({
            ...INTERRUPTED,
            screenshots: [capturedAt(FIXED_COMMIT.sha)],
            stopDuring: "leakScan",
          });

          await world.start();

          expect([world.runScreenshots.rows(), world.pushes]).toEqual([[], []]);
        });

        test("leaves no images of the commit before the fix when the user stops the run while the text is written", async () => {
          const world = setUp({
            ...FIXING_SHOOTING,
            screenshots: [capturedAt(SIGNED_COMMIT.sha)],
            stopDuring: "textScan",
          });

          await world.start();

          expect([
            world.requests.at(-1)?.launchLabel,
            world.runScreenshots.rows(),
            world.pushes,
          ]).toEqual(["publishing", [], []]);
        });

        test("does not capture again on the commit that a previous flow captured", async () => {
          const world = setUp({
            ...INTERRUPTED,
            screenshots: [capturedAt(SIGNED_COMMIT.sha)],
          });

          await world.start();

          expect([
            world.commands,
            world.runScreenshots.saved(),
            world.latest().result,
          ]).toEqual([["bun lint", "bun test"], [], "succeeded"]);
        });
      });

      test("does not ask the agent again for the findings of a fix that was interrupted", async () => {
        const world = setUp({
          ...FIXING,
          run: PUBLISHING,
          prePrFixes: [
            {
              runId: "run-1",
              headSha: SIGNED_COMMIT.sha,
              createdAt: NOW,
              state: "finished",
              outcome: "not_fixed",
              reason: "interrupted",
              fixedHeadSha: null,
              findings: [{ status: "unfixed" }],
              costUsd: 0,
              activeMs: 0,
            },
          ],
          prePrReviews: [
            {
              runId: "run-1",
              headSha: SIGNED_COMMIT.sha,
              outcome: "skipped",
              reason: "empty_diff",
              report: null,
              costUsd: 0,
              activeMs: 0,
              outsideReadCount: 0,
              forcedReason: null,
              createdAt: NOW,
            },
          ],
          outcomes: [completed({ sessionId: "session-1", totalCostUsd: 2.5 })],
          commits: [[SIGNED_COMMIT]],
          branchHeads: [SIGNED_COMMIT.sha],
        });

        await world.start();

        expect(world.requests.map((request) => request.launchLabel)).toEqual([
          "publishing",
        ]);
      });
    });
  });

  describe("the requirements stage", () => {
    // 要件の読む起動と、要件の起動の順に、エージェントが答える。主のセッションと、要件のセッションの ID は、別である。
    const REQUIREMENTS_OUTCOMES = [
      completed({
        sessionId: "session-requirements",
        totalCostUsd: 0.2,
        durationMs: 8000,
        structuredOutput: undefined,
      }),
      completed({
        sessionId: "session-requirements",
        totalCostUsd: 0.5,
        durationMs: 2000,
        structuredOutput: REQUIREMENTS_OUTPUT,
      }),
    ];

    // 人が要件を承認した後に始める、実装と PR の文の起動の答え。
    const IMPLEMENT_OUTCOMES = [
      completed({ sessionId: "session-1", totalCostUsd: 1 }),
      completed({ sessionId: "session-1", totalCostUsd: 1.5 }),
    ];

    const FIRST = {
      pattern: "requirements_first",
      outcomes: REQUIREMENTS_OUTCOMES,
    } satisfies Options;

    // 要件を書いて、人が承認した後に再開した実行。
    const APPROVED: RunRequirements = {
      ...RECORDED_REQUIREMENTS,
      approvedAt: NOW,
      approvedDigest: RECORDED_REQUIREMENTS.digest,
      approvedEntry: null,
    };
    const DEFINING: Run = {
      ...RESUMED,
      phase: "defining_requirements",
      sessionId: null,
      costUsd: 0,
      activeMs: 0,
    };
    const AFTER_APPROVAL = {
      run: DEFINING,
      pattern: "requirements_first",
      requirements: [APPROVED],
      outcomes: IMPLEMENT_OUTCOMES,
    } satisfies Options;

    test("writes the phases up to the requirements, and stops there for the gate", async () => {
      const world = setUp(FIRST);

      await world.start();

      expect(world.updates.flatMap((changes) => changes.phase ?? [])).toEqual(
        declaredPhases("requirements_first", ["fixing"]).slice(0, 2),
      );
    });

    test("writes the phases after the requirements when the run resumes after the approval", async () => {
      const world = setUp(AFTER_APPROVAL);

      await world.start();

      expect(world.updates.flatMap((changes) => changes.phase ?? [])).toEqual(
        declaredPhases("requirements_first", ["fixing"]).slice(2),
      );
    });

    // 頼みが、要約の後に渡し直した条件で始まるか。起動の順に並べる。
    const givesConditionsAgain = (world: ReturnType<typeof setUp>) =>
      world.requests.map(({ prompt }) =>
        prompt.startsWith("この会話は、長くなったので"),
      );

    test("gives the conditions again to the fix after a summary, and not to the text that follows", async () => {
      const world = setUp({
        ...AFTER_APPROVAL,
        summaries: 1,
        commandResults: { "bun lint": [failedCheck("lint error"), PASSED] },
        outcomes: [1, 1.5, 2].map((totalCostUsd) =>
          completed({ sessionId: "session-1", totalCostUsd }),
        ),
      });

      await world.start();

      expect(givesConditionsAgain(world)).toEqual([false, true, false]);
    });

    test("gives the approved requirements again to the pull request text after a summary", async () => {
      const world = setUp({ ...AFTER_APPROVAL, summaries: 1 });

      await world.start();

      expect(world.requests.at(-1)?.prompt).toContain(
        APPROVED.acceptanceCriteria.join("\n"),
      );
    });

    test("does not give the conditions again to a run that was not summarised", async () => {
      const world = setUp(AFTER_APPROVAL);

      await world.start();

      expect(givesConditionsAgain(world)).toEqual([false, false]);
    });

    test("asks the agent for the requirements, and for nothing else, before the approval", async () => {
      const world = setUp(FIRST);

      await world.start();

      expect(
        world.requests.map((request) => [
          request.launchLabel,
          request.readOnly,
          request.jsonSchema === null ? "text" : "json",
        ]),
      ).toEqual([
        ["defining_requirements", true, "text"],
        ["defining_requirements", true, "text"],
      ]);
    });

    test("asks for the requirements without tools and in the shape when the product extension has hooks", async () => {
      const world = setUp({
        ...FIRST,
        writtenRecord: [
          {
            kind: "hooks",
            name: "hooks/hooks.json",
            stage: "product",
            sha: "abc",
          },
        ],
      });

      await world.start();

      expect(
        world.requests
          .slice(0, 2)
          .map((request) => [
            request.expected.tools,
            request.jsonSchema,
            request.denyToolCalls,
          ]),
      ).toEqual([
        [["Read", "Grep", "Glob"], null, undefined],
        [[], SCHEMA, undefined],
      ]);
    });

    test("gives the requirements only the tools to read, and the answer the same tools with the calls denied", async () => {
      const world = setUp(FIRST);

      await world.start();

      expect(
        world.requests
          .slice(0, 2)
          .map((request) => [request.expected.tools, request.denyToolCalls]),
      ).toEqual([
        [["Read", "Grep", "Glob"], undefined],
        [["Read", "Grep", "Glob"], true],
      ]);
    });

    test("starts the requirements in a new session, not in the main one", async () => {
      const world = setUp(FIRST);

      await world.start();

      expect(world.requests[0]?.resumeSessionId).toBeNull();
    });

    test("records the requirements of the run with their own cost and time", async () => {
      const world = setUp(FIRST);

      await world.start();

      expect(world.runRequirements.rows().get("run-1")).toEqual({
        ...REQUIREMENTS,
        runId: "run-1",
        digest: "digest of Search the posts by title",
        costUsd: 0.5,
        activeMs: 10_000,
        createdAt: NOW,
        approvedAt: null,
        approvedDigest: null,
        approvedEntry: null,
      });
    });

    test("keeps the session id of the requirements in its own row", async () => {
      const world = setUp(FIRST);

      await world.start();

      expect(
        world.runSessions.rows().map((row) => [row.role, row.sessionId]),
      ).toEqual([["requirements", "session-requirements"]]);
    });

    test("pauses the item and the run for the gate of the requirements", async () => {
      const world = setUp(FIRST);

      await world.start();

      expect([
        world.statuses,
        world.latest().pauseReason,
        world.latest().phase,
      ]).toEqual([
        [["running", "paused"]],
        "requirements_review",
        "defining_requirements",
      ]);
    });

    test("writes the history row for the requirements that were written", async () => {
      const world = setUp(FIRST);

      await world.start();

      expect(world.changes).toMatchObject([
        { actor: "factory", reason: "requirements_written", runId: "run-1" },
      ]);
    });

    test("pauses the run again, without asking the agent, when it resumes without the approval", async () => {
      const world = setUp({
        run: DEFINING,
        pattern: "requirements_first",
        requirements: [RECORDED_REQUIREMENTS],
      });

      await world.start();

      expect([world.requests, world.latest().pauseReason]).toEqual([
        [],
        "requirements_review",
      ]);
    });

    test("hands the approved requirements to the implementation, saying that a person approved them", async () => {
      const world = setUp(AFTER_APPROVAL);

      await world.start();

      expect(world.requests[0]?.prompt).toBe(
        implementPrompt(ITEM, () => NONCE, [
          requirementsPlan({ ...REQUIREMENTS, approved: true }),
        ]),
      );
    });

    test("writes into the record of the pull request that a person approved the requirements", async () => {
      const world = setUp(AFTER_APPROVAL);

      await world.start();

      expect(world.created[0]?.body).toContain(
        "\n\n要件: 実装の前に人が承認\n\n",
      );
    });

    test.each([
      ["MCP", "mcp", "要件: 実装の前に MCP から承認"],
      ["the screen", "screen", "要件: 実装の前に人が承認"],
      ["a phone", "phone", "要件: 実装の前に人が承認"],
    ] as const)(
      "writes into the record where the approval of the requirements came from (%s)",
      async (_case, approvedEntry, line) => {
        const world = setUp({
          ...AFTER_APPROVAL,
          requirements: [{ ...APPROVED, approvedEntry }],
        });

        await world.start();

        expect(world.created[0]?.body).toContain(`\n\n${line}\n\n`);
      },
    );

    test("does not put the text of the requirements into the body of the pull request", async () => {
      const world = setUp(AFTER_APPROVAL);

      await world.start();

      expect(world.created[0]?.body).not.toContain(
        REQUIREMENTS.acceptanceCriteria[0],
      );
    });

    test("creates the pull request and puts the item in review after the approval", async () => {
      const world = setUp(AFTER_APPROVAL);

      await world.start();

      expect(world.statuses).toEqual([["running", "in_review"]]);
    });

    test("fails the run when the agent writes no valid requirements twice", async () => {
      const world = setUp({
        ...FIRST,
        outcomes: [
          completed({ structuredOutput: undefined }),
          completed({ structuredOutput: { nope: 1 } }),
          completed({ structuredOutput: { nope: 2 } }),
        ],
      });

      await world.start();

      expect([
        world.latest().result,
        world.latest().failureKind,
        world.statuses,
      ]).toEqual(["failed", "no_requirements", [["running", "failed"]]]);
    });

    test("fails the run, without pausing at the gate, when the recorded requirements cannot be read back", async () => {
      const world = setUp({ ...FIRST, unreadable: "requirements" });

      await world.start();

      expect([
        world.latest().result,
        world.latest().failureKind,
        world.statuses,
      ]).toEqual(["failed", "no_requirements", [["running", "failed"]]]);
    });

    test("fails the run, and does not wait for input, when the requirements run out of money", async () => {
      const world = setUp({
        ...FIRST,
        outcomes: [stopped("budget_exceeded")],
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().phase,
        world.parks,
      ]).toEqual(["budget_exceeded", "defining_requirements", []]);
    });

    describe("when the settings leave too little for the requirements", () => {
      // 設定の最小の金額(0.5米ドル)は、要件の予備(0.5米ドル)に、要件の分が残らない。
      const SMALL_BUDGET = { ...FIRST, settings: { budgetUsd: 0.5 } };

      test("fails before the preparation, in the phase of the requirements", async () => {
        const world = setUp(SMALL_BUDGET);

        await world.start();

        expect([
          world.latest().failureKind,
          world.syncs,
          world.updates.flatMap((changes) => changes.phase ?? []),
        ]).toEqual(["budget_exceeded", [], ["defining_requirements"]]);
      });
    });

    describe("a run that redoes the requirements", () => {
      // 前の実行 `run-0` の要件は、人が確かめて、書き直させた。この実行 `run-1` が、同じ作業のフォルダで、要件を書き直す。
      const PREVIOUS: RunRequirements = {
        ...RECORDED_REQUIREMENTS,
        runId: "run-0",
      };
      const REDO: GateRedo = {
        runId: "run-1",
        previousRunId: "run-0",
        note: "Include the empty state.",
        entry: null,
        createdAt: NOW,
      };
      const REDOING_SETUP = {
        run: { ...DEFINING, continuesRunId: "run-0" },
        pattern: "requirements_first",
        requirements: [PREVIOUS],
        requirementsRedos: [REDO],
        flows: { "run-1": "run-0" },
        outcomes: REQUIREMENTS_OUTCOMES,
      } satisfies Options;

      test("asks the agent to read, with the previous requirements and the note of the person", async () => {
        const world = setUp(REDOING_SETUP);

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          requirementsPrompt(ITEM, () => NONCE, {
            previous: PREVIOUS,
            notes: [person("Include the empty state.")],
          }),
        );
      });

      test("keeps the previous requirements as they were", async () => {
        const world = setUp(REDOING_SETUP);

        await world.start();

        expect(world.runRequirements.rows().get("run-0")).toEqual(PREVIOUS);
      });

      test("fails when the previous requirements cannot be read", async () => {
        const world = setUp({ ...REDOING_SETUP, requirements: [] });

        await world.start();

        expect(world.latest().failureKind).toBe("no_requirements");
      });

      test("hands the notes of the flow to the implementation with the approved requirements", async () => {
        const world = setUp({
          ...REDOING_SETUP,
          requirements: [
            PREVIOUS,
            {
              ...APPROVED,
              runId: "run-1",
              summary: "Search the posts by title and tag",
              digest: "digest of the second requirements",
              approvedDigest: "digest of the second requirements",
              approvedEntry: null,
            },
          ],
          outcomes: IMPLEMENT_OUTCOMES,
        });

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          implementPrompt(ITEM, () => NONCE, [
            requirementsPlan({
              ...REQUIREMENTS,
              summary: "Search the posts by title and tag",
              approved: true,
              notes: [person("Include the empty state.")],
            }),
          ]),
        );
      });

      test("writes into the record of the pull request the number of redos", async () => {
        const world = setUp({
          ...REDOING_SETUP,
          requirements: [PREVIOUS, { ...APPROVED, runId: "run-1" }],
          outcomes: IMPLEMENT_OUTCOMES,
        });

        await world.start();

        expect(world.created[0]?.body).toContain(
          "要件: 実装の前に人が承認（やり直し1回）",
        );
      });

      test("says in the record of the pull request how many redos came over MCP", async () => {
        const world = setUp({
          ...REDOING_SETUP,
          requirements: [PREVIOUS, { ...APPROVED, runId: "run-1" }],
          requirementsRedos: [{ ...REDO, entry: "mcp" }],
          outcomes: IMPLEMENT_OUTCOMES,
        });

        await world.start();

        expect(world.created[0]?.body).toContain(
          "要件: 実装の前に人が承認（やり直し1回、うち MCP から1回）",
        );
      });
    });

    describe("a continuation run", () => {
      const CONTINUATION: Run = {
        ...RUN,
        attempt: 2,
        startSha: SHA,
        defaultBranch: "main",
        continuesRunId: "run-0",
      };
      const STOP: InputRequest = {
        id: "input-1",
        workItemId: "item-1",
        runId: "run-0",
        failureKind: "checks_failed",
        facts: null,
        factsUnreadable: false,
        brief: null,
        agentMessage: null,
        agentMessageTruncated: false,
        askedAt: NOW,
        note: null,
        answeredAt: NOW,
        answeredEntry: null,
        continuationRunId: "run-1",
        closedAt: null,
      };
      const STOPPED: Run = {
        ...RUN,
        id: "run-0",
        result: "failed",
        failureKind: "checks_failed",
        failureDetail: "check test failed:\n1 fail",
      };

      test("hands the approved requirements of the first run of the chain to the continuation", async () => {
        const world = setUp({
          run: CONTINUATION,
          stop: STOP,
          stoppedRun: STOPPED,
          pattern: "requirements_first",
          requirements: [{ ...APPROVED, runId: "run-0" }],
          flows: { "run-0": "run-0", "run-1": "run-0" },
        });

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          continuationPrompt(
            ITEM,
            {
              failureKind: "checks_failed",
              notes: [],
              askedBy: "screen",
              failedCheck: null,
              facts: null,
            },
            () => NONCE,
            [requirementsPlan({ ...REQUIREMENTS, approved: true })],
          ),
        );
      });

      test("fails when the first run of the chain has no requirements", async () => {
        const world = setUp({
          run: CONTINUATION,
          stop: STOP,
          stoppedRun: STOPPED,
          pattern: "requirements_first",
        });

        await world.start();

        expect(world.latest().failureKind).toBe("no_requirements");
      });
    });
  });

  describe("the design stage", () => {
    // 設計の読む起動と、設計の起動の順に、エージェントが答える。主のセッションと、設計のセッションの ID は、別である。
    const DESIGN_OUTCOMES = [
      completed({
        sessionId: "session-design",
        totalCostUsd: 0.2,
        durationMs: 8000,
        structuredOutput: undefined,
      }),
      completed({
        sessionId: "session-design",
        totalCostUsd: 0.5,
        durationMs: 2000,
        structuredOutput: DESIGN_OUTPUT,
      }),
    ];

    // 人が設計を承認した後に始める、実装と PR の文の起動の答え。
    const IMPLEMENT_OUTCOMES = [
      completed({ sessionId: "session-1", totalCostUsd: 1 }),
      completed({ sessionId: "session-1", totalCostUsd: 1.5 }),
    ];

    const FIRST = {
      pattern: "design_first",
      outcomes: DESIGN_OUTCOMES,
    } satisfies Options;

    // 設計を書いて、人が承認した後に再開した実行。設計の段階で止まっていて、設計の記録に、今の設計の指紋で承認がある。
    const APPROVED_DESIGN: RunDesign = {
      ...RECORDED_DESIGN,
      approvedAt: NOW,
      approvedDigest: RECORDED_DESIGN.digest,
      approvedEntry: null,
    };
    const DESIGNING: Run = {
      ...RESUMED,
      phase: "designing",
      sessionId: null,
      costUsd: 0,
      activeMs: 0,
    };
    const AFTER_APPROVAL = {
      run: DESIGNING,
      pattern: "design_first",
      designs: [APPROVED_DESIGN],
      outcomes: IMPLEMENT_OUTCOMES,
    } satisfies Options;

    // 設計を記録した実行の、設計。
    const designOf = (world: ReturnType<typeof setUp>) =>
      world.runDesigns.rows().get("run-1");

    test("writes the phases up to the design, and stops there for the gate", async () => {
      const world = setUp(FIRST);

      await world.start();

      expect(world.updates.flatMap((changes) => changes.phase ?? [])).toEqual(
        declaredPhases("design_first", ["fixing"]).slice(0, 2),
      );
    });

    test("writes the phases after the design when the run resumes after the approval", async () => {
      const world = setUp(AFTER_APPROVAL);

      await world.start();

      expect(world.updates.flatMap((changes) => changes.phase ?? [])).toEqual(
        declaredPhases("design_first", ["fixing"]).slice(2),
      );
    });

    test("asks the agent for the design, its refutation and its overview, and for nothing else, before the approval", async () => {
      const world = setUp(FIRST);

      await world.start();

      expect(
        world.requests.map((request) => [
          request.launchLabel,
          request.readOnly,
          request.jsonSchema === null ? "text" : "json",
        ]),
      ).toEqual([
        ["designing", true, "text"],
        ["designing", true, "text"],
        ["refuting_design", true, "text"],
        ["refuting_design", true, "text"],
        ["drawing_overview", false, "json"],
      ]);
    });

    test("asks for the design without tools and in the shape when the product extension has hooks", async () => {
      const world = setUp({
        ...FIRST,
        writtenRecord: [
          {
            kind: "hooks",
            name: "hooks/hooks.json",
            stage: "product",
            sha: "abc",
          },
        ],
      });

      await world.start();

      expect(
        world.requests
          .slice(0, 2)
          .map((request) => [
            request.expected.tools,
            request.jsonSchema,
            request.denyToolCalls,
          ]),
      ).toEqual([
        [["Read", "Grep", "Glob"], null, undefined],
        [[], SCHEMA, undefined],
      ]);
    });

    test("asks the agent in the order: implement, pull request text after the approval", async () => {
      const world = setUp(AFTER_APPROVAL);

      await world.start();

      expect(
        world.requests.map((request) => [
          request.launchLabel,
          request.readOnly,
          request.jsonSchema === null ? "text" : "json",
        ]),
      ).toEqual([
        ["implementing", false, "text"],
        ["publishing", false, "text"],
      ]);
    });

    test("gives the design only the tools to read, and the answer the same tools with the calls denied", async () => {
      const world = setUp(FIRST);

      await world.start();

      expect(
        world.requests
          .slice(0, 2)
          .map((request) => [request.expected.tools, request.denyToolCalls]),
      ).toEqual([
        [["Read", "Grep", "Glob"], undefined],
        [["Read", "Grep", "Glob"], true],
      ]);
    });

    test("starts the design in a new session, not in the main one", async () => {
      const world = setUp(FIRST);

      await world.start();

      expect(world.requests[0]?.resumeSessionId).toBeNull();
    });

    test("continues the session of the design for the answer", async () => {
      const world = setUp(FIRST);

      await world.start();

      expect(world.requests[1]?.resumeSessionId).toBe("session-design");
    });

    test("starts the implementation in a new main session", async () => {
      const world = setUp(AFTER_APPROVAL);

      await world.start();

      expect(world.requests[0]?.resumeSessionId).toBeNull();
    });

    test("records the design of the run with its own cost and time", async () => {
      const world = setUp(FIRST);

      await world.start();

      expect(designOf(world)).toEqual({
        ...DESIGN,
        runId: "run-1",
        digest: "digest of Add a search box",
        costUsd: 0.5,
        activeMs: 10_000,
        createdAt: NOW,
        approvedAt: null,
        approvedDigest: null,
        approvedEntry: null,
      });
    });

    test("writes into the record of the pull request that a person approved the design", async () => {
      const world = setUp(AFTER_APPROVAL);

      await world.start();

      expect(world.created[0]?.body).toContain(
        "\n\n設計: 実装の前に人が承認\n\n",
      );
    });

    test.each([
      ["MCP", "mcp", "設計: 実装の前に MCP から承認"],
      ["the screen", "screen", "設計: 実装の前に人が承認"],
      ["a phone", "phone", "設計: 実装の前に人が承認"],
    ] as const)(
      "writes into the record where the approval of the design came from (%s)",
      async (_case, approvedEntry, line) => {
        const world = setUp({
          ...AFTER_APPROVAL,
          designs: [{ ...APPROVED_DESIGN, approvedEntry }],
        });

        await world.start();

        expect(world.created[0]?.body).toContain(`\n\n${line}\n\n`);
      },
    );

    test("does not put the text of the design into the body of the pull request", async () => {
      const world = setUp(AFTER_APPROVAL);

      await world.start();

      expect(world.created[0]?.body).not.toContain(DESIGN.approach);
    });

    test("hands the approved design to the implementation as the plan, saying that a person approved it", async () => {
      const world = setUp(AFTER_APPROVAL);

      await world.start();

      expect(world.requests[0]?.prompt).toBe(
        implementPrompt(ITEM, () => NONCE, [
          designPlan({ ...DESIGN, approved: true }),
        ]),
      );
    });

    test("keeps the session id of the run as the main session's", async () => {
      const world = setUp(AFTER_APPROVAL);

      await world.start();

      expect(world.latest().sessionId).toBe("session-1");
    });

    test("keeps the sessions of the design, of its refutation and of its overview in their own rows", async () => {
      const world = setUp(FIRST);

      await world.start();

      expect(
        world.runSessions.rows().map((row) => [row.role, row.sessionId]),
      ).toEqual([
        ["design", "session-design"],
        ["design_overview", "session-design"],
        ["design_refutation", "session-design"],
      ]);
    });

    test("adds the cost and the time of the design, its refutation and its overview to the run", async () => {
      const world = setUp(FIRST);

      await world.start();

      expect([world.latest().costUsd, world.latest().activeMs]).toEqual([
        1.5,
        8000 + 2000 + 2 * 2000 + 2000,
      ]);
    });

    test("creates the pull request and puts the item in review after the approval", async () => {
      const world = setUp(AFTER_APPROVAL);

      await world.start();

      expect(world.statuses).toEqual([["running", "in_review"]]);
    });

    describe("the gate after the design", () => {
      test("pauses the item and the run after the design is recorded", async () => {
        const world = setUp(FIRST);

        await world.start();

        expect([world.statuses, world.latest().result]).toEqual([
          [["running", "paused"]],
          "paused",
        ]);
      });

      test("records the reason of the pause, and keeps the phase of the design", async () => {
        const world = setUp(FIRST);

        await world.start();

        expect([
          world.latest().pauseReason,
          world.latest().phase,
          world.latest().resumeAt,
        ]).toEqual(["design_review", "designing", null]);
      });

      test("writes the history row for the design that was written", async () => {
        const world = setUp(FIRST);

        await world.start();

        expect(world.changes).toMatchObject([
          { actor: "factory", reason: "design_written", runId: "run-1" },
        ]);
      });

      test("fails the run when the work item moved before the pause for the gate", async () => {
        const world = setUp({ ...FIRST, movedBefore: "paused" });

        await world.start();

        expect(world.latest()).toMatchObject({
          result: "failed",
          failureKind: "agent_error",
          failureDetail: "the work item is not running",
        });
      });

      test("keeps the design that it recorded before it paused", async () => {
        const world = setUp(FIRST);

        await world.start();

        expect(designOf(world)?.approvedAt).toBeNull();
      });

      test("keeps the worktree for the run that waits", async () => {
        const world = setUp(FIRST);

        await world.start();

        expect(world.cleanups).toEqual([]);
      });

      describe("when the run resumes without the approval", () => {
        const UNAPPROVED = {
          run: DESIGNING,
          pattern: "design_first",
          designs: [DRAWN_DESIGN],
        } satisfies Options;

        test("pauses the run again for the same reason", async () => {
          const world = setUp(UNAPPROVED);

          await world.start();

          expect([world.statuses, world.latest().pauseReason]).toEqual([
            [["running", "paused"]],
            "design_review",
          ]);
        });

        test("does not ask the agent, so that the run costs nothing", async () => {
          const world = setUp(UNAPPROVED);

          await world.start();

          expect(world.requests).toEqual([]);
        });

        test("does not write the design again", async () => {
          const world = setUp(UNAPPROVED);

          await world.start();

          expect(designOf(world)).toEqual(DRAWN_DESIGN);
        });

        test("pauses again when the approval was for another text of the design", async () => {
          const world = setUp({
            ...UNAPPROVED,
            designs: [
              {
                ...RECORDED_DESIGN,
                approvedAt: NOW,
                approvedDigest: "digest of another design",
                approvedEntry: null,
              },
            ],
          });

          await world.start();

          expect(world.latest().pauseReason).toBe("design_review");
        });
      });

      test("does not stop the run of the default pattern", async () => {
        const world = setUp();

        await world.start();

        expect(world.statuses).toEqual([["running", "in_review"]]);
      });

      test("does not stop a revision run of an item that starts with a design", async () => {
        const world = setUp({
          run: { ...RESUMED, originRunId: "run-0", phase: "preparing" },
          pattern: "design_first",
        });

        await world.start();

        expect(
          world.requests.map((request) => request.launchLabel),
        ).not.toContain("designing");
      });
    });

    test("does not write a design for the default pattern", async () => {
      const world = setUp();

      await world.start();

      expect([world.requests.length, designOf(world)]).toEqual([2, undefined]);
    });

    test("writes the design of a run that started as design_first after the item was set back to the default", async () => {
      const world = setUp({
        outcomes: DESIGN_OUTCOMES,
        runPattern: "design_first",
      });

      await world.start();

      expect(designOf(world)?.runId).toBe("run-1");
    });

    test("writes no design for a run that started with the default pattern after the item was set to design_first", async () => {
      const world = setUp({ pattern: "design_first", runPattern: null });

      await world.start();

      expect([world.requests.length, designOf(world)]).toEqual([2, undefined]);
    });

    describe("when the settings leave too little for the design", () => {
      // 設定の最小の金額(0.5米ドル)は、設計の予備(0.5米ドル)に、設計の分が残らない。
      const SMALL_BUDGET = { ...FIRST, settings: { budgetUsd: 0.5 } };
      // 設定の最小の時間(5分)も、設計の予備(5分)に、設計の分が残らない。
      const SMALL_TIME = { ...FIRST, settings: { timeLimitMinutes: 5 } };

      test.each([
        ["money", SMALL_BUDGET, "budget_exceeded"],
        ["time", SMALL_TIME, "time_exceeded"],
      ] as const)(
        "fails with the failure of the limit before the preparation when the run keeps too little %s",
        async (_name, options, kind) => {
          const world = setUp(options);

          await world.start();

          expect([world.latest().failureKind, world.syncs]).toEqual([kind, []]);
        },
      );

      test("writes the designing phase before it fails", async () => {
        const world = setUp(SMALL_BUDGET);

        await world.start();

        expect(world.updates.flatMap((changes) => changes.phase ?? [])).toEqual(
          ["designing"],
        );
      });

      test("does not start the agent", async () => {
        const world = setUp(SMALL_BUDGET);

        await world.start();

        expect(world.requests).toEqual([]);
      });

      test("prepares an item of the default pattern as usual", async () => {
        const world = setUp({ settings: { budgetUsd: 0.5 } });

        await world.start();

        expect(world.syncs).toHaveLength(1);
      });
    });

    test("fails the run, without pausing at the gate, when the recorded design cannot be read back", async () => {
      const world = setUp({ ...FIRST, unreadable: "design" });

      await world.start();

      expect([
        world.latest().result,
        world.latest().failureKind,
        world.statuses,
      ]).toEqual(["failed", "no_design", [["running", "failed"]]]);
    });

    test("fails the run when the agent writes no valid design twice", async () => {
      const world = setUp({
        ...FIRST,
        outcomes: [
          completed({ structuredOutput: undefined }),
          completed({ structuredOutput: { nope: 1 } }),
          completed({ structuredOutput: { nope: 2 } }),
        ],
      });

      await world.start();

      expect([
        world.latest().result,
        world.latest().failureKind,
        world.statuses,
      ]).toEqual(["failed", "no_design", [["running", "failed"]]]);
    });

    test("does not start the implementation without a design", async () => {
      const world = setUp({
        ...FIRST,
        outcomes: [
          completed({ structuredOutput: undefined }),
          completed({ structuredOutput: { nope: 1 } }),
          completed({ structuredOutput: { nope: 2 } }),
        ],
      });

      await world.start();

      expect(world.requests.map((request) => request.launchLabel)).toEqual([
        "designing",
        "designing",
        "designing",
      ]);
    });

    test("fails the run, and does not wait for input, when the design is out of money", async () => {
      const world = setUp({
        ...FIRST,
        outcomes: [stopped("budget_exceeded")],
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().phase,
        world.parks,
      ]).toEqual(["budget_exceeded", "designing", []]);
    });

    test("hands the cap that was set for the design to the agent", async () => {
      const world = setUp({
        ...FIRST,
        settings: { designBudgetUsd: 3, designTimeMinutes: 7 },
      });

      await world.start();

      expect([
        world.requests[0]?.budgetUsd,
        world.requests[0]?.timeoutMs,
      ]).toEqual([3, 7 * 60_000]);
    });

    test("keeps the reserve of the run when the cap of the design was raised over it", async () => {
      const world = setUp({
        ...FIRST,
        settings: { budgetUsd: 4, designBudgetUsd: 50 },
      });

      await world.start();

      expect(world.requests[0]?.budgetUsd).toBe(3.5);
    });

    test.each([
      ["the cap of the design", { budgetUsd: 10 }, "stage"],
      ["what the run had left", { budgetUsd: 4 }, "run"],
    ] as const)(
      "records that %s stopped the design",
      async (_name, settings, owner) => {
        const world = setUp({
          ...FIRST,
          settings,
          outcomes: [stopped("budget_exceeded")],
        });

        await world.start();

        expect(world.latest().limitStop).toEqual({
          stage: "design",
          limit: "budget",
          owner,
        });
      },
    );

    test("records that the run is what is too small when the design cannot start", async () => {
      const world = setUp({ ...FIRST, settings: { budgetUsd: 0.5 } });

      await world.start();

      expect(world.latest().limitStop).toEqual({
        stage: "design",
        limit: "budget",
        owner: "run",
      });
    });

    test("fails the run when the agent fails to design", async () => {
      const world = setUp({ ...FIRST, outcomes: [stopped("error")] });

      await world.start();

      expect([world.latest().failureKind, world.parks]).toEqual([
        "agent_error",
        [],
      ]);
    });

    test("pauses the run at the usage limit of the design", async () => {
      const world = setUp({
        ...FIRST,
        outcomes: [stopped("usage_limited", REJECTED)],
      });

      await world.start();

      expect(world.statuses).toEqual([["running", "paused"]]);
    });

    test("writes nothing about the run when it is stopped while it designs", async () => {
      const world = setUp({ ...FIRST, stopDuring: "agent" });

      await world.start();

      expect(world.statuses).toEqual([]);
    });

    describe("when the run resumes", () => {
      test("writes the design again from a new session when none is recorded", async () => {
        const world = setUp({
          run: DESIGNING,
          pattern: "design_first",
          outcomes: DESIGN_OUTCOMES,
        });

        await world.start();

        expect(
          world.requests.map((request) => [
            request.launchLabel,
            request.resumeSessionId,
          ]),
        ).toEqual([
          ["designing", null],
          ["designing", "session-design"],
          ["refuting_design", null],
          ["refuting_design", "session-design"],
          ["drawing_overview", null],
        ]);
      });

      test("does not write the design again when it is recorded and approved", async () => {
        const world = setUp(AFTER_APPROVAL);

        await world.start();

        expect(world.requests.map((request) => request.launchLabel)).toEqual([
          "implementing",
          "publishing",
        ]);
      });

      test("hands the approved design to the implementation", async () => {
        const world = setUp(AFTER_APPROVAL);

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          implementPrompt(ITEM, () => NONCE, [
            designPlan({ ...DESIGN, approved: true }),
          ]),
        );
      });

      test("continues the session of the implementation without a design stage", async () => {
        const world = setUp({ run: RESUMED, pattern: "design_first" });

        await world.start();

        expect(world.requests[0]).toMatchObject({
          resumeSessionId: "session-0",
          prompt: CONTINUE_PROMPT,
        });
      });

      // 設計に門を持たせる前に、人の承認なしで実装まで進んだ実行の記録。承認のない設計の頼みの文を、そのまま使う。
      test("asks for the task with the design, without saying it was approved, when the implementation has no session yet", async () => {
        const world = setUp({
          run: { ...RESUMED, sessionId: null },
          pattern: "design_first",
          designs: [RECORDED_DESIGN],
        });

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          implementPrompt(ITEM, () => NONCE, [designPlan(DESIGN)]),
        );
      });

      test("fails when the implementation has no session and the design is gone", async () => {
        const world = setUp({
          run: { ...RESUMED, sessionId: null },
          pattern: "design_first",
        });

        await world.start();

        expect(world.latest().failureKind).toBe("no_design");
      });
    });

    describe("a run that redoes the design", () => {
      // 前の実行 `run-0` の設計は、人が確かめて、書き直させた。この実行 `run-1` が、同じ作業のフォルダで、設計を書き直す。
      const PREVIOUS: RunDesign = { ...RECORDED_DESIGN, runId: "run-0" };
      const REDO: GateRedo = {
        runId: "run-1",
        previousRunId: "run-0",
        note: "Keep the API as it is.",
        entry: null,
        createdAt: NOW,
      };
      const REDOING: Run = { ...DESIGNING, continuesRunId: "run-0" };
      const REDOING_SETUP = {
        run: REDOING,
        pattern: "design_first",
        designs: [PREVIOUS],
        designRedos: [REDO],
        flows: { "run-1": "run-0" },
        outcomes: DESIGN_OUTCOMES,
      } satisfies Options;
      const SECOND = {
        summary: "Add a search box with a filter",
        approach: "Filter the posts by title and by tag.",
        files: [],
        openQuestions: [],
      };
      const SECOND_APPROVED: RunDesign = {
        ...SECOND,
        runId: "run-1",
        digest: "digest of the second design",
        costUsd: 0.4,
        activeMs: 1000,
        createdAt: NOW,
        approvedAt: NOW,
        approvedDigest: "digest of the second design",
        approvedEntry: null,
      };
      const AFTER_REDO_APPROVAL = {
        ...REDOING_SETUP,
        designs: [PREVIOUS, SECOND_APPROVED],
        outcomes: IMPLEMENT_OUTCOMES,
      } satisfies Options;

      test("asks the agent to read, with the previous design and the note of the person", async () => {
        const world = setUp(REDOING_SETUP);

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          designPrompt(
            ITEM,
            () => NONCE,
            { previous: PREVIOUS, notes: [person("Keep the API as it is.")] },
            undefined,
            undefined,
            METHODS,
          ),
        );
      });

      test("records the design of its own run", async () => {
        const world = setUp(REDOING_SETUP);

        await world.start();

        expect(world.runDesigns.rows().get("run-1")?.summary).toBe(
          "Add a search box",
        );
      });

      test("keeps the previous design as it was", async () => {
        const world = setUp(REDOING_SETUP);

        await world.start();

        expect(world.runDesigns.rows().get("run-0")).toEqual(PREVIOUS);
      });

      test("stops at the gate again", async () => {
        const world = setUp(REDOING_SETUP);

        await world.start();

        expect(world.latest().pauseReason).toBe("design_review");
      });

      test("fails when the previous design cannot be read", async () => {
        const world = setUp({ ...REDOING_SETUP, designs: [] });

        await world.start();

        expect(world.latest().failureKind).toBe("no_design");
      });

      test("hands the approved design of the run to the implementation, not a continuation", async () => {
        const world = setUp(AFTER_REDO_APPROVAL);

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          implementPrompt(ITEM, () => NONCE, [
            designPlan({
              ...SECOND,
              approved: true,
              notes: [person("Keep the API as it is.")],
            }),
          ]),
        );
      });

      // 2回目のやり直し。前の注文も、設計を書き直す実行に渡す。最後が、この実行の注文である。
      test("gives the design session every note of the flow, oldest first", async () => {
        const first: GateRedo = {
          runId: "run-mid",
          previousRunId: "run-0",
          note: "Do not touch the server.",
          entry: null,
          createdAt: new Date(NOW.getTime() - 60_000),
        };
        const middle: RunDesign = { ...PREVIOUS, runId: "run-mid" };
        const world = setUp({
          ...REDOING_SETUP,
          designs: [PREVIOUS, middle],
          designRedos: [first, { ...REDO, previousRunId: "run-mid" }],
          flows: { "run-mid": "run-0", "run-1": "run-0" },
        });

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          designPrompt(
            ITEM,
            () => NONCE,
            {
              previous: middle,
              notes: [
                person("Do not touch the server."),
                person("Keep the API as it is."),
              ],
            },
            undefined,
            undefined,
            METHODS,
          ),
        );
      });

      test("gives the implementation every note of the flow, oldest first", async () => {
        const first: GateRedo = {
          runId: "run-mid",
          previousRunId: "run-0",
          note: "Do not touch the server.",
          entry: null,
          createdAt: new Date(NOW.getTime() - 60_000),
        };
        const world = setUp({
          ...AFTER_REDO_APPROVAL,
          designRedos: [first, REDO],
          flows: { "run-mid": "run-0", "run-1": "run-0" },
        });

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          implementPrompt(ITEM, () => NONCE, [
            designPlan({
              ...SECOND,
              approved: true,
              notes: [
                person("Do not touch the server."),
                person("Keep the API as it is."),
              ],
            }),
          ]),
        );
      });

      test("writes into the record of the pull request that a person approved the design, with the number of redos", async () => {
        const world = setUp(AFTER_REDO_APPROVAL);

        await world.start();

        expect(world.created[0]?.body).toContain(
          "設計: 実装の前に人が承認（やり直し1回）",
        );
      });

      test("says in the record of the pull request how many redos of the design came over MCP", async () => {
        const world = setUp({
          ...AFTER_REDO_APPROVAL,
          designRedos: [{ ...REDO, entry: "mcp" }],
        });

        await world.start();

        expect(world.created[0]?.body).toContain(
          "設計: 実装の前に人が承認（やり直し1回、うち MCP から1回）",
        );
      });

      test("does not write a design again after the approval", async () => {
        const world = setUp(AFTER_REDO_APPROVAL);

        await world.start();

        expect(world.requests.filter((request) => request.readOnly)).toEqual(
          [],
        );
      });
    });

    describe("a continuation run", () => {
      const CONTINUATION: Run = {
        ...RUN,
        attempt: 2,
        startSha: SHA,
        defaultBranch: "main",
        continuesRunId: "run-0",
      };
      const STOP: InputRequest = {
        id: "input-1",
        workItemId: "item-1",
        runId: "run-0",
        failureKind: "checks_failed",
        facts: null,
        factsUnreadable: false,
        brief: null,
        agentMessage: null,
        agentMessageTruncated: false,
        askedAt: NOW,
        note: null,
        answeredAt: NOW,
        answeredEntry: null,
        continuationRunId: "run-1",
        closedAt: null,
      };
      const STOPPED: Run = {
        ...RUN,
        id: "run-0",
        result: "failed",
        failureKind: "checks_failed",
        failureDetail: "check test failed:\n1 fail",
      };
      const WITH_STOP = {
        run: CONTINUATION,
        stop: STOP,
        stoppedRun: STOPPED,
        pattern: "design_first",
      } satisfies Options;

      test("hands the method of the implementation to the continuation", async () => {
        const world = setUp({
          ...WITH_STOP,
          repositoryStage: {
            ...REPOSITORY_STAGE,
            methods: [{ name: "afk-implement.md", content: "our way" }],
          },
          designs: [{ ...RECORDED_DESIGN, runId: "run-0" }],
        });

        await world.start();

        expect(world.requests[0]?.prompt).toContain(
          "<method>\nour way\n</method>",
        );
      });

      test("hands the design of the first run of the chain to the continuation", async () => {
        const world = setUp({
          ...WITH_STOP,
          designs: [{ ...RECORDED_DESIGN, runId: "run-0" }],
        });

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          continuationPrompt(
            ITEM,
            {
              failureKind: "checks_failed",
              notes: [],
              askedBy: "screen",
              failedCheck: null,
              facts: null,
            },
            () => NONCE,
            [designPlan(DESIGN)],
          ),
        );
      });

      // 設計が決まっていない点を残すと、実装のセッションが、人に問いを書いて止まることがある。人が答えて「続ける」を押した後の頼みにも、設計を渡す。
      test("hands the design to the continuation after the agent stopped to ask a question and a person answered", async () => {
        const world = setUp({
          ...WITH_STOP,
          stop: { ...STOP, failureKind: "no_commits", note: "Use option B." },
          stoppedRun: { ...STOPPED, failureKind: "no_commits" },
          designs: [{ ...RECORDED_DESIGN, runId: "run-0" }],
        });

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          continuationPrompt(
            ITEM,
            {
              failureKind: "no_commits",
              notes: [{ note: "Use option B.", entry: "screen" }],
              askedBy: "screen",
              failedCheck: null,
              facts: null,
            },
            () => NONCE,
            [designPlan(DESIGN)],
          ),
        );
      });

      test("hands the notes of the flow to the continuation, with the design that was written for them", async () => {
        const world = setUp({
          ...WITH_STOP,
          designs: [
            { ...RECORDED_DESIGN, runId: "run-0" },
            {
              ...RECORDED_DESIGN,
              runId: "run-redo",
              summary: "The redone design",
            },
          ],
          designRedos: [
            {
              runId: "run-redo",
              previousRunId: "run-0",
              note: "Keep the API as it is.",
              entry: null,
              createdAt: NOW,
            },
          ],
          flows: { "run-redo": "run-0" },
        });

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          continuationPrompt(
            ITEM,
            {
              failureKind: "checks_failed",
              notes: [],
              askedBy: "screen",
              failedCheck: null,
              facts: null,
            },
            () => NONCE,
            [
              designPlan({
                ...DESIGN,
                summary: "The redone design",
                notes: [person("Keep the API as it is.")],
              }),
            ],
          ),
        );
      });

      // 設計をやり直した流れでは、人が承認したのは、やり直しの設計である。続きの実行は、最初の実行の設計でなく、それを引き継ぐ。
      test("hands the newest design of the flow, written by a redo, to the continuation", async () => {
        const world = setUp({
          ...WITH_STOP,
          designs: [
            { ...RECORDED_DESIGN, runId: "run-0" },
            {
              ...RECORDED_DESIGN,
              runId: "run-redo",
              summary: "The redone design",
            },
          ],
          flows: { "run-redo": "run-0" },
        });

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          continuationPrompt(
            ITEM,
            {
              failureKind: "checks_failed",
              notes: [],
              askedBy: "screen",
              failedCheck: null,
              facts: null,
            },
            () => NONCE,
            [designPlan({ ...DESIGN, summary: "The redone design" })],
          ),
        );
      });

      test("does not write a design again", async () => {
        const world = setUp({
          ...WITH_STOP,
          designs: [{ ...RECORDED_DESIGN, runId: "run-0" }],
        });

        await world.start();

        expect(world.requests.filter((request) => request.readOnly)).toEqual(
          [],
        );
      });

      test("fails when the first run of the chain has no design", async () => {
        const world = setUp(WITH_STOP);

        await world.start();

        expect(world.latest().failureKind).toBe("no_design");
      });
    });
  });

  describe("the requirements and the design stages in one run", () => {
    const BOTH = "requirements_design_first";
    const REQUIREMENTS_OUTCOMES = [
      completed({
        sessionId: "session-requirements",
        structuredOutput: undefined,
      }),
      completed({
        sessionId: "session-requirements",
        totalCostUsd: 0.5,
        structuredOutput: REQUIREMENTS_OUTPUT,
      }),
    ];
    const DESIGN_OUTCOMES = [
      completed({
        sessionId: "session-design",
        totalCostUsd: 0.2,
        structuredOutput: undefined,
      }),
      completed({
        sessionId: "session-design",
        structuredOutput: DESIGN_OUTPUT,
      }),
    ];
    const IMPLEMENT_OUTCOMES = [
      completed({ sessionId: "session-1", totalCostUsd: 1 }),
      completed({ sessionId: "session-1", totalCostUsd: 1.5 }),
    ];
    const APPROVED_REQUIREMENTS: RunRequirements = {
      ...RECORDED_REQUIREMENTS,
      approvedAt: NOW,
      approvedDigest: RECORDED_REQUIREMENTS.digest,
      approvedEntry: null,
    };
    const APPROVED_DESIGN: RunDesign = {
      ...RECORDED_DESIGN,
      approvedAt: NOW,
      approvedDigest: RECORDED_DESIGN.digest,
      approvedEntry: null,
    };
    // 要件の段階で止まって、人が承認した後に再開した実行と、設計の段階で止まって、人が承認した後に再開した実行。
    const DEFINING: Run = {
      ...RESUMED,
      phase: "defining_requirements",
      sessionId: null,
      costUsd: 0,
      activeMs: 0,
    };
    const DESIGNING: Run = { ...DEFINING, phase: "designing" };
    const FIRST = {
      pattern: BOTH,
      outcomes: REQUIREMENTS_OUTCOMES,
    } satisfies Options;
    const AFTER_REQUIREMENTS = {
      run: DEFINING,
      pattern: BOTH,
      requirements: [APPROVED_REQUIREMENTS],
      outcomes: DESIGN_OUTCOMES,
    } satisfies Options;
    const AFTER_BOTH = {
      run: DESIGNING,
      pattern: BOTH,
      requirements: [APPROVED_REQUIREMENTS],
      designs: [APPROVED_DESIGN],
      outcomes: IMPLEMENT_OUTCOMES,
    } satisfies Options;

    test("writes the requirements first, and stops at the gate of the requirements", async () => {
      const world = setUp(FIRST);

      await world.start();

      expect([
        world.latest().pauseReason,
        world.latest().phase,
        world.runDesigns.rows().size,
      ]).toEqual(["requirements_review", "defining_requirements", 0]);
    });

    test("goes on to the design in the same run after the requirements were approved", async () => {
      const world = setUp(AFTER_REQUIREMENTS);

      await world.start();

      expect([
        world.latest().pauseReason,
        world.latest().phase,
        world.runDesigns.rows().get("run-1")?.summary,
      ]).toEqual(["design_review", "designing", "Add a search box"]);
    });

    test("hands the approved requirements to the design session", async () => {
      const world = setUp(AFTER_REQUIREMENTS);

      await world.start();

      expect(world.requests[0]?.prompt).toBe(
        designPrompt(
          ITEM,
          () => NONCE,
          undefined,
          requirementsForDesign({ ...REQUIREMENTS, approved: true }),
          SPLIT_CONTEXT,
          METHODS,
        ),
      );
    });

    test("does not write the requirements again", async () => {
      const world = setUp(AFTER_REQUIREMENTS);

      await world.start();

      expect(world.runRequirements.rows().get("run-1")).toEqual(
        APPROVED_REQUIREMENTS,
      );
    });

    test("writes the history row for the design that was written", async () => {
      const world = setUp(AFTER_REQUIREMENTS);

      await world.start();

      expect(world.changes).toMatchObject([
        { actor: "factory", reason: "design_written", runId: "run-1" },
      ]);
    });

    test("writes and refutes only the design when the run stopped in the design stage and resumes", async () => {
      const world = setUp({ ...AFTER_REQUIREMENTS, run: DESIGNING });

      await world.start();

      expect(world.requests.map((request) => request.launchLabel)).toEqual([
        "designing",
        "designing",
        "refuting_design",
        "refuting_design",
        "drawing_overview",
      ]);
    });

    test("pauses again, without asking the agent, when it resumes at the design without the approval", async () => {
      const world = setUp({
        ...AFTER_BOTH,
        designs: [DRAWN_DESIGN],
      });

      await world.start();

      expect([world.requests, world.latest().pauseReason]).toEqual([
        [],
        "design_review",
      ]);
    });

    test("hands both approved documents to the implementation, the requirements first", async () => {
      const world = setUp(AFTER_BOTH);

      await world.start();

      expect(world.requests[0]?.prompt).toBe(
        implementPrompt(ITEM, () => NONCE, [
          requirementsPlan({ ...REQUIREMENTS, approved: true }),
          designPlan({ ...DESIGN, approved: true }),
        ]),
      );
    });

    test("writes the phases of the pattern in order across the two gates", async () => {
      const world = setUp(AFTER_BOTH);

      await world.start();

      expect(world.updates.flatMap((changes) => changes.phase ?? [])).toEqual(
        declaredPhases(BOTH, ["fixing"]).slice(3),
      );
    });

    test("writes both lines into the record of the pull request, the requirements first", async () => {
      const world = setUp(AFTER_BOTH);

      await world.start();

      expect(world.created[0]?.body).toContain(
        "要件: 実装の前に人が承認\n\n設計: 実装の前に人が承認",
      );
    });

    describe("when the factory chose the pattern", () => {
      // 準備から実装まで、門で止まらずに進む起動の並び。
      const WHOLE = {
        pattern: BOTH,
        patternChosenBy: "factory",
        outcomes: [
          ...REQUIREMENTS_OUTCOMES,
          ...DESIGN_OUTCOMES,
          ...IMPLEMENT_OUTCOMES,
        ],
      } satisfies Options;
      // 設計を記録した後に止まって、再開した実行。設計は書き直さず、門だけを決める。
      const DESIGNED = {
        run: DESIGNING,
        pattern: BOTH,
        patternChosenBy: "factory",
        requirements: [RECORDED_REQUIREMENTS],
        designs: [RECORDED_DESIGN],
        outcomes: IMPLEMENT_OUTCOMES,
      } satisfies Options;
      const SPLIT = {
        children: ["Add the box", "Filter the list"].map((title, index) => ({
          title,
          description: title,
          criteria: [index + 1],
          order: index + 1,
          dependsOn: [],
        })),
        noSplitReason: "",
      };
      const NOTE_OF_REDO: GateRedo = {
        runId: "run-1",
        previousRunId: "run-0",
        note: "Include the empty state.",
        entry: null,
        createdAt: NOW,
      };
      const REDONE = {
        run: { ...DESIGNING, continuesRunId: "run-0" },
        flows: { "run-1": "run-0" },
      } satisfies Options;

      test("goes on to the pull request without stopping at any gate", async () => {
        const world = setUp(WHOLE);

        await world.start();

        expect([world.latest().result, world.created.length]).toEqual([
          "succeeded",
          1,
        ]);
      });

      test("leaves both documents without an approval", async () => {
        const world = setUp(WHOLE);

        await world.start();

        expect([
          world.runRequirements.rows().get("run-1")?.approvedDigest,
          world.runDesigns.rows().get("run-1")?.approvedDigest,
        ]).toEqual([null, null]);
      });

      test("hands the requirements and the design to the implementation as not approved", async () => {
        const world = setUp(DESIGNED);

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          implementPrompt(ITEM, () => NONCE, [
            requirementsPlan({ ...REQUIREMENTS, approved: false }),
            designPlan({ ...DESIGN, approved: false }),
          ]),
        );
      });

      test.each<[string, Options]>([
        [
          "the design proposes children",
          { designs: [{ ...RECORDED_DESIGN, split: SPLIT }] },
        ],
        [
          "the requirements leave a point open",
          {
            requirements: [
              { ...RECORDED_REQUIREMENTS, openQuestions: ["Which order?"] },
            ],
          },
        ],
        [
          "the design leaves a point open",
          {
            designs: [
              { ...RECORDED_DESIGN, openQuestions: ["Which component?"] },
            ],
          },
        ],
        [
          "a human asked to redo the requirements",
          { ...REDONE, requirementsRedos: [NOTE_OF_REDO] },
        ],
        [
          "a human asked to redo the design",
          { ...REDONE, designRedos: [NOTE_OF_REDO] },
        ],
      ])("stops once after the design when %s", async (_case, options) => {
        const world = setUp({ ...DESIGNED, ...options });

        await world.start();

        expect([
          world.latest().pauseReason,
          world.requests.map((request) => request.launchLabel),
        ]).toEqual(["design_review", ["drawing_overview"]]);
      });

      test("goes on to the design without stopping after requirements with a point open", async () => {
        const world = setUp({
          ...DESIGNED,
          run: DEFINING,
          requirements: [
            { ...RECORDED_REQUIREMENTS, openQuestions: ["Which order?"] },
          ],
          designs: [],
          outcomes: DESIGN_OUTCOMES,
        });

        await world.start();

        expect(world.latest().pauseReason).toBe("design_review");
      });

      test("stops at the gate of the requirements when the human chose the same pattern", async () => {
        const world = setUp({
          ...FIRST,
          patternChosenBy: "human",
        });

        await world.start();

        expect(world.latest().pauseReason).toBe("requirements_review");
      });

      test("still stops after the requirements of a pattern with one document", async () => {
        const world = setUp({
          pattern: "requirements_first",
          patternChosenBy: "factory",
          outcomes: REQUIREMENTS_OUTCOMES,
        });

        await world.start();

        expect(world.latest().pauseReason).toBe("requirements_review");
      });
    });

    describe("when the settings cover the reserve of one document only", () => {
      test("fails before the preparation, in the phase of the requirements", async () => {
        const world = setUp({ ...FIRST, settings: { budgetUsd: 1 } });

        await world.start();

        expect([
          world.latest().failureKind,
          world.syncs,
          world.updates.flatMap((changes) => changes.phase ?? []),
        ]).toEqual(["budget_exceeded", [], ["defining_requirements"]]);
      });

      test("lets a run through for a pattern with one document at the same budget", async () => {
        const world = setUp({
          pattern: "requirements_first",
          outcomes: [
            completed({ totalCostUsd: 0.1, structuredOutput: undefined }),
            completed({
              totalCostUsd: 0.1,
              structuredOutput: REQUIREMENTS_OUTPUT,
            }),
          ],
          settings: { budgetUsd: 1 },
        });

        await world.start();

        expect(world.latest().pauseReason).toBe("requirements_review");
      });
    });

    describe("a run that redoes the requirements", () => {
      const PREVIOUS: RunRequirements = {
        ...RECORDED_REQUIREMENTS,
        runId: "run-0",
      };
      const REDO: GateRedo = {
        runId: "run-1",
        previousRunId: "run-0",
        note: "Include the empty state.",
        entry: null,
        createdAt: NOW,
      };
      const REDOING = {
        run: { ...DEFINING, continuesRunId: "run-0" },
        pattern: BOTH,
        requirements: [PREVIOUS],
        requirementsRedos: [REDO],
        flows: { "run-1": "run-0" },
        outcomes: REQUIREMENTS_OUTCOMES,
      } satisfies Options;

      test("writes the requirements again, with the previous ones and the note", async () => {
        const world = setUp(REDOING);

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          requirementsPrompt(ITEM, () => NONCE, {
            previous: PREVIOUS,
            notes: [person("Include the empty state.")],
          }),
        );
      });

      test("stops at the gate of the requirements again", async () => {
        const world = setUp(REDOING);

        await world.start();

        expect(world.latest().pauseReason).toBe("requirements_review");
      });

      test("goes on to write the design after the approval of the new requirements", async () => {
        const world = setUp({
          ...REDOING,
          requirements: [
            PREVIOUS,
            { ...APPROVED_REQUIREMENTS, runId: "run-1" },
          ],
          outcomes: DESIGN_OUTCOMES,
        });

        await world.start();

        expect(world.latest().pauseReason).toBe("design_review");
      });

      test("hands the note of the redo to the design session with the approved requirements", async () => {
        const world = setUp({
          ...REDOING,
          requirements: [
            PREVIOUS,
            { ...APPROVED_REQUIREMENTS, runId: "run-1" },
          ],
          outcomes: DESIGN_OUTCOMES,
        });

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          designPrompt(
            ITEM,
            () => NONCE,
            undefined,
            requirementsForDesign({
              ...REQUIREMENTS,
              approved: true,
              notes: [person("Include the empty state.")],
            }),
            SPLIT_CONTEXT,
            METHODS,
          ),
        );
      });
    });

    describe("a run that redoes the requirements after the design was redone", () => {
      // 前の実行 `run-2` は、設計だけを書き直した実行で、要件を持たない。要件は、流れの最初の実行 `run-0` のものである。
      // 人が、`run-2` の設計の門で、要件のやり直しを頼んだ。この実行 `run-1` が、要件と設計を書き直す。
      const OF_FLOW: RunRequirements = {
        ...APPROVED_REQUIREMENTS,
        runId: "run-0",
      };
      const REDO: GateRedo = {
        runId: "run-1",
        previousRunId: "run-2",
        note: "Name the file docs/how-to-use.md.",
        entry: null,
        createdAt: NOW,
      };
      const REDOING = {
        run: { ...DEFINING, continuesRunId: "run-0" },
        pattern: BOTH,
        requirements: [OF_FLOW],
        requirementsRedos: [REDO],
        flows: { "run-0": "run-0", "run-1": "run-0", "run-2": "run-0" },
        outcomes: REQUIREMENTS_OUTCOMES,
      } satisfies Options;

      test("writes the requirements again from the newest requirements of the flow", async () => {
        const world = setUp(REDOING);

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          requirementsPrompt(ITEM, () => NONCE, {
            previous: OF_FLOW,
            notes: [person("Name the file docs/how-to-use.md.")],
          }),
        );
      });
    });

    describe("a continuation run after the requirements were redone", () => {
      // 要件のやり直しの実行 `run-2` が、新しい要件を書いた後、設計を書く前に失敗した。人の答えで、この実行 `run-1` が続ける。
      // 流れの設計 `run-0` は、古い要件に合わせて書かれたものである。
      const EARLIER = new Date(NOW.getTime() - 60_000);
      const OLD_REQUIREMENTS: RunRequirements = {
        ...APPROVED_REQUIREMENTS,
        runId: "run-0",
        createdAt: EARLIER,
      };
      const NEW_REQUIREMENTS: RunRequirements = {
        ...APPROVED_REQUIREMENTS,
        runId: "run-2",
        summary: "Search the posts by title and tag",
        createdAt: NOW,
      };
      const OLD_DESIGN: RunDesign = {
        ...APPROVED_DESIGN,
        runId: "run-0",
        createdAt: EARLIER,
      };
      const CONTINUING = {
        run: {
          ...RUN,
          attempt: 3,
          startSha: SHA,
          defaultBranch: "main",
          continuesRunId: "run-0",
        },
        stop: {
          id: "input-1",
          workItemId: "item-1",
          runId: "run-2",
          failureKind: "checks_failed",
          facts: null,
          factsUnreadable: false,
          brief: null,
          agentMessage: null,
          agentMessageTruncated: false,
          askedAt: NOW,
          note: null,
          answeredAt: NOW,
          answeredEntry: null,
          continuationRunId: "run-1",
          closedAt: null,
        },
        stoppedRun: {
          ...RUN,
          id: "run-2",
          result: "failed",
          failureKind: "checks_failed",
          failureDetail: "check test failed:\n1 fail",
        },
        pattern: BOTH,
        flows: { "run-0": "run-0", "run-1": "run-0", "run-2": "run-0" },
        // 新旧は、実行の回で決める。`run-0` が最初の実行、`run-2` が要件のやり直しの実行である。
        attempts: { "run-0": 1, "run-2": 2, "run-1": 3 },
        requirements: [OLD_REQUIREMENTS, NEW_REQUIREMENTS],
      } satisfies Options;

      test("does not hand the design written for the old requirements to the implementation", async () => {
        const world = setUp({ ...CONTINUING, designs: [OLD_DESIGN] });

        await world.start();

        expect(world.latest().failureKind).toBe("no_design");
      });

      test("hands the design to the implementation when it was written by the run that wrote the newest requirements", async () => {
        const world = setUp({
          ...CONTINUING,
          designs: [{ ...OLD_DESIGN, runId: "run-2" }],
        });

        await world.start();

        expect(world.latest().failureKind).not.toBe("no_design");
      });
    });

    describe("the notes for the design after the requirements were redone", () => {
      // 流れの実行は、`run-0` が1回目、`run-1` が2回目で、`run-1` が今の要件を書いた。
      const FLOW = {
        flows: { "run-0": "run-1" },
        attempts: { "run-0": 1, "run-1": 2 },
      };
      const NOTE = (runId: string): GateRedo => ({
        runId,
        previousRunId: "run-x",
        note: "Name the file docs/usage.md.",
        entry: null,
        createdAt: NOW,
      });
      const IMPLEMENTING = (notes?: readonly RedoNote[]) =>
        implementPrompt(ITEM, () => NONCE, [
          requirementsPlan({ ...REQUIREMENTS, approved: true }),
          designPlan({
            ...DESIGN,
            approved: true,
            ...(notes === undefined ? {} : { notes }),
          }),
        ]);

      test("leaves out the note that was asked for the old requirements", async () => {
        const world = setUp({
          ...AFTER_BOTH,
          ...FLOW,
          designRedos: [NOTE("run-0")],
        });

        await world.start();

        expect(world.requests[0]?.prompt).toBe(IMPLEMENTING());
      });

      test("keeps the note that was asked for the newest requirements", async () => {
        const world = setUp({
          ...AFTER_BOTH,
          ...FLOW,
          designRedos: [NOTE("run-1")],
        });

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          IMPLEMENTING([person("Name the file docs/usage.md.")]),
        );
      });
    });

    // 同じ実行が、要件と設計を書いた。この実行が書いた設計は、記録した時刻が要件より早くても、今の設計である。
    // 古い要件に合わせた設計は、別の実行が書いたものなので、実行の回で見分ける(`findCurrentDesignOfFlow` の試験にある)。
    describe("the record of the pull request when the clock stepped back", () => {
      test("says that a person approved the design that the run wrote, though its time is earlier than the requirements", async () => {
        const world = setUp({
          ...AFTER_BOTH,
          designs: [
            {
              ...APPROVED_DESIGN,
              createdAt: new Date(NOW.getTime() - 60_000),
            },
          ],
        });

        await world.start();

        expect(world.created[0]?.body).toContain("設計: 実装の前に人が承認");
      });
    });

    describe("a run that redoes the design", () => {
      // 前の実行 `run-0` が、要件と設計を書いた。要件は人が承認し、設計は書き直させた。この実行 `run-1` が、設計だけを書き直す。
      const REQUIREMENTS_OF_FLOW: RunRequirements = {
        ...APPROVED_REQUIREMENTS,
        runId: "run-0",
      };
      const PREVIOUS: RunDesign = { ...RECORDED_DESIGN, runId: "run-0" };
      const REDO: GateRedo = {
        runId: "run-1",
        previousRunId: "run-0",
        note: "Keep the API as it is.",
        entry: null,
        createdAt: NOW,
      };
      const REDOING = {
        run: { ...DESIGNING, continuesRunId: "run-0" },
        pattern: BOTH,
        requirements: [REQUIREMENTS_OF_FLOW],
        designs: [PREVIOUS],
        designRedos: [REDO],
        flows: { "run-0": "run-0", "run-1": "run-0" },
        outcomes: DESIGN_OUTCOMES,
      } satisfies Options;
      const SECOND_APPROVED: RunDesign = {
        ...RECORDED_DESIGN,
        runId: "run-1",
        approvedAt: NOW,
        approvedDigest: RECORDED_DESIGN.digest,
        approvedEntry: null,
      };

      test("writes the design again with the requirements of the flow, the previous design and the note", async () => {
        const world = setUp(REDOING);

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          designPrompt(
            ITEM,
            () => NONCE,
            { previous: PREVIOUS, notes: [person("Keep the API as it is.")] },
            requirementsForDesign({ ...REQUIREMENTS, approved: true }),
            SPLIT_CONTEXT,
            METHODS,
          ),
        );
      });

      test("does not write the requirements again", async () => {
        const world = setUp(REDOING);

        await world.start();

        expect([...world.runRequirements.rows().keys()]).toEqual(["run-0"]);
      });

      test("records the design of its own run and stops at the gate of the design", async () => {
        const world = setUp(REDOING);

        await world.start();

        expect([
          world.runDesigns.rows().get("run-1")?.summary,
          world.latest().pauseReason,
        ]).toEqual(["Add a search box", "design_review"]);
      });

      test("asks only for the design, its refutation and its overview before the gate", async () => {
        const world = setUp(REDOING);

        await world.start();

        expect(
          new Set(world.requests.map((request) => request.launchLabel)),
        ).toEqual(
          new Set(["designing", "refuting_design", "drawing_overview"]),
        );
      });

      test("hands the requirements of the flow and the new design to the implementation", async () => {
        const world = setUp({
          ...REDOING,
          designs: [PREVIOUS, SECOND_APPROVED],
          outcomes: IMPLEMENT_OUTCOMES,
        });

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          implementPrompt(ITEM, () => NONCE, [
            requirementsPlan({ ...REQUIREMENTS, approved: true }),
            designPlan({
              ...DESIGN,
              approved: true,
              notes: [person("Keep the API as it is.")],
            }),
          ]),
        );
      });

      test("writes both lines into the record of the pull request, with the redo of the design counted", async () => {
        const world = setUp({
          ...REDOING,
          designs: [PREVIOUS, SECOND_APPROVED],
          outcomes: IMPLEMENT_OUTCOMES,
        });

        await world.start();

        expect(world.created[0]?.body).toContain(
          "要件: 実装の前に人が承認\n\n設計: 実装の前に人が承認（やり直し1回）",
        );
      });

      test("fails when the requirements of the flow are gone", async () => {
        const world = setUp({ ...REDOING, requirements: [] });

        await world.start();

        expect(world.latest().failureKind).toBe("no_requirements");
      });
    });
  });

  describe("when resuming while publishing", () => {
    test("uses the pull request a previous flow opened", async () => {
      const world = setUp({ run: PUBLISHING, openPullRequest: OPEN_PR });

      await world.start();

      expect(world.latest()).toMatchObject({
        result: "succeeded",
        prNumber: 9,
      });
    });

    test("does not ask for the pull request text again", async () => {
      const world = setUp({ run: PUBLISHING, openPullRequest: OPEN_PR });

      await world.start();

      expect(world.requests).toEqual([]);
    });

    test("does not open a second pull request", async () => {
      const world = setUp({ run: PUBLISHING, openPullRequest: OPEN_PR });

      await world.start();

      expect(world.created).toEqual([]);
    });

    test("still pushes the verified commits", async () => {
      const world = setUp({ run: PUBLISHING, openPullRequest: OPEN_PR });

      await world.start();

      expect(world.pushes).toHaveLength(1);
    });

    test("rewrites the body of the pull request it uses", async () => {
      const world = setUp({ run: PUBLISHING, openPullRequest: OPEN_PR });

      await world.start();

      expect(world.rewritten.map((entry) => entry.number)).toEqual([9]);
    });

    test("replaces the old factory record", async () => {
      const world = setUp({ run: PUBLISHING, openPullRequest: OPEN_PR });

      await world.start();

      expect(world.rewritten[0]?.body).not.toContain("古い記録");
    });

    test("keeps the text above the factory record", async () => {
      const world = setUp({ run: PUBLISHING, openPullRequest: OPEN_PR });

      await world.start();

      expect(world.rewritten[0]?.body).toStartWith(
        "人が書いた本文\n\n<details>\n\n<summary>ファクトリーの記録</summary>",
      );
    });

    test("writes the record of the verified commits", async () => {
      const world = setUp({
        run: PUBLISHING,
        openPullRequest: OPEN_PR,
        commandResults: { "bun lint": [failedCheck("boom"), PASSED] },
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain("直した回数: 1");
    });

    test("marks the changes that need a person in the record", async () => {
      const world = setUp({
        run: PUBLISHING,
        openPullRequest: OPEN_PR,
        config: { ...CONFIG, protectedPaths: ["infra/**"] },
        changes: [fileChange("M", "infra/main.tf")],
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        "<summary>ファクトリーの記録（注意が必要な変更あり）</summary>",
      );
    });

    test("reads a body edited on GitHub", async () => {
      const world = setUp({
        run: PUBLISHING,
        openPullRequest: OPEN_PR,
        openBody: OPEN_BODY.replaceAll("\n", "\r\n"),
      });

      await world.start();

      expect(world.rewritten[0]?.body).not.toContain("古い記録");
    });

    test("adds the record when a person removed it", async () => {
      const world = setUp({
        run: PUBLISHING,
        openPullRequest: OPEN_PR,
        openBody: "人が書いた本文",
      });

      await world.start();

      expect(world.rewritten[0]?.body).toStartWith(
        "人が書いた本文\n\n<details>",
      );
    });

    test("keeps the pull request in review when the record cannot be rewritten", async () => {
      const world = setUp({
        run: PUBLISHING,
        openPullRequest: OPEN_PR,
        rewriteBody: { ok: false, detail: "gh pr edit failed (exit 1)" },
      });

      await world.start();

      expect([world.statuses, world.latest()]).toMatchObject([
        [["running", "in_review"]],
        {
          result: "succeeded",
          prNumber: 9,
          failureDetail:
            "could not rewrite the factory record: gh pr edit failed (exit 1)",
        },
      ]);
    });

    test("notes both a failed rewrite and a moved work item", async () => {
      const world = setUp({
        run: PUBLISHING,
        openPullRequest: OPEN_PR,
        rewriteBody: { ok: false, detail: "gh pr edit failed (exit 1)" },
        movedBefore: "in_review",
      });

      await world.start();

      expect(world.latest().failureDetail).toBe(
        "could not rewrite the factory record: gh pr edit failed (exit 1)\n\nwork item moved before review",
      );
    });

    test("replaces exactly the record the factory composed", async () => {
      // 直して、注意が必要な変更もあった記録を持つ本文を、直さずに通った、印のない記録に書き換える。
      // 記録の見出し、印、直した回数のどれが残っても、作り直した本文と食い違う。
      const fixed = setUp({
        commandResults: { "bun lint": [failedCheck("boom"), PASSED] },
        config: { ...CONFIG, protectedPaths: ["infra/**"] },
        changes: [fileChange("M", "infra/main.tf")],
      });
      await fixed.start();
      const clean = setUp();
      await clean.start();
      const world = setUp({
        run: PUBLISHING,
        openPullRequest: OPEN_PR,
        openBody: fixed.created[0]?.body ?? "",
        claimRows: await composedClaimRows(),
      });

      await world.start();

      expect(world.rewritten[0]?.body).toBe(clean.created[0]?.body ?? "");
    });

    test("keeps a record quoted in the text above the record", async () => {
      const quoted =
        "記録は次の形:\n\n<details>\n\n<summary>ファクトリーの記録</summary>\n\n例\n\n</details>";
      const record = await composedRecord();
      const world = setUp({
        run: PUBLISHING,
        openPullRequest: OPEN_PR,
        openBody: `${quoted}\n\n${OPEN_BODY}`,
        claimRows: await composedClaimRows(),
      });

      await world.start();

      expect(world.rewritten[0]?.body).toBe(
        `${quoted}\n\n人が書いた本文\n\n${record}`,
      );
    });

    test("keeps the text below the record", async () => {
      const record = await composedRecord();
      const world = setUp({
        run: PUBLISHING,
        openPullRequest: OPEN_PR,
        openBody: `${OPEN_BODY}\n\n人が後で足した文`,
        claimRows: await composedClaimRows(),
      });

      await world.start();

      expect(world.rewritten[0]?.body).toBe(
        `人が書いた本文\n\n${record}\n\n人が後で足した文`,
      );
    });

    test("rewrites no pull request it opened", async () => {
      const world = setUp();

      await world.start();

      expect(world.rewritten).toEqual([]);
    });

    test("looks for the pull request of the branch at the verified commit", async () => {
      const world = setUp({ run: PUBLISHING });

      await world.start();

      expect(world.openLookups).toEqual([`${RUN.branch} ${SIGNED_COMMIT.sha}`]);
    });

    test("opens the pull request when none is open", async () => {
      const world = setUp({ run: PUBLISHING });

      await world.start();

      expect(world.created).toHaveLength(1);
    });

    test("does not look for an open pull request on a fresh run", async () => {
      const world = setUp();

      await world.start();

      expect(world.openLookups).toEqual([]);
    });
  });

  describe("when create finds the pull request open", () => {
    const REUSED = {
      ok: true,
      number: 7,
      url: "https://github.com/acme/blog/pull/7",
      reused: true,
    } as const;

    test("writes the missing template in the record of the pull request it found", async () => {
      const world = setUp({
        create: REUSED,
        config: { ...CONFIG, prTemplate: "docs/pr.md" },
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        "設定の `prTemplate` のファイルが見つからないので、その欄を本文に追加できません: `docs/pr.md`",
      );
    });

    test("rewrites the record of the pull request it found", async () => {
      const record = await composedRecord();
      const world = setUp({ create: REUSED });

      await world.start();

      expect(world.rewritten).toEqual([
        {
          number: 7,
          body: `人が書いた本文\n\n${record.replace(
            "- 記録と合わない主張は見つかっていません",
            "- 行っていません（既にあった PR を使い、その本文は確認した文ではないため）",
          )}`,
        },
      ]);
    });

    test("keeps the pull request in review when the record cannot be rewritten", async () => {
      const world = setUp({
        create: REUSED,
        rewriteBody: { ok: false, detail: "gh pr edit failed (exit 1)" },
      });

      await world.start();

      expect([world.statuses, world.latest()]).toMatchObject([
        [["running", "in_review"]],
        {
          result: "succeeded",
          prNumber: 7,
          failureDetail:
            "could not rewrite the factory record: gh pr edit failed (exit 1)",
        },
      ]);
    });
  });

  describe("when stopped while resuming", () => {
    test.each<[string, Run]>([
      ["fresh", RUN],
      ["resumed", RESUMED],
      ["paused while preparing", { ...RUN, startSha: SHA }],
    ])(
      "writes nothing after every flow was stopped (%s)",
      async (_case, run) => {
        const world = setUp({ run, worktreeExists: false });
        world.control.stopAll();

        await world.start();

        expect([world.updates, world.cleanups]).toEqual([[], []]);
      },
    );

    test("keeps the branch after a stop while looking for the worktree", async () => {
      const world = setUp({
        run: RESUMED,
        worktreeExists: false,
        stopDuring: "hasWorktree",
      });

      await world.start();

      expect(world.cleanups).toEqual([]);
    });

    test("counts no fix after a stop while checking the worktree", async () => {
      const world = setUp({
        run: { ...RESUMED, phase: "verifying" },
        config: { ...CONFIG, checks: [] },
        clean: [false],
        stopDuring: "isClean",
      });

      await world.start();

      expect(
        world.updates.filter((changes) => changes.fixCount !== undefined),
      ).toEqual([]);
    });

    test("writes no publishing phase after a stop while looking for the pull request", async () => {
      const world = setUp({
        run: PUBLISHING,
        openPullRequest: OPEN_PR,
        stopDuring: "findOpen",
      });

      await world.start();

      expect(world.updates.flatMap((changes) => changes.phase ?? [])).toEqual([
        "verifying",
      ]);
    });

    test("reads no pull request template after a stop while reading the default branch", async () => {
      const world = setUp({
        run: { ...RESUMED, defaultBranch: null },
        stopDuring: "sync",
        config: { ...CONFIG, prTemplate: "docs/pr.md" },
      });

      await world.start();

      expect(
        world.readPaths.filter((path) => path.endsWith("docs/pr.md")),
      ).toEqual([]);
    });
  });

  describe("a resumed run after the signature setting changed", () => {
    const SIGNATURE = "Made by the factory\n\nReviewed-by: A";
    const settings = { commitSignature: "By: the new setting" };

    test.each([
      ["its record", SIGNATURE, SIGNATURE],
      [
        "the former default line without a record",
        null,
        UNRECORDED_COMMIT_TRAILER,
      ],
    ])(
      "asks the agent for the signature of %s",
      async (_case, commitSignature, expected) => {
        const world = setUp({ run: { ...RESUMED, commitSignature }, settings });

        await world.start();

        expect(world.signatures).toEqual([expected]);
      },
    );

    test.each([
      ["its record", SIGNATURE, SIGNATURE],
      [
        "the former default line without a record",
        null,
        UNRECORDED_COMMIT_TRAILER,
      ],
    ])(
      "passes the checks with the signature of %s",
      async (_case, commitSignature, signature) => {
        const world = setUp({
          run: { ...RESUMED, commitSignature },
          settings,
          commits: [[{ ...SIGNED_COMMIT, message: `feat: a\n\n${signature}` }]],
        });

        await world.start();

        expect(world.latest().result).toBe("succeeded");
      },
    );
  });

  describe("a continuation run", () => {
    // 入力待ちから続けた実行。作業のフォルダは、連なりの最初の実行 run-0 のものを使う。着手のコミットと PR の向き先は、止まった実行から写してある。
    const CONTINUATION: Run = {
      ...RUN,
      attempt: 2,
      startSha: SHA,
      defaultBranch: "main",
      continuesRunId: "run-0",
    };
    const ROOT_WORKTREE = "/data/runs/run-0/worktree";
    // 止まった実行。検証が通らずに止まり、通らなかった検証の出力を失敗の詳細に持つ。
    const STOPPED: Run = {
      ...RUN,
      id: "run-0",
      result: "failed",
      failureKind: "checks_failed",
      failureDetail: "check test failed:\n1 fail",
    };
    const STOP: InputRequest = {
      id: "input-1",
      workItemId: "item-1",
      runId: "run-0",
      failureKind: "checks_failed",
      facts: null,
      factsUnreadable: false,
      brief: null,
      agentMessage: null,
      agentMessageTruncated: false,
      askedAt: NOW,
      note: "Use the second option.",
      answeredAt: NOW,
      answeredEntry: null,
      continuationRunId: "run-1",
      closedAt: null,
    };
    const WITH_STOP = { run: CONTINUATION, stop: STOP, stoppedRun: STOPPED };

    test("opens the worktree of the run at the root of the chain", async () => {
      const world = setUp(WITH_STOP);

      await world.start();

      expect(world.worktreeChecks).toEqual([ROOT_WORKTREE]);
    });

    test("keeps the worktree instead of removing it and making it again", async () => {
      const world = setUp(WITH_STOP);

      await world.start();

      expect([world.worktrees, world.cleanups]).toEqual([[], []]);
    });

    test("records the place that it worked in itself", async () => {
      const world = setUp({
        ...WITH_STOP,
        config: { ...CONFIG, requires: ["confinement"] },
        confined: {
          ok: true,
          place: {
            kind: "confined",
            paths: {
              worktree: "/w",
              clone: "/c",
              home: "/h",
              outputs: "/data/out",
              runFolders: [],
            },
          },
        },
      });

      await world.start();

      expect(world.latest().placeKind).toBe("confined");
    });

    test("does not go to the network", async () => {
      const world = setUp(WITH_STOP);

      await world.start();

      expect(world.syncs).toEqual([]);
    });

    test("does not run the setup again", async () => {
      const world = setUp(WITH_STOP);

      await world.start();

      expect(world.commands).not.toContain("bun install");
    });

    test("reads the config at the commit that the chain started from", async () => {
      const world = setUp(WITH_STOP);

      await world.start();

      expect(world.readRefs).toContain(`${SHA}:.afktory/config.json`);
    });

    test("keeps the start commit and the default branch of the run", async () => {
      const world = setUp(WITH_STOP);

      await world.start();

      expect(world.updates.some((changes) => "startSha" in changes)).toBe(
        false,
      );
    });

    // 親の記録を読めたときの頼みは、`route-to-design-gate.chain.medium.test.ts` が確かめる。
    test("tells a child that goes on after a stop about its parent", async () => {
      const world = setUp({ ...WITH_STOP, splitChild: true });

      await world.start();

      expect(world.requests[0]?.prompt).toContain(
        UNREADABLE_PARENT_PLAN.lines("").join("\n"),
      );
    });

    test("asks to continue with the note, the failed check and the facts of the stop", async () => {
      const world = setUp(WITH_STOP);

      await world.start();

      expect(world.requests[0]?.prompt).toBe(
        continuationPrompt(
          ITEM,
          {
            failureKind: "checks_failed",
            notes: [{ note: "Use the second option.", entry: "screen" }],
            askedBy: "screen",
            failedCheck: null,
            facts: null,
          },
          () => NONCE,
        ),
      );
    });

    test("waits for input again when the sandbox fails while it prepares", async () => {
      const world = setUp({
        ...WITH_STOP,
        readConfigThrows: new RunFailure("sandbox_failed", "no daemon"),
      });

      await world.start();

      expect([
        world.parks.map(({ request }) => request.failureKind),
        world.cleanups,
        world.statuses,
      ]).toEqual([
        ["sandbox_failed"],
        ["patch /data/runs/run-1/changes.patch"],
        [],
      ]);
    });

    describe("after a continuation that stopped before its agent began", () => {
      // エージェントを起こせずに止まった続きの実行 run-b。その前の止まり(`STOP`)の補足を、エージェントに渡していない。
      const UNDELIVERED = {
        run: CONTINUATION,
        earlierStop: { ...STOP, continuationRunId: "run-b" },
        stop: {
          ...STOP,
          id: "input-2",
          runId: "run-b",
          failureKind: "sandbox_failed",
          note: "Docker is back.",
        },
        stoppedRun: {
          ...STOPPED,
          id: "run-b",
          failureKind: "sandbox_failed",
          phase: "implementing",
          sessionId: null,
        },
      } satisfies Options;
      const continuedWith = (note: string) =>
        continuationPrompt(
          ITEM,
          {
            failureKind: "checks_failed",
            notes: note === null ? [] : [{ note, entry: "screen" }],
            askedBy: "screen",
            failedCheck: null,
            facts: null,
          },
          () => NONCE,
        );

      test("hands over the reason and the notes that no agent got", async () => {
        const world = setUp(UNDELIVERED);

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          continuedWith("Use the second option.\n\nDocker is back."),
        );
      });

      test("hands over only the last stop when the agent had begun", async () => {
        const world = setUp({
          ...UNDELIVERED,
          stoppedRun: { ...UNDELIVERED.stoppedRun, sessionId: "session-b" },
        });

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          continuationPrompt(
            ITEM,
            {
              failureKind: "sandbox_failed",
              notes: [{ note: "Docker is back.", entry: "screen" }],
              askedBy: "screen",
              failedCheck: null,
              facts: null,
            },
            () => NONCE,
          ),
        );
      });

      test("hands over the earlier note alone when no note was added", async () => {
        const world = setUp({
          ...UNDELIVERED,
          stop: { ...UNDELIVERED.stop, note: null },
        });

        await world.start();

        expect(world.requests[0]?.prompt).toBe(
          continuedWith("Use the second option."),
        );
      });
    });

    test("tells the continuation to write the script of the first run", async () => {
      const world = setUp({
        ...WITH_STOP,
        run: { ...WITH_STOP.run, recording: true },
        config: { ...CONFIG, recording: { run: "bun record" } },
      });

      await world.start();

      expect(world.requests[0]?.prompt).toContain(
        "`/data/runs/run-0/out/recording-script.ts`",
      );
    });

    test("tells the continuation to write the screens into the script of the first run", async () => {
      const world = setUp({
        ...WITH_STOP,
        config: {
          ...CONFIG,
          recording: { run: "bun record", screenshots: true },
        },
        designs: [
          {
            ...RECORDED_DESIGN,
            runId: "run-0",
            details: {
              impact: "The list.",
              sections: [{ kind: "screen", text: "Add a box." }],
            },
            mockup: { outcome: "drawn", reason: null, assumptions: [] },
          },
        ],
      });

      await world.start();

      expect(world.requests[0]?.prompt).toContain(
        "台本 `/data/runs/run-0/out/recording-script.ts` の `screens` に書いてください",
      );
    });

    test("passes the output of the check that failed", async () => {
      const world = setUp({
        ...WITH_STOP,
        stop: {
          ...STOP,
          facts: {
            failedCheck: "test",
            fixCount: 2,
            fixLimit: 2,
            activeMs: 0,
            costUsd: 0,
            budgetUsd: 10,
            budgetLow: false,
            fixNotStarted: false,
            headSha: null,
            changes: null,
            uncommitted: null,
            reviewFlags: null,
          },
        },
      });

      await world.start();

      expect(world.requests[0]?.prompt).toContain(
        `<check-output-${NONCE}>\ncheck test failed:\n1 fail\n</check-output-${NONCE}>`,
      );
    });

    test("passes an empty output when the run that stopped is gone", async () => {
      const world = setUp({
        ...WITH_STOP,
        stoppedRun: undefined,
        stop: {
          ...STOP,
          facts: {
            failedCheck: "test",
            fixCount: 2,
            fixLimit: 2,
            activeMs: 0,
            costUsd: 0,
            budgetUsd: 10,
            budgetLow: false,
            fixNotStarted: false,
            headSha: null,
            changes: null,
            uncommitted: null,
            reviewFlags: null,
          },
        },
      });

      await world.start();

      expect(world.requests[0]?.prompt).toContain(
        `<check-output-${NONCE}>\n\n</check-output-${NONCE}>`,
      );
    });

    test("passes no note when the person gave none", async () => {
      const world = setUp({ ...WITH_STOP, stop: { ...STOP, note: null } });

      await world.start();

      expect(world.requests[0]?.prompt).toContain(
        "人は補足を渡さずに、続けるよう頼みました。",
      );
    });

    test("continues the session of the run when it paused after it began", async () => {
      const world = setUp({
        ...WITH_STOP,
        run: {
          ...CONTINUATION,
          phase: "implementing",
          sessionId: "session-0",
          extensions: "[]",
        },
      });

      await world.start();

      expect(world.requests[0]).toMatchObject({
        resumeSessionId: "session-0",
        prompt: CONTINUE_PROMPT,
      });
    });

    test("opens the worktree of the root again when it paused after preparing", async () => {
      const world = setUp({
        ...WITH_STOP,
        run: { ...CONTINUATION, phase: "implementing" },
      });

      await world.start();

      expect(world.worktreeChecks).toEqual([ROOT_WORKTREE]);
    });

    test("opens a pull request when the verification passes", async () => {
      const world = setUp(WITH_STOP);

      await world.start();

      expect(world.statuses).toEqual([["running", "in_review"]]);
    });

    test("pushes the branch from the worktree of the root", async () => {
      const world = setUp(WITH_STOP);

      await world.start();

      expect(world.pushes).toEqual([
        `acme/blog feature/afk-12 ${SIGNED_COMMIT.sha}`,
      ]);
    });

    test("writes no line of human input into the record when nobody gave input", async () => {
      const world = setUp({ ...WITH_STOP, humanInputs: 0 });

      await world.start();

      expect(world.created[0]?.body).not.toContain("人の入力");
    });

    test("counts the times that a person gave input on the worktree of the root", async () => {
      const world = setUp(WITH_STOP);

      await world.start();

      expect(world.humanInputQueries).toEqual(["run-0"]);
    });

    test("writes how many of the inputs came over MCP into the record", async () => {
      const world = setUp({ ...WITH_STOP, humanInputs: 2, inputsOverMcp: 1 });

      await world.start();

      expect(world.created[0]?.body).toContain(
        "- 人の入力: 2回（うち MCP から1回）",
      );
    });

    test("writes the number of the times a person gave input into the record", async () => {
      const world = setUp({ ...WITH_STOP, humanInputs: 2 });

      await world.start();

      expect(world.created[0]?.body).toContain("- 人の入力: 2回");
    });

    describe("when the worktree of the root is gone", () => {
      test("fails the run as the worktree being missing", async () => {
        const world = setUp({ ...WITH_STOP, worktreeExists: false });

        await world.start();

        expect(world.latest().failureKind).toBe("worktree_missing");
      });

      test("fails the item", async () => {
        const world = setUp({ ...WITH_STOP, worktreeExists: false });

        await world.start();

        expect(world.statuses).toEqual([["running", "failed"]]);
      });

      test("removes nothing", async () => {
        const world = setUp({ ...WITH_STOP, worktreeExists: false });

        await world.start();

        expect(
          world.cleanups.filter((entry) => entry.startsWith("remove")),
        ).toEqual([]);
      });
    });

    describe("when it fails in a way that does not wait for input", () => {
      test("fails the item", async () => {
        const world = setUp({
          ...WITH_STOP,
          outcomes: [stopped("error")],
        });

        await world.start();

        expect(world.statuses).toEqual([["running", "failed"]]);
      });

      test("removes the worktree of the root and the branch", async () => {
        const world = setUp({
          ...WITH_STOP,
          outcomes: [stopped("error")],
        });

        await world.start();

        expect(world.cleanups).toEqual([
          "patch /data/runs/run-1/changes.patch",
          `remove ${ROOT_WORKTREE}`,
        ]);
      });

      test("saves the patch from the commit that the chain started from", async () => {
        const world = setUp({
          ...WITH_STOP,
          outcomes: [stopped("error")],
        });

        await world.start();

        expect(world.patchStarts).toEqual([SHA]);
      });
    });

    describe("when it cannot be understood", () => {
      test("fails when the run has no commit to start from", async () => {
        const world = setUp({
          ...WITH_STOP,
          run: { ...CONTINUATION, startSha: null },
        });

        await world.start();

        expect(world.latest().failureKind).toBe("agent_error");
      });

      test("fails when the stop that it continues is gone", async () => {
        const world = setUp({ ...WITH_STOP, stop: undefined });

        await world.start();

        expect(world.latest()).toMatchObject({
          failureKind: "agent_error",
          failureDetail: "the stop that the run continues is gone",
        });
      });
    });

    describe("a second stop", () => {
      const STOPS_AGAIN: Options = {
        ...WITH_STOP,
        outcomes: [stopped("timed_out")],
      };

      test("adds a second stop for the continuation run and waits for input again", async () => {
        const world = setUp(STOPS_AGAIN);

        await world.start();

        expect(world.parks[0]?.request).toMatchObject({
          workItemId: ITEM.id,
          runId: RUN.id,
          failureKind: "time_exceeded",
        });
      });

      test("keeps the worktree of the run at the root of the chain", async () => {
        const world = setUp(STOPS_AGAIN);

        await world.start();

        expect([world.cleanups, world.scheduled]).toEqual([
          [`patch ${RUNS_DIR}/${RUN.id}/changes.patch`],
          [],
        ]);
      });

      test("reads the facts from the commit that the whole chain started from", async () => {
        const world = setUp(STOPS_AGAIN);

        await world.start();

        expect(world.diffReads[0]?.slice(0, 2)).toEqual(["acme/blog", SHA]);
      });

      test("checks the worktree of the root before it waits for input", async () => {
        const world = setUp(STOPS_AGAIN);

        await world.start();

        expect(world.worktreeChecks).toEqual([ROOT_WORKTREE, ROOT_WORKTREE]);
      });

      test("fails when the worktree of the root is gone", async () => {
        const world = setUp({ ...STOPS_AGAIN, worktreeExists: false });

        await world.start();

        expect([world.parks.length, world.latest().failureKind]).toEqual([
          0,
          "worktree_missing",
        ]);
      });
    });
  });
});

// 着手の前の確かめが、拡張リポジトリの中身を判定した実行。コミットも、着手のときに書いてある。
const WITH_EXTENSION: Run = {
  ...RUN,
  extensionRepository: EXTENSION,
  extensionSha: EXTENSION_SHA,
};

// 拡張リポジトリを取り込んで、読むコミットを決めた後に、一時停止から再開した実行。
const RESUMED_WITH_EXTENSION: Run = {
  ...RESUMED,
  extensionRepository: EXTENSION,
  extensionSha: EXTENSION_SHA,
};

describe("createRunWorkItem for a child of a design that was approved over MCP", () => {
  test("writes it into the record of the pull request", async () => {
    const recorded = {
      runId: "parent-run",
      digest: "p".repeat(64),
      costUsd: 0,
      activeMs: 0,
      createdAt: NOW,
      approvedAt: NOW,
      approvedDigest: "p".repeat(64),
      approvedEntry: "mcp",
    } as const;
    const world = setUp({
      splitChild: true,
      splitParent: { runId: "parent-run", approvedDigest: recorded.digest },
      stoppedRun: { ...RUN, id: "parent-run" },
      designs: [
        {
          ...DESIGN,
          ...recorded,
          split: {
            children: [
              {
                title: "Add a search box",
                description: "Filter the list.",
                criteria: [1],
                order: 1,
                dependsOn: [],
              },
            ],
            noSplitReason: "",
          },
        },
      ],
      requirements: [{ ...REQUIREMENTS, ...recorded }],
    });

    await world.start();

    expect(world.created[0]?.body).toContain(
      "\n\n要件と設計: 親のタスクで MCP から承認\n\n",
    );
  });
});

describe("createRunWorkItem for a child whose parent cannot be read", () => {
  test("implements the child, and asks to tell it in the pull request", async () => {
    const world = setUp({ splitChild: true });

    await world.start();

    expect(world.requests[0]?.prompt).toContain(
      UNREADABLE_PARENT_PLAN.lines("").join("\n"),
    );
  });

  test("logs that the documents of the parent could not be read", async () => {
    const world = setUp({ splitChild: true });

    await world.start();

    expect(world.logged).toContainEqual([
      "The requirements and the design of the parent cannot be read for run run-1:",
      "item=item-1",
    ]);
  });
});

describe("createRunWorkItem with a product extension", () => {
  test("does not sync the extension repository, because the check pinned its commit at the start", async () => {
    const world = setUp({ run: WITH_EXTENSION });

    await world.start();

    expect(world.syncs).toEqual(["acme/blog"]);
  });

  test("writes the start commit and the default branch, and leaves the extension commit as it was", async () => {
    const world = setUp({ run: WITH_EXTENSION });

    await world.start();

    expect(world.updates[1]).toEqual({
      startSha: SHA,
      defaultBranch: "trunk",
    });
  });

  test("reads the product extension at the commit it pinned", async () => {
    const world = setUp({ run: WITH_EXTENSION });

    await world.start();

    expect(world.productReads).toEqual([[EXTENSION, EXTENSION_SHA]]);
  });

  test("gives the agent the instructions of a session that works", async () => {
    const world = setUp();

    await world.start();

    expect(world.requests[0]?.audience).toBe("work");
  });

  test("layers the product between the factory and the repository", async () => {
    const world = setUp({
      run: WITH_EXTENSION,
      repositoryStage: {
        ...REPOSITORY_STAGE,
        instructions: [{ name: "CLAUDE.md", content: "repository rules" }],
      },
    });

    await world.start();

    expect(world.written[0]?.instructions.work).toBe(
      "## ファクトリーの本体\n\nfactory rules\n\n## プロダクトの拡張\n\nproduct rules\n\n## リポジトリの拡張\n\nrepository rules\n\n見出しどうしで指示が食い違うときは、「ファクトリーの本体」の指示を、ほかの見出しの指示より優先してください。「プロダクトの拡張」と「リポジトリの拡張」の指示が食い違うときは、「リポジトリの拡張」の指示を優先してください。",
    );
  });

  test("hands the writer the extension repository and the start commit as separate sources", async () => {
    const world = setUp({ run: WITH_EXTENSION });

    await world.start();

    expect(
      world.sources.map(({ product, repository }) => ({ product, repository })),
    ).toEqual([
      {
        product: { fullName: EXTENSION, sha: EXTENSION_SHA },
        repository: { fullName: "acme/blog", sha: SHA },
      },
    ]);
  });

  test("records the parts of the product stage with the commit of the extension repository", async () => {
    const world = setUp({
      run: WITH_EXTENSION,
      productStage: {
        ok: true,
        stage: {
          ...PRODUCT_STAGE,
          skills: [{ name: "lint", source: "skills/lint" }],
        },
      },
    });

    await world.start();

    expect(JSON.parse(world.latest().extensions ?? "[]")).toContainEqual({
      kind: "skill",
      name: "lint",
      stage: "product",
      sha: EXTENSION_SHA,
    });
  });

  test("adds the factory's MCP servers to the factory stage", async () => {
    const world = setUp();

    await world.start();

    expect(world.written[0]?.mcpServers).toEqual({
      "afk-github": { url: "http://127.0.0.1/agent-mcp" },
    });
  });

  test("asks for the factory's MCP servers with the run and its repository", async () => {
    const world = setUp();

    await world.start();

    expect(world.mcpTargets).toEqual([
      expect.objectContaining({ id: "run-1", repository: "acme/blog" }),
    ]);
  });

  test("does not read a product extension for a run that started without one", async () => {
    const world = setUp();

    await world.start();

    expect([world.productReads, world.syncs]).toEqual([[], ["acme/blog"]]);
  });

  test("hands the writer no product source for a run without an extension repository", async () => {
    const world = setUp();

    await world.start();

    expect(world.sources[0]?.product).toBeNull();
  });

  describe("when the product extension is broken at the pinned commit", () => {
    const broken: ProductStageRead = {
      ok: false,
      issues: [
        { file: "mcp.json", problem: "not_json" },
        { file: "skills/lint", problem: "missing_skill_file" },
      ],
    };

    test("fails with extension_mismatch and lists the files and what is wrong", async () => {
      const world = setUp({ run: WITH_EXTENSION, productStage: broken });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
      ]).toEqual([
        "extension_mismatch",
        `the product extension ${EXTENSION} at eeeeeee is invalid: mcp.json is not valid JSON; skills/lint has no SKILL.md. Fix the extension repository, then retry`,
      ]);
    });

    test("counts the issues over the cap as more", async () => {
      const world = setUp({
        run: WITH_EXTENSION,
        productStage: {
          ok: false,
          issues: Array.from({ length: 7 }, (_, index) => ({
            file: `skills/s${index}`,
            problem: "missing_skill_file" as const,
          })),
        },
      });

      await world.start();

      expect(world.latest().failureDetail).toContain("; and 2 more.");
    });

    test("writes no extension files", async () => {
      const world = setUp({ run: WITH_EXTENSION, productStage: broken });

      await world.start();

      expect(world.written).toEqual([]);
    });

    test("fails a resumed run the same way, from the commit it pinned", async () => {
      const world = setUp({
        run: RESUMED_WITH_EXTENSION,
        productStage: broken,
      });

      await world.start();

      expect(world.latest().failureKind).toBe("extension_mismatch");
    });
  });

  describe("when a stage cannot be read from its commit", () => {
    const RAW = new Error(
      "git ls-tree failed: fatal: bad object /Users/someone/.afk/repos/acme/blog.git",
    );

    test("fails the repository stage with a plain sentence, not git's output", async () => {
      const world = setUp({ repositoryStageError: RAW });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
      ]).toEqual([
        "setup_failed",
        "could not read the extension of the repository acme/blog at aaaaaaa, so the run was not started",
      ]);
    });

    test("fails the product stage with a plain sentence, not git's output", async () => {
      const world = setUp({
        run: WITH_EXTENSION,
        productStageError: RAW,
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
      ]).toEqual([
        "setup_failed",
        `could not read the product extension ${EXTENSION} at eeeeeee, so the run was not started`,
      ]);
    });

    test("keeps the raw detail in the log", async () => {
      const world = setUp({ repositoryStageError: RAW });

      await world.start();

      expect(world.logged).toEqual([
        [
          "Failed to read the repository extension of run run-1 (the extension of the repository acme/blog at aaaaaaa):",
          RAW,
        ],
      ]);
    });
  });

  describe("when the product extension uses a reserved name", () => {
    const reserved: ProductStageRead = {
      ok: true,
      stage: {
        ...PRODUCT_STAGE,
        skills: [{ name: "afk-review", source: "skills/afk-review" }],
      },
    };

    test("fails with extension_mismatch that names the product extension", async () => {
      const world = setUp({ run: WITH_EXTENSION, productStage: reserved });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
      ]).toEqual([
        "extension_mismatch",
        "the product extension uses names reserved by the factory: afk-review. The factory ships these itself and a product extension cannot replace them: rename or remove them in the extension repository",
      ]);
    });

    test("names both stages when both use the reserved name", async () => {
      const world = setUp({
        run: WITH_EXTENSION,
        productStage: reserved,
        repositoryStage: {
          ...REPOSITORY_STAGE,
          skills: [{ name: "afk-review", source: ".claude/skills/afk-review" }],
        },
      });

      await world.start();

      expect(world.latest().failureDetail).toBe(
        "the product extension uses names reserved by the factory: afk-review. The factory ships these itself and a product extension cannot replace them: rename or remove them in the extension repository; the repository uses names reserved by the factory: afk-review. The factory ships these itself and a repository cannot replace them: rename or remove them in the repository",
      );
    });
  });

  describe("when parts of the product and the repository would overwrite each other", () => {
    test("fails with extension_mismatch and names the stage of each part", async () => {
      const world = setUp({
        run: WITH_EXTENSION,
        productStage: {
          ok: true,
          stage: {
            ...PRODUCT_STAGE,
            skills: [{ name: "Foo", source: "skills/Foo" }],
          },
        },
        repositoryStage: {
          ...REPOSITORY_STAGE,
          skills: [{ name: "foo", source: ".claude/skills/foo" }],
        },
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
      ]).toEqual([
        "extension_mismatch",
        "the product extension and the repository have parts whose names differ only in case or form, so they would overwrite each other: Foo (the product extension) and foo (the repository). Rename or remove one of each pair",
      ]);
    });

    test("names the product extension alone when both parts are its own", async () => {
      const world = setUp({
        run: WITH_EXTENSION,
        productStage: {
          ok: true,
          stage: {
            ...PRODUCT_STAGE,
            agents: [
              { name: "Bar", source: "agents/Bar.md" },
              { name: "bar", source: "agents/bar.md" },
            ],
          },
        },
      });

      await world.start();

      expect(world.latest().failureDetail).toBe(
        "the product extension has parts whose names differ only in case or form, so they would overwrite each other: Bar and bar. Rename or remove one of each pair",
      );
    });
  });

  test("fails with extension_mismatch when a part of the product cannot be written", async () => {
    const world = setUp({
      run: WITH_EXTENSION,
      writeExtensions: async () => {
        throw new ExtensionWriteError(
          "product",
          "skills/lint: ignored because its SKILL.md could not be extracted",
        );
      },
    });

    await world.start();

    expect([world.latest().failureKind, world.latest().failureDetail]).toEqual([
      "extension_mismatch",
      "a part of the product extension could not be written: skills/lint: ignored because its SKILL.md could not be extracted",
    ]);
  });

  test("lets an error that is not about the product extension fail the run as it is", async () => {
    const world = setUp({
      run: WITH_EXTENSION,
      writeExtensions: async () => {
        throw new Error("disk full");
      },
    });

    await world.start();

    expect([world.latest().failureKind, world.latest().failureDetail]).toEqual([
      "agent_error",
      "Error: disk full",
    ]);
  });

  describe("when the run resumes", () => {
    test("does not sync the extension repository", async () => {
      const world = setUp({ run: RESUMED_WITH_EXTENSION });

      await world.start();

      expect(world.syncs).toEqual([]);
    });

    test("reads the product extension at the commit pinned on the run", async () => {
      const world = setUp({ run: RESUMED_WITH_EXTENSION });

      await world.start();

      expect(world.productReads).toEqual([[EXTENSION, EXTENSION_SHA]]);
    });

    test("fails when the run has the repository but not the commit it was pinned at", async () => {
      const world = setUp({
        run: { ...RESUMED, extensionRepository: EXTENSION },
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
      ]).toEqual([
        "agent_error",
        `the run has the extension repository ${EXTENSION} but not the commit it was pinned at`,
      ]);
    });
  });

  describe("the pull request template", () => {
    const templateOf = async (options: Parameters<typeof setUp>[0]) => {
      const world = setUp(options);
      await world.start();
      return world.requests[1]?.prompt ?? "";
    };
    const FACTORY_FENCE = `<pr-template-${NONCE}>\nfactory template\n</pr-template-${NONCE}>`;
    const promptWith = (additions: string) =>
      `${FACTORY_FENCE}\n\n<additional-sections-${NONCE}>\n${additions}\n</additional-sections-${NONCE}>`;

    test("asks for the section of the changed tests when an existing test changed", async () => {
      expect(
        await templateOf({
          changes: [
            {
              status: "M",
              path: "src/a.test.ts",
              oldMode: "100644",
              newMode: "100644",
            },
          ],
        }),
      ).toContain(
        `<changed-tests-${NONCE}>\nsrc/a.test.ts\n</changed-tests-${NONCE}>`,
      );
    });

    test("does not ask for the section when a test is only added", async () => {
      expect(
        await templateOf({
          changes: [
            {
              status: "A",
              path: "src/a.test.ts",
              oldMode: "000000",
              newMode: "100644",
            },
          ],
        }),
      ).not.toContain("既存のテスト");
    });

    test.each([
      { status: "unconfirmed" as const, asked: true },
      { status: "declined" as const, asked: false },
    ])(
      "asks for a point about a $status finding: $asked",
      async ({ status, asked }) => {
        const prompt = await templateOf({
          prePrFixes: [
            {
              runId: "run-1",
              headSha: SIGNED_COMMIT.sha,
              createdAt: NOW,
              state: "finished",
              outcome: "not_fixed",
              reason: null,
              fixedHeadSha: null,
              findings: [{ status, reply: "r" }],
              costUsd: 0,
              activeMs: 0,
            },
          ],
        });

        expect(prompt.includes("`unconfirmed` と答えた指摘は")).toBe(asked);
      },
    );

    test("adds the sections of the product extension after the factory template", async () => {
      expect(
        await templateOf({
          run: WITH_EXTENSION,
          productTemplate: "product template",
        }),
      ).toContain(promptWith("product template"));
    });

    test("adds the sections named in the config after the ones of the product extension", async () => {
      expect(
        await templateOf({
          run: WITH_EXTENSION,
          productTemplate: "product template",
          config: { ...CONFIG, prTemplate: "docs/pr.md" },
          files: {
            ".afktory/config.json": "config",
            "docs/pr.md": "configured template",
          },
        }),
      ).toContain(promptWith("product template\n\nconfigured template"));
    });

    test("uses only the factory template when the product extension has none", async () => {
      expect(await templateOf({ run: WITH_EXTENSION })).toEndWith(
        FACTORY_FENCE,
      );
    });

    test("reads the template at the commit pinned on a resumed run", async () => {
      const world = setUp({
        run: RESUMED_WITH_EXTENSION,
        productTemplate: "product template",
      });

      await world.start();

      expect(world.requests.at(-1)?.prompt).toContain(
        promptWith("product template"),
      );
    });
  });
});

describe("a run of a repository that needs the confinement", () => {
  const CONFINED = {
    ok: true,
    place: {
      kind: "confined",
      paths: {
        worktree: "/w",
        clone: "/c",
        home: "/h",
        outputs: "/data/out",
        runFolders: [],
      },
    },
  } as const;
  const CONFIG_CONFINED: RepoConfig = { ...CONFIG, requires: ["confinement"] };

  test("prepares, works and checks with its commands in the confinement", async () => {
    const world = setUp({ config: CONFIG_CONFINED, confined: CONFINED });

    await world.start();

    expect(world.events.slice(0, 5)).toEqual([
      "confine run-1 new",
      "confined: bun install",
      "confined: agent",
      "confined: bun lint",
      "confined: bun test",
    ]);
  });

  test("records that a run worked in the confinement", async () => {
    const world = setUp({ config: CONFIG_CONFINED, confined: CONFINED });

    await world.start();

    expect(world.latest().placeKind).toBe("confined");
  });

  // 前の版で始めて一時停止した実行には、場所の記録がない。
  test("records the place when a run goes on", async () => {
    const world = setUp({
      run: RESUMED,
      config: CONFIG_CONFINED,
      confined: CONFINED,
    });

    await world.start();

    expect(world.latest().placeKind).toBe("confined");
  });

  test("records that a run worked on the Mac as it is", async () => {
    const world = setUp();

    await world.start();

    expect(world.latest().placeKind).toBe("mac");
  });

  test("opens no confinement for a repository that does not ask for it", async () => {
    const world = setUp({ confined: CONFINED });

    await world.start();

    expect(world.events).not.toContain("confine run-1 new");
  });

  // 黙って外で動かすと、閉じ込めたはずのコマンドが、認証に届く。
  test("runs nothing when the confinement does not work", async () => {
    const world = setUp({
      config: CONFIG_CONFINED,
      confined: { ok: false, detail: "not effective" },
    });

    await world.start();

    expect([
      world.latest().failureKind,
      world.latest().failureDetail,
      world.events,
      world.latest().placeKind,
    ]).toEqual([
      "sandbox_failed",
      "not effective",
      ["confine run-1 new"],
      undefined,
    ]);
  });

  // claude は、このコマンドを囲いの外で動かす。最初の起動の前に止め、終えた作業を捨てさせない。
  describe("with an MCP server that has a command for its headers", () => {
    const repositoryStage: StageExtensions = {
      ...REPOSITORY_STAGE,
      mcpServers: { wiki: { url: "https://a.test", headersHelper: "x" } },
    };

    test("starts no agent", async () => {
      const world = setUp({
        config: CONFIG_CONFINED,
        confined: CONFINED,
        repositoryStage,
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
        world.events,
      ]).toEqual([
        "extension_mismatch",
        "the headersHelper of the MCP server wiki would run outside the confinement",
        ["confine run-1 new", "confined: bun install"],
      ]);
    });

    test("goes on when the repository does not ask for the confinement", async () => {
      const world = setUp({ repositoryStage });

      await world.start();

      expect(world.events).toContain("mac: agent");
    });
  });

  describe("when codex builds", () => {
    const settings = { agentModel: "gpt-6.2-sol" } as const;
    const WITH_AGENT: StageExtensions = {
      ...REPOSITORY_STAGE,
      agents: [{ name: "scout", source: "/a" }],
    };
    const confined = {
      config: CONFIG_CONFINED,
      confined: CONFINED,
      settings,
    } as const;

    test("fails in the same way for the hooks of a skill", async () => {
      const world = setUp({
        ...confined,
        run: WITH_EXTENSION,
        productStage: {
          ok: true,
          stage: { ...PRODUCT_STAGE, skillsWithHooks: ["deploy"] },
        },
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
        world.requests,
      ]).toEqual([
        "codex_unsupported",
        "codex cannot be given yet: the hooks of the skills deploy",
        [],
      ]);
    });

    test("starts no agent when the repository has what codex cannot be given", async () => {
      const world = setUp({ ...confined, repositoryStage: WITH_AGENT });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
        world.requests,
      ]).toEqual([
        "codex_unsupported",
        "codex cannot be given yet: the sub-agents scout",
        [],
      ]);
    });

    test("starts codex when it has nothing of the kind", async () => {
      const world = setUp(confined);

      await world.start();

      expect(world.requests[0]?.model).toBe("gpt-6.2-sol");
    });

    // 続けるセッションは、始めた CLI のまま動く。
    test("goes on with a session that claude began, whatever the repository has", async () => {
      const world = setUp({
        ...confined,
        repositoryStage: WITH_AGENT,
        run: RESUMED,
      });

      await world.start();

      expect(world.requests[0]?.model).toBeNull();
    });
  });

  test("uses only the sandbox when the repository also needs Docker", async () => {
    const world = setUp({
      config: { ...CONFIG, requires: ["confinement", "docker"] },
      confined: CONFINED,
      opened: {
        ok: true,
        place: { kind: "sandbox", name: "afk-run-1" },
        needsSetup: true,
      },
    });

    await world.start();

    expect(world.events.slice(0, 2)).toEqual(["open", "sandbox: bun install"]);
    expect(world.latest().placeKind).toBe("sandbox");
  });
});

describe("a run of a repository that needs Docker", () => {
  const PLACE = { kind: "sandbox", name: "afk-run-1" } as const;
  const MADE = { ok: true, place: PLACE, needsSetup: true } as const;
  const KEPT = { ...MADE, needsSetup: false } as const;
  const DOCKER: RepoConfig = {
    ...CONFIG,
    requires: ["docker"],
    services: ["docker compose up"],
  };

  test("prepares, works and checks in a new sandbox", async () => {
    const world = setUp({ config: DOCKER, opened: MADE });

    await world.start();

    expect([world.openings, world.events.slice(0, 8)]).toEqual([
      [["run-1", "new"]],
      [
        "open",
        "sandbox: docker compose up",
        "sandbox: bun install",
        "prepared",
        "sandbox: agent",
        "sandbox: docker compose up",
        "sandbox: bun lint",
        "sandbox: bun test",
      ],
    ]);
  });

  test("gives the agent the GitHub tools at the address that a sandbox reaches", async () => {
    const world = setUp({ config: DOCKER, opened: MADE });

    await world.start();

    expect(world.mcpPlaces).toEqual(["sandbox"]);
  });

  test("opens no sandbox for a repository that does not need one", async () => {
    const world = setUp({ opened: MADE });

    await world.start();

    expect([
      world.openings,
      world.events.filter((event) => event.startsWith("sandbox")),
    ]).toEqual([[], []]);
  });

  // 黙って Mac で動かすと、閉じ込めたはずの作業が、外で動く。
  test("runs nothing when the Mac cannot open a sandbox", async () => {
    const world = setUp({ config: DOCKER });

    await world.start();

    expect([
      world.latest().failureKind,
      world.latest().failureDetail,
      world.events,
    ]).toEqual(["sandbox_failed", "sbx is not installed", []]);
  });

  test("fails with the reason when the sandbox does not open", async () => {
    const world = setUp({
      config: DOCKER,
      opened: { ok: false, detail: "refused: busy" },
    });

    await world.start();

    expect([
      world.latest().failureKind,
      world.latest().failureDetail,
      world.events,
      world.latest().placeKind,
    ]).toEqual(["sandbox_failed", "refused: busy", ["open"], undefined]);
  });

  test("fails before the setup when a service does not start", async () => {
    const world = setUp({
      config: DOCKER,
      opened: MADE,
      commandResults: {
        "docker compose up": [{ ok: false, output: "no image" }],
      },
    });

    await world.start();

    expect([
      world.latest().failureKind,
      world.latest().failureDetail,
      world.commands,
    ]).toEqual([
      "services_failed",
      "service command docker compose up failed:\nno image",
      ["docker compose up"],
    ]);
  });

  // 準備を終えていない VM を、次の実行に使わせないため。
  test("does not count a sandbox as prepared when its setup fails", async () => {
    const world = setUp({
      config: DOCKER,
      opened: MADE,
      commandResults: { "bun install": [{ ok: false, output: "no lock" }] },
    });

    await world.start();

    expect(world.events).toEqual([
      "open",
      "sandbox: docker compose up",
      "sandbox: bun install",
    ]);
  });

  // 直しで compose のファイルを壊したときは、エージェントが直せる。
  test("has a service that stopped working fixed, instead of the checks", async () => {
    const world = setUp({
      config: DOCKER,
      opened: MADE,
      commandResults: {
        "docker compose up": [
          { ok: true, output: "" },
          { ok: false, output: "bad compose file" },
          { ok: true, output: "" },
        ],
      },
    });

    await world.start();

    expect(world.requests[1]?.prompt).toContain("bad compose file");
    expect(world.commands).toEqual([
      "docker compose up",
      "bun install",
      "docker compose up",
      "docker compose up",
      "bun lint",
      "bun test",
    ]);
  });

  test("goes on in the same sandbox, with its services started again", async () => {
    const world = setUp({ run: RESUMED, config: DOCKER, opened: KEPT });

    await world.start();

    expect([world.openings, world.events.slice(0, 3)]).toEqual([
      [["run-1", "resume"]],
      ["open", "sandbox: docker compose up", "sandbox: agent"],
    ]);
  });

  test("goes on when a service does not start again, and tells the agent", async () => {
    const world = setUp({
      run: RESUMED,
      config: DOCKER,
      opened: KEPT,
      commandResults: {
        "docker compose up": [
          { ok: false, output: "bad compose file" },
          { ok: true, output: "" },
        ],
      },
    });

    await world.start();

    expect(world.logged).toEqual([
      [
        "docker compose up failed when run run-1 went on:",
        new Error("bad compose file"),
      ],
    ]);
    expect(world.requests[0]?.prompt).toContain(
      `${CONTINUE_PROMPT}\n\n作業の環境を用意するときに、準備のコマンドが通りませんでした。`,
    );
    expect(world.created).toHaveLength(1);
  });

  // 前の実行の作業を持っているので、VM を開けないだけで捨てない。
  test("waits for input when no sandbox opens for a continuation", async () => {
    const world = setUp({
      run: {
        ...RUN,
        startSha: SHA,
        defaultBranch: "main",
        continuesRunId: "run-0",
      },
      stop: {
        id: "input-1",
        workItemId: "item-1",
        runId: "run-0",
        failureKind: "checks_failed",
        facts: null,
        factsUnreadable: false,
        brief: null,
        agentMessage: null,
        agentMessageTruncated: false,
        askedAt: NOW,
        note: null,
        answeredAt: NOW,
        answeredEntry: null,
        continuationRunId: "run-1",
        closedAt: null,
      },
      config: DOCKER,
      opened: { ok: false, detail: "refused: busy" },
    });

    await world.start();

    expect([
      world.parks.map(({ request }) => request.failureKind),
      world.statuses,
      world.cleanups,
    ]).toEqual([
      ["sandbox_failed"],
      [],
      ["patch /data/runs/run-1/changes.patch"],
    ]);
  });

  // 前の作業が壊した設定は、エージェントにしか直せない。準備を終えた印は、付けない。
  test("lets the agent fix what fails in a sandbox that had to be made again", async () => {
    const world = setUp({
      run: { ...RESUMED, sessionId: null },
      config: DOCKER,
      opened: MADE,
      commandResults: {
        "docker compose up": [
          { ok: false, output: "bad compose file" },
          { ok: true, output: "" },
        ],
        "bun install": [{ ok: false, output: "bad lockfile" }],
      },
    });

    await world.start();

    expect(world.requests[0]?.prompt).toContain(
      "$ docker compose up\nbad compose file\n\n$ bun install\nbad lockfile",
    );
    expect([world.events.includes("prepared"), world.created.length]).toEqual([
      false,
      1,
    ]);
  });

  // 前の続きの `setup` が通らなかった VM を、続けるセッションが使うとき。
  test("sets up a kept sandbox whose preparation did not end", async () => {
    const world = setUp({ run: RESUMED, config: DOCKER, opened: MADE });

    await world.start();

    expect([world.openings, world.events.slice(0, 4)]).toEqual([
      [["run-1", "resume"]],
      [
        "open",
        "sandbox: docker compose up",
        "sandbox: bun install",
        "prepared",
      ],
    ]);
  });

  test("sets up a sandbox that had to be made again", async () => {
    const world = setUp({
      run: { ...RESUMED, sessionId: null },
      config: DOCKER,
      opened: MADE,
    });

    await world.start();

    expect([world.openings, world.events.slice(0, 5)]).toEqual([
      [["run-1", "reuse"]],
      [
        "open",
        "sandbox: docker compose up",
        "sandbox: bun install",
        "prepared",
        "sandbox: agent",
      ],
    ]);
  });
});
