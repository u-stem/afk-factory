import { describe, expect, test } from "bun:test";

import { createCheckRegisteredExtensions } from "@/server/application/check-registered-extensions";
import {
  type CheckRepository,
  createCheckRepository,
  type RepositoryCheckOutcome,
} from "@/server/application/check-repository";
import { createFactoryHold } from "@/server/application/factory-hold";
import {
  type PausedRunFixture,
  toPausedRuns,
} from "@/server/application/paused-run.test-support";
import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type {
  FoundRepository,
  GithubAnswer,
} from "@/server/application/ports/github-repositories";
import type { ProductListItem } from "@/server/application/ports/product-repository";
import type { ProductStageRead } from "@/server/application/ports/product-stage";
import type { PullRequestIntakeStore } from "@/server/application/ports/pull-request-intake-store";
import type {
  RepoConfig,
  RepoConfigIssues,
} from "@/server/application/ports/repo-config";
import type {
  InReviewRun,
  NewRun,
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type {
  StatusChange,
  WorkItemRepository,
} from "@/server/application/ports/work-item-repository";
import { createProductExtensionChecks } from "@/server/application/product-extension-checks";
import {
  type ConfigRound,
  createRepositoryConfigs,
} from "@/server/application/repository-configs";
import { createStartBlocks } from "@/server/application/start-blocks";
import {
  createStartNextWorkItem,
  type StartNextWorkItem,
} from "@/server/application/start-next-work-item";
import {
  createUpdateRun,
  type UpdateRun,
} from "@/server/application/update-run";
import {
  AUTO_CONFLICT_ENTRY_BODY,
  type ChangeRequest,
  CONFLICT_ENTRY_BODY,
} from "@/server/domain/change-request";
import type { StageExtensions } from "@/server/domain/extension";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { InputRequest } from "@/server/domain/input-request";
import type { ProductExtension } from "@/server/domain/product";
import type { GithubRepository } from "@/server/domain/repository-access";
import {
  MAX_AUTO_RESUME_AGE_MS,
  MAX_AUTO_RESUMES_AFTER_STOP,
} from "@/server/domain/run";
import type {
  DockerProblem,
  StartBlockReason,
} from "@/server/domain/start-blocker";
import type { UpdateRecord } from "@/server/domain/update-run";
import { UNKNOWN_RESET_WAIT_MS } from "@/server/domain/usage-limit";
import type {
  WorkItem,
  WorkItemKind,
  WorkItemStatus,
} from "@/server/domain/work-item";
import type { SplitChild } from "@/server/domain/work-item-split";

const NOW = new Date("2026-12-03T09:00:00.000Z");
const LATER = new Date("2026-12-03T12:00:00.000Z");
const SHA = "a".repeat(40);
const NEW_SHA = "b".repeat(40);
const CONFIG_PATH = ".afktory/config.json";

const CONFIG: RepoConfig = {
  setup: [],
  checks: [{ name: "test", run: "bun test" }],
  prTemplate: null,
  protectedPaths: [],
  workflowChanges: "hold",
};

// 上限まで並べ、超えた分を件数で持つ、形の誤り。
const MANY_ISSUES: RepoConfigIssues = {
  items: [{ kind: "shape", path: "setup.0", problem: "invalid" }],
  omitted: 4,
};

const RUNNING: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-0",
  workItemId: "item-0",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-1",
  startedAt: NOW,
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
};

// 5時間の枠を 80% 使い、解除はまだ先。既定の設定(80%)では着手しない。
const HIGH_USAGE: RateLimitInfo = {
  status: "allowed_warning",
  resetsAt: null,
  limitType: "five_hour",
  observedAt: new Date("2026-12-03T09:00:00.000Z"),
  windows: [{ key: "five_hour", utilization: 0.8, resetsAt: LATER }],
};

// 利用の上限に達した知らせ。5時間の枠も使い切っている。
const REJECTED: RateLimitInfo = {
  status: "rejected",
  resetsAt: LATER,
  limitType: "five_hour",
  observedAt: new Date("2026-12-03T09:00:00.000Z"),
  windows: [{ key: "five_hour", utilization: 1, resetsAt: LATER }],
};

// 週の枠だけを持つアカウントで、週の枠を 90% 使い、解除はまだ先。既定の設定(週の枠は 90%)では着手しない。
const HIGH_WEEKLY_USAGE: RateLimitInfo = {
  status: "allowed",
  resetsAt: LATER,
  limitType: "seven_day",
  observedAt: new Date("2026-12-03T09:00:00.000Z"),
  windows: [{ key: "seven_day", utilization: 0.9, resetsAt: LATER }],
};

// 上限には達しておらず、使用率も低い。
const LOW_USAGE_WINDOWS: RateLimitInfo["windows"] = [
  { key: "five_hour", utilization: 0.1, resetsAt: LATER },
];

// gh にログインしている答えと、betterleaks を起動できた答えを使い回す長さ。
const FIVE_MINUTES_MS = 5 * 60 * 1000;

// 設定のファイルがなくて着手できない印のあるリポジトリを、調べ直さない長さ。
const RECHECK_WAIT_MS = 3 * 60 * 1000;

// 着手の確かめの間隔。
const TICK_MS = 15 * 1000;

type PullRequestTarget = NonNullable<
  ReturnType<PullRequestIntakeStore["findByWorkItem"]>
>;
type Candidate = ReturnType<WorkItemRepository["listStartCandidates"]>[number];
type SyncResult = Awaited<ReturnType<GitWorkspace["sync"]>>;
type IdleReason = Extract<
  Awaited<ReturnType<StartNextWorkItem>>,
  { idle: unknown }
>["idle"];

function candidate(
  id: string,
  position: number,
  overrides: Partial<Candidate> = {},
): Candidate {
  return {
    id,
    position,
    kind: "feature",
    status: "todo",
    productId: "web",
    repository: null,
    awaitsPatternJudgement: false,
    startAfter: null,
    ...overrides,
  };
}

function product(id: string, repositories: readonly string[]): ProductListItem {
  return { id, name: `Name of ${id}`, repositories };
}

// item-a は acme/web、item-b は acme/api を使う。
const ITEM_A = candidate("item-a", 0);
const ITEM_B = candidate("item-b", 1, { productId: "api" });
const CANDIDATES = [ITEM_A, ITEM_B];

const PRODUCTS = [product("web", ["acme/web"]), product("api", ["acme/api"])];

function workItem(id: string, overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    id,
    source: "ui",
    number: id === "item-a" ? 12 : 13,
    title: `Title of ${id}`,
    kind: "feature",
    description: "",
    productId: "web",
    repository: null,
    status: "todo",
    // パターンの判断は済んでいる。判断を待つタスクは、着手しないため。
    patternJudgedAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
    position: 0,
    effectiveProductId: "web",
    ...overrides,
  };
}

type Options = {
  settings?: Partial<FactorySettings>;
  /** 設計で分けたサブタスク。既定は、分けたサブタスクがない。 */
  splitChildren?: readonly SplitChild[];
  /** 親を答えるのに、サブタスクの行が親のサブタスクに見つからないタスクの、親の ID。既定は、ない。 */
  orphanedChildren?: Readonly<Record<string, string>>;
  /** 指摘だけの依頼の、ラベルの確かめの結果。`unchecked` は、まだ確かめていない。既定は、ラベルが付いている。 */
  findingLabel?: "present" | "gone" | "unchecked";
  /** PR のレビューの指摘の扱いが決まっていない、タスクの ID。 */
  reviewHeld?: readonly string[];
  /** gh にログインしているか。既定はログイン済み。 */
  ghLoggedIn?: boolean;
  /** codex にログインしているか。既定は、していない。 */
  codexLoggedIn?: boolean;
  /** betterleaks を起動できるか。既定は起動できる。 */
  leakScannerAvailable?: boolean;
  running?: Run;
  /** `running` のほかに、進行中の実行。同時に進める実行が2つ以上のときに使う。 */
  alsoRunning?: readonly Run[];
  /** 止めた後も流れが残っている実行。行は、止まった状態で残っている。 */
  draining?: readonly Run[];
  /** レビューのタスクが読む PR。タスクの ID ごと。 */
  pullRequests?: Readonly<Record<string, PullRequestTarget>>;
  /** 実行が VM を使うリポジトリ。 */
  dockerRepositories?: readonly string[];
  /** VM を使う準備の不足。テストが `problem` を書き換えると、次の確かめが、その答えになる。確かめた回数は、結果の `dockerChecks` にある。 */
  docker?: { problem: DockerProblem | null };
  /** 複製を最新にした後に、VM を使うと分かるリポジトリ。既定のブランチに `requires` が入った直後のとき。 */
  dockerAfterSync?: readonly string[];
  /** もう作ってある VM の大きさ。作業のフォルダを持つ実行の ID ごと。 */
  sandboxes?: Readonly<Record<string, number>>;
  /** claude のログインの答え。null は、読めなかったとき。 */
  login?: { loggedIn: boolean; expiresAt: Date | null } | null;
  inReview?: number;
  /** 人の答えを待っている、開いた入力待ちの止まりの数。既定は 0。 */
  unanswered?: number;
  rateLimit?: RateLimitInfo | null;
  /** 利用の上限の知らせを記録した時刻。既定は今。 */
  recordedAt?: Date;
  candidates?: readonly Candidate[];
  products?: readonly ProductListItem[];
  /** リポジトリの名前ごとの、GitHub の ID。ないリポジトリは、ID を持たない行として登録してある。 */
  githubIds?: Readonly<Record<string, string>>;
  /** リポジトリごとの、複製を最新にした結果。 */
  syncs?: Readonly<Record<string, SyncResult>>;
  /** リポジトリごとの、設定のファイルの中身。ないリポジトリには、ファイルがない。 */
  configs?: Readonly<Record<string, string>>;
  /** 消してあるタスクの ID。 */
  deleted?: readonly string[];
  /** 状態を移せないタスクの ID。 */
  unmovable?: readonly string[];
  /** 新しい作業の開始を止めているか。テストが `active` を書き換えると、確かめの途中で止める頼みが来たことになる。 */
  hold?: { active: boolean };
  /** 自動の更新を、予約できるか。呼ばれた回数は、結果の `automaticUpdates` にある。 */
  automaticUpdate?: boolean;
  /** 実行が動いている間に、自動の更新を予約できるか。省くと、`automaticUpdate` と同じ。 */
  updatePossible?: boolean;
  /** 自動の更新の本物。渡すと、`automaticUpdate` より先に使う。 */
  updateRun?: Pick<UpdateRun, "reserveAutomatic" | "canReserveAutomatic">;
  /** ブランチの空きを確かめたときに呼ぶ。確かめの途中で、止める頼みが来るなどを起こす。 */
  onBranchCheck?: () => void;
  /** タスクの読み直しに返す、候補の元の値からの変更。 */
  changed?: Partial<WorkItem>;
  /** ブランチの空きを確かめた後の読み直しに返す、タスクの変更。 */
  changedAfterBranchCheck?: Partial<WorkItem>;
  /** ブランチの空きを確かめた後に、消してあるタスクの ID。 */
  deletedAfterBranchCheck?: readonly string[];
  /** 複製を最新にした後に、消してあるタスクの ID。 */
  deletedAfterSync?: readonly string[];
  /** 複製を最新にするのにかかる時間(ミリ秒)。その分、時計を進める。 */
  syncTakesMs?: number;
  /** ブランチの空きを確かめた後の読み直しに返す、実行の数。 */
  runCountAfterBranchCheck?: number;
  /** 複製に、すでにあるブランチの名前。 */
  takenBranches?: readonly string[];
  runCount?: number;
  addRun?: () => void;
  runWorkItem?: () => Promise<void>;
  /** 一時停止の実行。 */
  paused?: readonly PausedRunFixture[];
  /** ブランチの空きを確かめた後に返す、一時停止の実行。確かめの途中で「再開」を押されたとき。 */
  pausedAfterBranchCheck?: readonly Run[];
  /** claude のログインを確かめた後に返す、一時停止の実行。確かめの await の間に、中止して元に戻されたとき。 */
  pausedAfterLogin?: readonly Run[];
  /** 止めた流れが、まだ動いているか。 */
  active?: boolean;
  /** リポジトリの名前ごとの、GitHub での確かめの答え。ないリポジトリは、同じ名前で使ってよいと答える。 */
  access?: Readonly<Record<string, RepositoryCheckOutcome>>;
  /** 確かめたときに、新しい名前に変わっていたリポジトリ。プロダクトの一覧の名前も、確かめた時点で書き換わる。 */
  renamedTo?: Readonly<Record<string, string>>;
  /** GitHub で確かめた後に返す、一時停止の実行。確かめを待つ間に、中止して元に戻されたとき。 */
  pausedAfterCheck?: readonly Run[];
  /** 状態ごとのタスクの数。確認待ちの調査の上限を確かめるときに渡す。 */
  statusCounts?: Partial<Record<WorkItemStatus, number>>;
  /** GitHub での確かめを差し替える。`access` と `renamedTo` より先に効く。 */
  checkRepository?: CheckRepository;
  /** 再開の前に、実行の名前を GitHub で引いた答え。なければ、確かめと同じ ID(R_1)のリポジトリと答える。 */
  runNameAnswer?: GithubAnswer<FoundRepository>;
  /** 全リポジトリの設定のファイルの確かめの偽物を差し替える。省くと、何もしない偽物。 */
  checkConfigs?: (round: ConfigRound) => Promise<void>;
  /** 並んでいる修正依頼。 */
  requests?: readonly ChangeRequest[];
  /** ブランチの空きを確かめた後に返す、並んでいる修正依頼。確かめの途中で依頼が出されたとき。 */
  requestsAfterBranchCheck?: readonly ChangeRequest[];
  /** 確認待ちのタスクの、今の PR を作った実行。新しい順。 */
  origins?: readonly InReviewRun[];
  /** レビューの CI の終わりを待つタスクの ID。 */
  waitsForCi?: readonly string[];
  /** パターンの判断の途中のタスクの ID。 */
  judging?: readonly string[];
  /** ブランチの空きを確かめた後に、パターンの判断の途中になったタスクの ID。 */
  judgingAfterBranchCheck?: readonly string[];
  /** タスクの読み直しに返す値の、タスクごとの上書き。 */
  items?: Readonly<Record<string, Partial<WorkItem>>>;
  /** 修正の実行を始められない(依頼が取り下げられたか、タスクが確認待ちでなくなった)。 */
  revisionUnstartable?: boolean;
  /** プロダクトの ID ごとの、結んである拡張リポジトリの正式な表記。ないプロダクトは、結んでいない。 */
  extensions?: Readonly<Record<string, string>>;
  /** 拡張リポジトリごとの、中身を読んだ結果。ないものは、何も持たない正しい拡張。 */
  extensionStages?: Readonly<Record<string, ProductStageRead>>;
  /**
   * 拡張リポジトリの GitHub の ID ごとの、ID で引いた答え。ないものは、使ってよい、同じ名前のリポジトリ。
   * 結んである拡張リポジトリの ID は、最初の名前に `X_` を付けたもの。改名しても変わらない。
   */
  extensionAnswers?: Readonly<Record<string, GithubAnswer<FoundRepository>>>;
  /**
   * 拡張リポジトリを GitHub で引いている間に呼ぶ。どちらの引数も、プロダクトの ID ごとの値を書き換えられる。
   * `links` は、結んである拡張リポジトリの名前。書き換えても ID は変わらず、消すと、結び付きが外れる。
   * `relinks` は、ID も含めて、別の拡張リポジトリに結び直すときに入れる。`links` より優先する。
   */
  onExtensionLookup?: (
    links: Record<string, string>,
    relinks: Record<string, ProductExtension>,
  ) => void;
  /** ブランチの空きを確かめた後に、プロダクトの ID ごとに結び直す拡張リポジトリの名前。確かめの途中で結び直されたとき。 */
  relinkAfterBranchCheck?: Readonly<Record<string, string>>;
  /** 人が答えた後で、続きの実行を始めていない入力待ちの止まり。答えた古い順。 */
  answered?: readonly InputRequest[];
  /** ブランチの空きを確かめた後に返す、答えた止まり。確かめの途中で答えが入ったとき。 */
  answeredAfterBranchCheck?: readonly InputRequest[];
  /** GitHub で確かめた後に返す、答えた止まり。確かめを待つ間に、中止かやり直しで、答えが消えたとき。 */
  answeredAfterCheck?: readonly InputRequest[];
  /** タスクごとの実行。新しい順。 */
  itemRuns?: Readonly<Record<string, readonly Run[]>>;
  /** 続きの実行を始められない(止まりが答え済みで開いていないか、タスクが入力待ちでなくなった)。 */
  continuationUnstartable?: boolean;
};

// 拡張リポジトリの既定のブランチの先頭。
const EXTENSION_SHA = "e".repeat(40);

// 何も持たない、正しい拡張。
const EMPTY_EXTENSION: ProductStageRead = {
  ok: true,
  stage: {
    stage: "product",
    sha: EXTENSION_SHA,
    instructions: [],
    skills: [],
    agents: [],
    mcpServers: {},
    allow: [],
    deny: [],
    reserved: [],
    skipped: [],
  },
};

// 初期設定のタスクに渡す本体の、予約した名前だけを持つ偽物。
const FACTORY_SETUP_STAGE: StageExtensions = {
  ...EMPTY_EXTENSION.stage,
  stage: "factory",
  sha: null,
  reserved: ["initial-setup"],
};

// 名前で引いたリポジトリの答え。ID は、偽の確かめが使ってよいと答えるリポジトリと同じ R_1 にする。
function foundByName(
  fullName: string,
  githubId = "R_1",
): GithubAnswer<FoundRepository> {
  return {
    ok: true,
    value: {
      viewerLogin: "kumo-labs",
      repository: {
        githubId,
        fullName,
        isPrivate: false,
        isArchived: false,
        permission: "WRITE",
        owner: { kind: "organization", login: "acme", viewerIsMember: true },
      },
    },
  };
}

// 偽の ports で着手を組み立て、呼び出しと書き込みを記録する。
function setUp(options: Options = {}) {
  const blocks = createStartBlocks();
  const added: NewRun[] = [];
  // 状態ごとの数を数えるときに渡された、種別の絞り込み。
  const countedKinds: (readonly WorkItemKind[] | undefined)[] = [];
  const updates: [string, RunChanges][] = [];
  const statuses: [string, WorkItemStatus, WorkItemStatus][] = [];
  const changes: StatusChange[] = [];
  const synced: string[] = [];
  const read: string[] = [];
  const started: string[] = [];
  const errors: unknown[] = [];
  const settled = { count: 0 };
  // 保存先を読んだ回数。
  const reads = { listRunning: 0 };
  const recorded: Awaited<ReturnType<StartNextWorkItem>>[] = [];
  const automaticUpdates = { asked: 0 };
  // テストが書き換える。gh の答えと、時計と、gh に確かめた回数。
  const branchChecks: [string, string][] = [];
  const dockerChecks: (DockerProblem | null)[] = [];
  const dockerProblem: { known: DockerProblem | null } = { known: null };
  // テストが書き換える、着手の候補。
  const listed = { candidates: options.candidates ?? CANDIDATES };
  const candidateValues = (id: string) => {
    const found = listed.candidates.find((c) => c.id === id);
    return found === undefined
      ? {}
      : {
          kind: found.kind,
          productId: found.productId,
          repository: found.repository,
          status: found.status,
        };
  };
  const hold = options.hold ?? { active: false };
  // レビューの CI の待ちに尋ねたタスクと、待ちを終えたタスクと、残した候補。
  const ciWaits: string[] = [];
  const ciSettled: string[] = [];
  const ciKept: string[][] = [];
  const gh = { loggedIn: options.ghLoggedIn ?? true, checks: 0 };
  const codex = { loggedIn: options.codexLoggedIn === true, checks: 0 };
  const leakScanner = {
    available: options.leakScannerAvailable ?? true,
    checks: 0,
  };
  const claude = { logins: 0 };
  const clock = { now: NOW };
  // 確かめを頼んだ、プロダクトの ID とリポジトリの名前。
  const checked: [string | null, string][] = [];
  // 再開の前に、GitHub で引いた実行の名前。
  const lookedUp: string[] = [];
  // 確かめを頼んだときの、覚えた結果を使ってよいかの指定。
  const checkOptions: unknown[] = [];
  // 実行の名前を引いたときに、一時停止のタスク(item-p)に付いていた印。印がちらつかないかを見るため。
  const marksAtLookup: unknown[] = [];
  // テストが書き換える、実行の名前を引いた答え。
  const runNameAnswer = { current: options.runNameAnswer };
  // テストが書き換える、リポジトリごとの確かめの答え。
  const accessAnswers: Record<string, RepositoryCheckOutcome> = {
    ...options.access,
  };
  // 確かめの改名で書き換わる、プロダクトの一覧。
  const listedProducts = { list: options.products ?? PRODUCTS };
  // テストが書き換える、リポジトリごとの複製の結果。
  const syncResults: Record<string, SyncResult> = { ...options.syncs };
  // テストが書き換える、リポジトリごとの設定のファイルの中身。
  const configs: Record<string, string> = {
    ...(options.configs ?? { "acme/web": "config", "acme/api": "config" }),
  };
  // 全リポジトリの設定のファイルの確かめを頼んだ回数。
  const configChecks = { count: 0 };
  // 修正の実行を始めた書き込み。
  const revisions: Parameters<WorkItemRepository["startRevision"]>[0][] = [];
  // 続きの実行を始めた書き込み。
  const continuations: Parameters<
    WorkItemRepository["startContinuation"]
  >[0][] = [];

  // 拡張リポジトリの確かめは、実物の記憶に、偽の複製と偽の読み出しをつないで使う。
  const extensionReads: string[] = [];
  // テストが書き換える、拡張リポジトリごとの、中身を読んだ結果。
  const extensionStages: Record<string, ProductStageRead> = {
    ...options.extensionStages,
  };
  // プロダクトの ID ごとの、結んである拡張リポジトリの名前。改名の書き戻しで書き換わる。
  const links: Record<string, string> = { ...options.extensions };
  // 結んだときの名前から決めた、GitHub の ID。改名しても変わらない。
  const idOf = (productId: string) => `X_${options.extensions?.[productId]}`;
  // テストが書き換える、拡張リポジトリの ID ごとの、ID で引いた答え。
  const extensionAnswers: Record<string, GithubAnswer<FoundRepository>> = {
    ...options.extensionAnswers,
  };
  const extensionLookups: string[] = [];
  const extensionRenames: [string, string][] = [];
  // `onExtensionLookup` が書き換える、確かめている間に結び直された拡張リポジトリ。
  const relinks: Record<string, ProductExtension> = {};
  const linkOf = (productId: string) => {
    const meanwhile = relinks[productId];
    if (meanwhile !== undefined) return meanwhile;
    const relinked =
      branchChecks.length > 0
        ? options.relinkAfterBranchCheck?.[productId]
        : undefined;
    if (relinked !== undefined) {
      return { fullName: relinked, githubId: `X_${relinked}` };
    }
    const fullName = links[productId];
    return fullName === undefined
      ? null
      : { fullName, githubId: idOf(productId) };
  };
  const extensionChecks = createProductExtensionChecks({
    countError: () => {},
    github: {
      findById: async (githubId) => {
        extensionLookups.push(githubId);
        options.onExtensionLookup?.(links, relinks);
        return (
          extensionAnswers[githubId] ?? foundByName(githubId.slice(2), githubId)
        );
      },
    },
    renameExtension: (githubId, fullName) => {
      extensionRenames.push([githubId, fullName]);
      for (const productId of Object.keys(links)) {
        if (idOf(productId) === githubId) links[productId] = fullName;
      }
    },
    git: {
      sync: async (fullName) => {
        synced.push(fullName);
        return (
          syncResults[fullName] ?? {
            ok: true,
            defaultBranch: "main",
            sha: EXTENSION_SHA,
          }
        );
      },
    },
    readStage: async (fullName) => {
      extensionReads.push(fullName);
      return extensionStages[fullName] ?? EMPTY_EXTENSION;
    },
    factorySetupStage: FACTORY_SETUP_STAGE,
    clock: { now: () => clock.now },
    onError: (error) => {
      errors.push(error);
    },
  });

  const splitChildren = options.splitChildren ?? [];
  const startNext = createStartNextWorkItem({
    splits: {
      findParentOf: (id) =>
        options.orphanedChildren?.[id] ??
        splitChildren.find((child) => child.childId === id)?.parentId,
      // ごみ箱のサブタスクは、削除したとするタスク(`deleted`)である。状態は、候補を決めたときの値と `items` から読む。
      listChildStates: (parentId) =>
        splitChildren
          .filter((child) => child.parentId === parentId)
          .map((child) => ({
            ...child,
            status: workItem(child.childId, {
              ...candidateValues(child.childId),
              ...options.items?.[child.childId],
            }).status,
            deleted: options.deleted?.includes(child.childId) === true,
          })),
    },
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        autoRun: true,
        // 指摘だけの依頼は、「PR のレビュー」が入っているときだけ始まる。
        pullRequestReview: true,
        ...options.settings,
      }),
    },
    runs: {
      listRunning: () => {
        reads.listRunning += 1;
        return [
          ...(options.running === undefined ? [] : [options.running]),
          ...(options.alsoRunning ?? []),
        ];
      },
      findById: (id) =>
        [
          ...(options.running === undefined ? [] : [options.running]),
          ...(options.alsoRunning ?? []),
          ...(options.draining ?? []),
        ].find((run) => run.id === id),
      listInReview: () => options.origins ?? [],
      listPaused: () => {
        if (checked.length > 0 && options.pausedAfterCheck !== undefined) {
          return toPausedRuns(options.pausedAfterCheck);
        }
        if (
          branchChecks.length > 0 &&
          options.pausedAfterBranchCheck !== undefined
        ) {
          return toPausedRuns(options.pausedAfterBranchCheck);
        }
        if (claude.logins > 0 && options.pausedAfterLogin !== undefined) {
          return toPausedRuns(options.pausedAfterLogin);
        }
        return toPausedRuns(options.paused ?? []);
      },
      listByWorkItem: (id) => options.itemRuns?.[id] ?? [],
      countByWorkItem: () =>
        branchChecks.length > 0 &&
        options.runCountAfterBranchCheck !== undefined
          ? options.runCountAfterBranchCheck
          : (options.runCount ?? 0),
      add:
        options.addRun ??
        ((run) => {
          added.push(run);
        }),
      update: (id, changes) => {
        updates.push([id, changes]);
        return true;
      },
    },
    workItems: {
      listStartCandidates: () => listed.candidates,
      countByStatus: (status, kinds) => {
        countedKinds.push(kinds);
        return options.statusCounts?.[status] ?? 0;
      },
      findById: (id) =>
        options.deleted?.includes(id) === true ||
        (branchChecks.length > 0 &&
          options.deletedAfterBranchCheck?.includes(id) === true) ||
        (synced.length > 0 && options.deletedAfterSync?.includes(id) === true)
          ? undefined
          : workItem(id, {
              // 候補を決めたときの値。変えるときは、`changed` で上書きする。
              ...candidateValues(id),
              ...options.items?.[id],
              ...options.changed,
              ...(branchChecks.length > 0
                ? options.changedAfterBranchCheck
                : {}),
            }),
      setStatus: (id, from, to, change) => {
        statuses.push([id, from, to]);
        changes.push(change);
        return options.unmovable?.includes(id) !== true;
      },
      startRevision: (input) => {
        revisions.push(input);
        return options.revisionUnstartable !== true;
      },
      startContinuation: (input) => {
        continuations.push(input);
        return options.continuationUnstartable !== true;
      },
      countOpenPullRequests: () => options.inReview ?? 0,
    },
    changeRequests: {
      listQueued: () =>
        branchChecks.length > 0 &&
        options.requestsAfterBranchCheck !== undefined
          ? options.requestsAfterBranchCheck
          : (options.requests ?? []),
    },
    inputRequests: {
      countUnanswered: () => options.unanswered ?? 0,
      listAnswered: () => {
        if (checked.length > 0 && options.answeredAfterCheck !== undefined) {
          return options.answeredAfterCheck;
        }
        if (
          branchChecks.length > 0 &&
          options.answeredAfterBranchCheck !== undefined
        ) {
          return options.answeredAfterBranchCheck;
        }
        return options.answered ?? [];
      },
    },
    pullRequests: { findByWorkItem: (id) => options.pullRequests?.[id] },
    usesDocker: (repository) =>
      options.dockerRepositories?.includes(repository) === true ||
      (synced.includes(repository) &&
        options.dockerAfterSync?.includes(repository) === true),
    sandboxes: {
      sharedByOf: (ownerId) => options.sandboxes?.[ownerId] ?? null,
    },
    docker: {
      refresh: async () => {
        dockerProblem.known = options.docker?.problem ?? null;
        dockerChecks.push(dockerProblem.known);
      },
      problem: () => dockerProblem.known,
      dismiss: () => {
        dockerProblem.known = null;
      },
    },
    products: {
      list: () => [...listedProducts.list],
      findById: (id) => {
        const listed = listedProducts.list.find((item) => item.id === id);
        return listed === undefined
          ? undefined
          : {
              id: listed.id,
              name: listed.name,
              createdAt: NOW,
              updatedAt: NOW,
              extension: linkOf(listed.id),
              workItemCount: 0,
              repositories: listed.repositories.map((fullName) => ({
                id: `row-${fullName}`,
                fullName,
                githubId: options.githubIds?.[fullName] ?? null,
              })),
            };
      },
    },
    status: {
      login: async () => {
        claude.logins += 1;
        return options.login === null
          ? undefined
          : (options.login ?? { loggedIn: true, expiresAt: LATER });
      },
      lastRateLimit: () =>
        options.rateLimit == null
          ? null
          : { info: options.rateLimit, recordedAt: options.recordedAt ?? NOW },
    },
    git: {
      branchTaken: async (fullName, branch) => {
        branchChecks.push([fullName, branch]);
        options.onBranchCheck?.();
        return options.takenBranches?.includes(branch) === true;
      },
    },
    ghLogin: {
      check: async () => {
        gh.checks += 1;
        return gh.loggedIn;
      },
    },
    codexLogin: {
      check: async () => {
        codex.checks += 1;
        return codex.loggedIn ? "logged_in" : "logged_out";
      },
    },
    leakScanner: {
      available: async () => {
        leakScanner.checks += 1;
        return leakScanner.available;
      },
    },
    checkRepository:
      options.checkRepository ??
      (async (productId, fullName, checkOption) => {
        checked.push([productId, fullName]);
        checkOptions.push(checkOption);
        const renamed = options.renamedTo?.[fullName];
        if (renamed !== undefined) {
          // 保存先が、確かめと同じトランザクションで名前を書き戻すのをまねる。
          listedProducts.list = listedProducts.list.map((listed) => ({
            ...listed,
            repositories: listed.repositories.map((name) =>
              name === fullName ? renamed : name,
            ),
          }));
          return { kind: "allowed", fullName: renamed, githubId: "R_1" };
        }
        return (
          accessAnswers[fullName] ?? {
            kind: "allowed",
            fullName,
            githubId: "R_1",
          }
        );
      }),
    github: {
      findByName: async (fullName) => {
        lookedUp.push(fullName);
        marksAtLookup.push(blocks.get("item-p"));
        return runNameAnswer.current ?? foundByName(fullName);
      },
    },
    configs: createRepositoryConfigs({
      git: {
        sync: async (fullName) => {
          synced.push(fullName);
          clock.now = new Date(
            clock.now.getTime() + (options.syncTakesMs ?? 0),
          );
          return (
            syncResults[fullName] ?? {
              ok: true,
              defaultBranch: "main",
              sha: SHA,
            }
          );
        },
        readFile: async (fullName, sha, path) => {
          read.push(`${fullName}@${sha}:${path}`);
          return configs[fullName];
        },
      },
      parseRepoConfig: (text) => {
        if (text === undefined) return { kind: "missing" };
        if (text === "config") return { kind: "present", config: CONFIG };
        if (text === "many issues")
          return { kind: "invalid", issues: MANY_ISSUES };
        return {
          kind: "invalid",
          issues: { items: [{ kind: "json" }], omitted: 0 },
        };
      },
      clock: { now: () => clock.now },
      onError: (error) => {
        errors.push(error);
      },
    }),
    checkConfigs: async (round) => {
      configChecks.count += 1;
      await options.checkConfigs?.(round);
    },
    extensionChecks,
    checkExtensions: createCheckRegisteredExtensions({
      products: {
        listLiveExtensions: () =>
          Object.entries(links).map(([productId, fullName]) => ({
            fullName,
            githubId: idOf(productId),
          })),
      },
      checks: extensionChecks,
      blocks,
    }),
    blocks,
    reviewCiWait: {
      waits: async (id) => {
        ciWaits.push(id);
        return options.waitsForCi?.includes(id) === true;
      },
      settle: (id) => {
        ciSettled.push(id);
      },
      keepOnly: (ids) => {
        ciKept.push([...ids]);
      },
    },
    hold: { active: () => hold.active },
    update: options.updateRun ?? {
      reserveAutomatic: () => {
        automaticUpdates.asked += 1;
        return options.automaticUpdate === true;
      },
      canReserveAutomatic: () =>
        options.updatePossible ?? options.automaticUpdate === true,
    },
    patternJudging: {
      isJudging: (id) =>
        options.judging?.includes(id) === true ||
        (branchChecks.length > 0 &&
          options.judgingAfterBranchCheck?.includes(id) === true),
    },
    findingHolds: {
      labelOf: () =>
        options.findingLabel === "unchecked"
          ? undefined
          : (options.findingLabel ?? "present"),
    },
    reviewHold: ({ workItemId }) =>
      options.reviewHeld?.includes(workItemId) === true,
    state: {
      record: (result) => {
        recorded.push(result);
      },
    },
    clock: { now: () => clock.now },
    ids: { generate: () => "run-1" },
    control: {
      activeRunIds: () => [
        ...(options.running === undefined ? [] : [options.running.id]),
        ...(options.alsoRunning ?? []).map((run) => run.id),
        ...(options.draining ?? []).map((run) => run.id),
        // 行のない流れ。どのリポジトリを使うかも分からないので、どこで書いているか分からない実行として数える。
        ...(options.active === true ? ["run-flow"] : []),
      ],
    },
    runWorkItem:
      options.runWorkItem ??
      (async (runId) => {
        started.push(runId);
      }),
    onRunSettled: () => {
      settled.count += 1;
    },
    onError: (error) => {
      errors.push(error);
    },
  });

  return {
    startNext,
    reads,
    ciWaits,
    ciSettled,
    ciKept,
    gh,
    codex,
    hold,
    leakScanner,
    clock,
    listed,
    syncResults,
    configs,
    branchChecks,
    dockerChecks,
    dockerProblem,
    blocks,
    added,
    countedKinds,
    updates,
    statuses,
    changes,
    synced,
    read,
    started,
    errors,
    recorded,
    automaticUpdates,
    settled,
    checked,
    lookedUp,
    checkOptions,
    marksAtLookup,
    runNameAnswer,
    accessAnswers,
    configChecks,
    revisions,
    continuations,
    extensionReads,
    extensionStages,
    extensionChecks,
    extensionAnswers,
    extensionLookups,
    extensionRenames,
    links,
  };
}

// 「再開」を押された、一時停止の実行。止めてから5分経っている。
const PAUSED: Run = {
  ...RUNNING,
  id: "run-p",
  workItemId: "item-p",
  result: "paused",
  pauseReason: "user",
  pausedAt: new Date(NOW.getTime() - 5 * 60_000),
  resumeRequestedAt: new Date(NOW.getTime() - 60_000),
};
const PAUSED_ITEM = candidate("item-p", 9, { status: "paused" });
const WITH_PAUSED: Options = {
  paused: [PAUSED],
  candidates: [ITEM_A, PAUSED_ITEM],
};

describe("checking the extension repository", () => {
  const LINKED: Options = {
    candidates: [ITEM_A],
    extensions: { web: "acme/kit" },
  };
  const BROKEN: ProductStageRead = {
    ok: false,
    issues: [{ file: "mcp.json", problem: "not_json" }],
  };

  test("starts an item whose extension repository is valid", async () => {
    const { startNext } = setUp(LINKED);

    expect(await startNext()).toEqual({ started: "item-a" });
  });

  test("syncs the extension repository and the work repository once each", async () => {
    const { startNext, synced } = setUp(LINKED);

    await startNext();

    expect(synced.toSorted()).toEqual(["acme/kit", "acme/web"]);
  });

  test("syncs an extension repository once per check, however many items and the sweep want it", async () => {
    const { startNext, synced } = setUp({
      candidates: [ITEM_A, candidate("item-c", 2)],
      extensions: { web: "acme/kit" },
      extensionStages: { "acme/kit": BROKEN },
    });

    await startNext();

    expect(synced.filter((name) => name === "acme/kit")).toEqual(["acme/kit"]);
  });

  test("checks nothing for a product without an extension repository", async () => {
    const { startNext, extensionReads } = setUp({ candidates: [ITEM_A] });

    await startNext();

    expect(extensionReads).toEqual([]);
  });

  test("marks the item and starts nothing when the extension repository is invalid", async () => {
    const { startNext, blocks } = setUp({
      ...LINKED,
      extensionStages: { "acme/kit": BROKEN },
    });

    const result = await startNext();

    expect([result, blocks.get("item-a")]).toEqual([
      { idle: "nothing_to_start" },
      {
        reason: "extension_invalid",
        githubId: "X_acme/kit",
        issues: {
          items: [{ file: "mcp.json", problem: "not_json" }],
          omitted: 0,
        },
      },
    ]);
  });

  test("marks the item when the extension repository cannot be synced", async () => {
    const { startNext, blocks } = setUp({
      ...LINKED,
      syncs: { "acme/kit": { ok: false, detail: "not found" } },
    });

    await startNext();

    expect(blocks.get("item-a")).toEqual({
      reason: "extension_unavailable",
      githubId: "X_acme/kit",
    });
  });

  test("starts the next item of a product that has no extension when this one is blocked", async () => {
    const { startNext } = setUp({
      candidates: [ITEM_A, ITEM_B],
      extensions: { web: "acme/kit" },
      extensionStages: { "acme/kit": BROKEN },
    });

    expect(await startNext()).toEqual({ started: "item-b" });
  });

  test("starts nothing when the config is missing, whatever the extension repository says", async () => {
    const { startNext } = setUp({ ...LINKED, configs: {} });

    expect(await startNext()).toEqual({ idle: "nothing_to_start" });
  });

  test("keeps the config mark when both are wrong", async () => {
    const { startNext, blocks } = setUp({
      ...LINKED,
      configs: {},
      extensionStages: { "acme/kit": BROKEN },
    });

    await startNext();

    expect(blocks.get("item-a")?.reason).toBe("missing_config");
  });

  test("removes the mark of an item whose extension repository was fixed", async () => {
    const { startNext, blocks } = setUp(LINKED);
    blocks.set("item-a", {
      reason: "extension_invalid",
      githubId: "X_acme/kit",
      issues: {
        items: [{ file: "mcp.json", problem: "not_json" }],
        omitted: 0,
      },
    });

    await startNext();

    expect(blocks.list()).toEqual([]);
  });

  test("removes the mark of an item whose product no longer has an extension repository", async () => {
    const { startNext, blocks } = setUp({ candidates: [ITEM_A] });
    blocks.set("item-a", {
      reason: "extension_unavailable",
      githubId: "X_acme/kit",
    });

    await startNext();

    expect(blocks.list()).toEqual([]);
  });

  test("keeps the extension mark through the check of the repository", async () => {
    const { startNext, blocks } = setUp({
      ...LINKED,
      extensionStages: { "acme/kit": BROKEN },
    });

    await startNext();
    await startNext();

    expect(blocks.get("item-a")?.reason).toBe("extension_invalid");
  });

  describe("the recheck wait", () => {
    test("does not sync a blocked item's extension repository again within the wait", async () => {
      const { startNext, synced, clock } = setUp({
        ...LINKED,
        extensionStages: { "acme/kit": BROKEN },
      });
      await startNext();
      clock.now = new Date(clock.now.getTime() + TICK_MS);

      await startNext();

      expect(synced.filter((name) => name === "acme/kit")).toEqual([
        "acme/kit",
      ]);
    });

    test("keeps the mark within the wait", async () => {
      const { startNext, blocks, clock } = setUp({
        ...LINKED,
        extensionStages: { "acme/kit": BROKEN },
      });
      await startNext();
      clock.now = new Date(clock.now.getTime() + TICK_MS);

      await startNext();

      expect(blocks.get("item-a")?.reason).toBe("extension_invalid");
    });

    test("syncs again after the wait and clears the mark when it passes", async () => {
      const world = setUp({
        ...LINKED,
        extensionStages: { "acme/kit": BROKEN },
      });
      await world.startNext();
      world.clock.now = new Date(world.clock.now.getTime() + RECHECK_WAIT_MS);
      // 拡張リポジトリを直す。直したコミットが、既定のブランチの先頭になる。
      world.extensionStages["acme/kit"] = EMPTY_EXTENSION;
      world.syncResults["acme/kit"] = {
        ok: true,
        defaultBranch: "main",
        sha: "f".repeat(40),
      };

      expect(await world.startNext()).toEqual({ started: "item-a" });
    });

    test("does not make an item wait that shares an extension repository with a free item", async () => {
      const { startNext, blocks, clock, extensionChecks } = setUp({
        candidates: [ITEM_A, candidate("item-c", 2)],
        extensions: { web: "acme/kit" },
        extensionStages: { "acme/kit": BROKEN },
      });
      await startNext();
      blocks.delete("item-c");
      clock.now = new Date(clock.now.getTime() + TICK_MS);

      await startNext();

      expect(extensionChecks.last("X_acme/kit")?.kind).toBe("checked");
    });
  });

  test("reads the extension repository of a paused item's product only for items to start", async () => {
    const { startNext, extensionReads } = setUp({
      ...WITH_PAUSED,
      extensions: { web: "acme/kit" },
    });

    await startNext();

    expect(extensionReads.length).toBeLessThanOrEqual(1);
  });

  test("sweeps the extension repositories even when there is no item to start", async () => {
    const { startNext, blocks, extensionChecks } = setUp({
      candidates: [],
      extensions: { web: "acme/kit" },
      extensionStages: { "acme/kit": BROKEN },
    });

    await startNext();

    expect([blocks.list(), extensionChecks.last("X_acme/kit")?.kind]).toEqual([
      [],
      "checked",
    ]);
  });

  test("sweeps the extension repositories while auto-run is off", async () => {
    const { startNext, extensionChecks } = setUp({
      settings: { autoRun: false },
      candidates: [],
      extensions: { web: "acme/kit" },
    });

    await startNext();

    expect(extensionChecks.last("X_acme/kit")?.kind).toBe("checked");
  });
});

describe("re-validating the extension repository by its GitHub id", () => {
  const LINKED: Options = {
    candidates: [ITEM_A],
    extensions: { web: "acme/kit" },
  };
  const KIT_ID = "X_acme/kit";
  const BROKEN: ProductStageRead = {
    ok: false,
    issues: [{ file: "mcp.json", problem: "not_json" }],
  };

  // ID で引いた、使ってよい拡張リポジトリに、`overrides` を重ねた答え。null は、見つからない。
  function answer(
    overrides: Partial<GithubRepository> | null,
  ): GithubAnswer<FoundRepository> {
    const found = foundByName("acme/kit", KIT_ID);
    if (!found.ok) return found;
    return {
      ok: true,
      value: {
        ...found.value,
        repository:
          overrides === null || found.value.repository === null
            ? null
            : { ...found.value.repository, ...overrides },
      },
    };
  }

  test("asks GitHub by the id the product links, and starts when it is usable", async () => {
    const world = setUp(LINKED);

    const result = await world.startNext();

    expect([result, world.extensionLookups]).toEqual([
      { started: "item-a" },
      [KIT_ID],
    ]);
  });

  test.each<[string, GithubAnswer<FoundRepository>]>([
    [
      "transferred to an owner outside",
      answer({ owner: { kind: "user", login: "someone" } }),
    ],
    ["archived", answer({ isArchived: true })],
    ["without the push permission", answer({ permission: "READ" })],
    ["gone", answer(null)],
  ])(
    "blocks the item when the extension repository is %s",
    async (_case, found) => {
      const world = setUp({ ...LINKED, extensionAnswers: { [KIT_ID]: found } });

      const result = await world.startNext();

      expect([result, world.blocks.get("item-a"), world.added]).toEqual([
        { idle: "nothing_to_start" },
        { reason: "extension_denied", githubId: "X_acme/kit" },
        [],
      ]);
    },
  );

  test("neither syncs nor reads an extension repository that was denied", async () => {
    const world = setUp({
      ...LINKED,
      extensionAnswers: { [KIT_ID]: answer({ isArchived: true }) },
    });

    await world.startNext();

    expect([world.synced, world.extensionReads]).toEqual([["acme/web"], []]);
  });

  test("remembers why it was denied, for the row of the settings screen", async () => {
    const world = setUp({
      ...LINKED,
      extensionAnswers: {
        [KIT_ID]: answer({ owner: { kind: "user", login: "someone" } }),
      },
    });

    await world.startNext();

    expect(world.extensionChecks.last(KIT_ID)).toEqual({
      kind: "denied",
      reason: "owner_outside",
    });
  });

  test("starts the item of a product whose extension repository is usable", async () => {
    const world = setUp({
      candidates: [ITEM_A, ITEM_B],
      extensions: { web: "acme/kit" },
      extensionAnswers: { [KIT_ID]: answer({ isArchived: true }) },
    });

    expect(await world.startNext()).toEqual({ started: "item-b" });
  });

  test("removes the mark when the extension repository is usable again", async () => {
    const world = setUp({
      ...LINKED,
      extensionAnswers: { [KIT_ID]: answer({ isArchived: true }) },
    });
    await world.startNext();
    world.clock.now = new Date(world.clock.now.getTime() + RECHECK_WAIT_MS);
    delete world.extensionAnswers[KIT_ID];

    expect(await world.startNext()).toEqual({ started: "item-a" });
  });

  test("marks the item as denied once a repository that could not be synced is denied", async () => {
    const world = setUp({
      ...LINKED,
      syncs: { "acme/kit": { ok: false, detail: "offline" } },
    });
    await world.startNext();
    const before = world.blocks.get("item-a")?.reason;
    // 使ってよいと確かめた答えを使い回す10分が過ぎてから、GitHub に問い合わせ直す。
    world.clock.now = new Date(world.clock.now.getTime() + 10 * 60_000);
    world.extensionAnswers[KIT_ID] = answer({ isArchived: true });

    await world.startNext();

    expect([before, world.blocks.get("item-a")?.reason]).toEqual([
      "extension_unavailable",
      "extension_denied",
    ]);
  });

  test("marks the item as unavailable once a denied repository is usable but cannot be synced", async () => {
    const world = setUp({
      ...LINKED,
      extensionAnswers: { [KIT_ID]: answer({ isArchived: true }) },
      syncs: { "acme/kit": { ok: false, detail: "offline" } },
    });
    await world.startNext();
    const before = world.blocks.get("item-a")?.reason;
    world.clock.now = new Date(world.clock.now.getTime() + RECHECK_WAIT_MS);
    delete world.extensionAnswers[KIT_ID];

    await world.startNext();

    expect([before, world.blocks.get("item-a")?.reason]).toEqual([
      "extension_denied",
      "extension_unavailable",
    ]);
  });

  describe("when the check of the start does not reach a marked item", () => {
    const UNAVAILABLE = {
      reason: "extension_unavailable",
      githubId: "X_acme/kit",
    } as const;
    const DENIED = {
      reason: "extension_denied",
      githubId: "X_acme/kit",
    } as const;

    test.each<[string, Options]>([
      [
        "a review waits for the CI",
        {
          candidates: [candidate("item-a", 1, { kind: "review" })],
          waitsForCi: ["item-a"],
        },
      ],
      ["auto-run is off", { settings: { autoRun: false } }],
    ])("follows the sweep while %s", async (_case, options) => {
      const world = setUp({
        ...LINKED,
        ...options,
        extensionAnswers: { [KIT_ID]: answer({ isArchived: true }) },
      });
      world.blocks.set("item-a", UNAVAILABLE);

      await world.startNext();

      expect(world.blocks.get("item-a")).toEqual(DENIED);
    });

    test("follows the check of another item that shares the extension repository", async () => {
      const world = setUp({
        ...LINKED,
        candidates: [
          candidate("item-a", 1, { kind: "review" }),
          candidate("item-c", 2),
        ],
        waitsForCi: ["item-a"],
      });
      // 正しいと覚えているので、全体の確かめは飛ばされ、item-c の確かめだけが、アーカイブを見つける。
      await world.extensionChecks
        .beginRound()
        .check({ fullName: "acme/kit", githubId: KIT_ID }, { throttle: false });
      world.clock.now = new Date(world.clock.now.getTime() + 10 * 60_000);
      world.extensionAnswers[KIT_ID] = answer({ isArchived: true });
      world.blocks.set("item-a", UNAVAILABLE);

      await world.startNext();

      expect(world.blocks.get("item-a")).toEqual(DENIED);
    });
  });

  test("keeps the denied mark within the wait without asking GitHub again", async () => {
    const world = setUp({
      ...LINKED,
      extensionAnswers: { [KIT_ID]: answer({ isArchived: true }) },
    });
    await world.startNext();
    world.clock.now = new Date(world.clock.now.getTime() + TICK_MS);

    await world.startNext();

    expect([
      world.blocks.get("item-a")?.reason,
      world.extensionLookups,
    ]).toEqual(["extension_denied", [KIT_ID]]);
  });

  test("keeps the denied mark when GitHub cannot be asked again", async () => {
    const world = setUp({
      ...LINKED,
      extensionAnswers: { [KIT_ID]: answer({ isArchived: true }) },
    });
    await world.startNext();
    world.clock.now = new Date(world.clock.now.getTime() + RECHECK_WAIT_MS);
    world.extensionAnswers[KIT_ID] = { ok: false, failure: "gh_network" };

    const result = await world.startNext();

    expect([result, world.blocks.get("item-a")]).toEqual([
      { idle: "gh_network" },
      { reason: "extension_denied", githubId: "X_acme/kit" },
    ]);
  });

  describe("when the extension repository was renamed", () => {
    const RENAMED = {
      ...LINKED,
      extensionAnswers: { [KIT_ID]: answer({ fullName: "acme/kit-new" }) },
    };

    test("writes the new name back to the product", async () => {
      const world = setUp(RENAMED);

      await world.startNext();

      expect(world.extensionRenames).toEqual([[KIT_ID, "acme/kit-new"]]);
    });

    test("syncs and reads the extension repository under the new name", async () => {
      const world = setUp(RENAMED);

      await world.startNext();

      expect([world.synced.toSorted(), world.extensionReads]).toEqual([
        ["acme/kit-new", "acme/web"],
        ["acme/kit-new"],
      ]);
    });

    test("pins the new name in the run", async () => {
      const world = setUp(RENAMED);

      await world.startNext();

      expect(world.added[0]?.extensionRepository).toBe("acme/kit-new");
    });

    // 拡張リポジトリは、正しいと分かっている。全体の確かめは飛ばされ、改名は、着手の確かめの中で見つかる。
    async function knownValidThenRenamed(options: Options) {
      const world = setUp(options);
      const answer = world.extensionAnswers[KIT_ID];
      delete world.extensionAnswers[KIT_ID];
      await world.extensionChecks
        .beginRound()
        .check({ fullName: "acme/kit", githubId: KIT_ID }, { throttle: false });
      world.clock.now = new Date(world.clock.now.getTime() + 10 * 60_000);
      if (answer !== undefined) world.extensionAnswers[KIT_ID] = answer;
      return world;
    }

    test("marks the item with the same id when the sync fails after the rename was found", async () => {
      const world = await knownValidThenRenamed({
        ...RENAMED,
        syncs: { "acme/kit-new": { ok: false, detail: "offline" } },
      });

      await world.startNext();

      expect(world.blocks.get("item-a")).toEqual({
        reason: "extension_unavailable",
        githubId: "X_acme/kit",
      });
    });

    test("does not mark the item when the link is gone after the check", async () => {
      const unlink = { armed: false };
      const world = await knownValidThenRenamed({
        ...LINKED,
        extensionAnswers: { [KIT_ID]: answer({ isArchived: true }) },
        onExtensionLookup: (links) => {
          if (unlink.armed) delete links.web;
        },
      });
      unlink.armed = true;

      const result = await world.startNext();

      expect([result, world.blocks.get("item-a")]).toEqual([
        { idle: "nothing_to_start" },
        undefined,
      ]);
    });

    test("does not mark the item when another repository of the same name was linked during the check", async () => {
      const relink = { armed: false };
      const world = await knownValidThenRenamed({
        ...LINKED,
        extensionAnswers: { [KIT_ID]: answer({ isArchived: true }) },
        onExtensionLookup: (_links, relinks) => {
          if (relink.armed) {
            relinks.web = { fullName: "acme/kit", githubId: "X_recreated" };
          }
        },
      });
      relink.armed = true;

      const result = await world.startNext();

      expect([result, world.blocks.get("item-a")]).toEqual([
        { idle: "nothing_to_start" },
        undefined,
      ]);
    });

    test("marks the item with the same id when the contents turn out invalid", async () => {
      const world = await knownValidThenRenamed({
        ...RENAMED,
        syncs: {
          "acme/kit-new": {
            ok: true,
            defaultBranch: "main",
            sha: "f".repeat(40),
          },
        },
        extensionStages: {
          "acme/kit-new": {
            ok: false,
            issues: [{ file: "mcp.json", problem: "not_json" }],
          },
        },
      });

      await world.startNext();

      expect(world.blocks.get("item-a")).toMatchObject({
        reason: "extension_invalid",
        githubId: "X_acme/kit",
      });
    });

    test("follows the id when the old name has since become another repository", async () => {
      // 結んだ名前は、別のリポジトリのものになった。ID が指す今の名前だけを使う。
      const world = setUp(RENAMED);
      world.syncResults["acme/kit"] = { ok: false, detail: "someone else's" };

      expect(await world.startNext()).toEqual({ started: "item-a" });
    });
  });

  describe("when GitHub cannot be asked", () => {
    const OFFLINE: Options = {
      ...LINKED,
      extensionAnswers: {
        [KIT_ID]: { ok: false, failure: "gh_network" },
      },
    };

    test("starts nothing and gives the reason of the failure", async () => {
      const world = setUp(OFFLINE);

      expect([await world.startNext(), world.added]).toEqual([
        { idle: "gh_network" },
        [],
      ]);
    });

    test("puts no mark on the item, since the repository is not the problem", async () => {
      const world = setUp(OFFLINE);

      await world.startNext();

      expect(world.blocks.list()).toEqual([]);
    });

    test("does not run the extension repository it could not verify", async () => {
      const world = setUp(OFFLINE);

      await world.startNext();

      expect(world.extensionReads).toEqual([]);
    });

    test("maps a logged-out gh to its own reason", async () => {
      const world = setUp({
        ...LINKED,
        extensionAnswers: {
          [KIT_ID]: { ok: false, failure: "gh_unauthenticated" },
        },
      });

      expect(await world.startNext()).toEqual({ idle: "gh_not_logged_in" });
    });

    test("starts once GitHub answers again", async () => {
      const world = setUp(OFFLINE);
      await world.startNext();
      delete world.extensionAnswers[KIT_ID];

      expect(await world.startNext()).toEqual({ started: "item-a" });
    });
  });

  describe("the reuse of a usable answer", () => {
    const BROKEN_LINKED: Options = {
      ...LINKED,
      extensionStages: { "acme/kit": BROKEN },
    };

    test("asks GitHub once for the items of one product in a round", async () => {
      const world = setUp({
        candidates: [ITEM_A, candidate("item-c", 2)],
        extensions: { web: "acme/kit" },
        extensionStages: { "acme/kit": BROKEN },
      });

      await world.startNext();

      expect(world.extensionLookups).toEqual([KIT_ID]);
    });

    test("does not ask again within ten minutes", async () => {
      const world = setUp(BROKEN_LINKED);
      await world.startNext();
      world.clock.now = new Date(world.clock.now.getTime() + RECHECK_WAIT_MS);

      await world.startNext();

      expect(world.extensionLookups).toEqual([KIT_ID]);
    });

    test("asks again after ten minutes, and notices a transfer", async () => {
      const world = setUp(BROKEN_LINKED);
      await world.startNext();
      world.clock.now = new Date(world.clock.now.getTime() + 10 * 60_000);
      world.extensionAnswers[KIT_ID] = answer({
        owner: { kind: "user", login: "someone" },
      });
      await world.startNext();

      expect(world.extensionChecks.last(KIT_ID)).toEqual({
        kind: "denied",
        reason: "owner_outside",
      });
    });
  });

  describe("when the link changes while the item is starting", () => {
    test("does not start the item, because what was checked is not what is linked", async () => {
      const world = setUp({
        ...LINKED,
        relinkAfterBranchCheck: { web: "acme/other-kit" },
      });

      expect([await world.startNext(), world.added]).toEqual([
        { idle: "nothing_to_start" },
        [],
      ]);
    });

    test("puts no mark on the item", async () => {
      const world = setUp({
        ...LINKED,
        relinkAfterBranchCheck: { web: "acme/other-kit" },
      });
      await world.startNext();

      expect(world.blocks.list()).toEqual([]);
    });
  });
});

describe("the wait of each kind of mark", () => {
  const BROKEN: ProductStageRead = {
    ok: false,
    issues: [{ file: "mcp.json", problem: "not_json" }],
  };

  test("does not make the config of an item wait because its extension repository is broken", async () => {
    const world = setUp({
      candidates: [ITEM_A],
      extensions: { web: "acme/kit" },
      extensionStages: { "acme/kit": BROKEN },
    });
    await world.startNext();
    world.clock.now = new Date(world.clock.now.getTime() + TICK_MS);

    await world.startNext();

    expect(world.synced.filter((name) => name === "acme/web")).toEqual([
      "acme/web",
      "acme/web",
    ]);
  });

  test("does not skip the access check of an item because its config is missing", async () => {
    const world = setUp({ candidates: [ITEM_A], configs: {} });
    await world.startNext();
    world.clock.now = new Date(world.clock.now.getTime() + TICK_MS);

    await world.startNext();

    expect(world.checked.length).toBe(2);
  });
});

describe("reading the configs", () => {
  test("checks the configs after the factory-wide gates", async () => {
    const { startNext, configChecks } = setUp();

    await startNext();

    expect(configChecks.count).toBe(1);
  });

  test("reads the configs without starting anything when auto-run is off", async () => {
    const { startNext, configChecks } = setUp({
      settings: { autoRun: false },
    });

    expect(await startNext()).toEqual({ idle: "auto_run_off" });
    expect(configChecks.count).toBe(1);
  });

  test("does not ask gh again within 5 minutes while it is logged out with auto-run off", async () => {
    const { startNext, gh, clock } = setUp({
      settings: { autoRun: false },
      ghLoggedIn: false,
    });
    await startNext();
    clock.now = new Date(NOW.getTime() + FIVE_MINUTES_MS - 1);

    await startNext();

    expect(gh.checks).toBe(1);
  });

  test("asks gh again after 5 minutes while it is logged out with auto-run off", async () => {
    const { startNext, gh, clock } = setUp({
      settings: { autoRun: false },
      ghLoggedIn: false,
    });
    await startNext();
    clock.now = new Date(NOW.getTime() + FIVE_MINUTES_MS);

    await startNext();

    expect(gh.checks).toBe(2);
  });

  test.each<[string, Options]>([
    ["a flow is active", { settings: { autoRun: false }, active: true }],
    [
      "gh is not logged in",
      { settings: { autoRun: false }, ghLoggedIn: false },
    ],
  ])(
    "does not read the configs with auto-run off when %s",
    async (_case, options) => {
      const { startNext, configChecks } = setUp(options);

      await startNext();

      expect(configChecks.count).toBe(0);
    },
  );

  test.each<[string, Options]>([
    ["a stopped flow is still active", { active: true }],
    [
      "claude is not logged in",
      { login: { loggedIn: false, expiresAt: null } },
    ],
    ["gh is not logged in", { ghLoggedIn: false }],
    ["betterleaks is missing", { leakScannerAvailable: false }],
  ])(
    "does not check the configs when a factory-wide gate holds (%s)",
    async (_case, options) => {
      const { startNext, configChecks } = setUp(options);

      await startNext();

      expect(configChecks.count).toBe(0);
    },
  );

  test.each<[string, Options]>([
    ["the usage limit", { rateLimit: REJECTED }],
    ["the usage threshold", { rateLimit: HIGH_USAGE }],
    ["the weekly usage threshold", { rateLimit: HIGH_WEEKLY_USAGE }],
    ["the review backlog", { inReview: 3 }],
  ])(
    "reads the configs even when %s holds the start",
    async (_case, options) => {
      const { startNext, configChecks } = setUp(options);

      await startNext();

      expect(configChecks.count).toBe(1);
    },
  );

  test("reads the configs before it resumes a run", async () => {
    const { startNext, configChecks } = setUp(WITH_PAUSED);

    await startNext();

    expect(configChecks.count).toBe(1);
  });

  test("keeps the review backlog as the reason", async () => {
    const { startNext } = setUp({ inReview: 3 });

    expect(await startNext()).toEqual({ idle: "review_backlog" });
  });

  describe("an item that waits at the gate after the design", () => {
    const WAITING_RUN: Run = {
      ...PAUSED,
      pauseReason: "design_review",
      resumeRequestedAt: null,
    };
    const WAITING: Options = {
      paused: [WAITING_RUN],
      candidates: [ITEM_A, PAUSED_ITEM],
    };

    test("starts another item while one waits, below the cap", async () => {
      const world = setUp({ ...WAITING, settings: { reviewBacklogLimit: 3 } });

      expect(await world.startNext()).toEqual({ started: "item-a" });
    });

    test("counts the waiting item in the review backlog", async () => {
      const world = setUp({
        ...WAITING,
        inReview: 1,
        unanswered: 1,
        settings: { reviewBacklogLimit: 3 },
      });

      expect(await world.startNext()).toEqual({ idle: "review_backlog" });
    });

    test("stops at the cap when the waiting items alone reach it", async () => {
      const world = setUp({
        ...WAITING,
        paused: [
          WAITING_RUN,
          { ...WAITING_RUN, id: "run-q", workItemId: "item-q" },
        ],
        candidates: [
          ITEM_A,
          PAUSED_ITEM,
          candidate("item-q", 10, { status: "paused" }),
        ],
        settings: { reviewBacklogLimit: 2 },
      });

      expect(await world.startNext()).toEqual({ idle: "review_backlog" });
    });

    test("does not count an item whose approval already asked to resume", async () => {
      const world = setUp({
        paused: [
          { ...WAITING_RUN, resumeRequestedAt: PAUSED.resumeRequestedAt },
        ],
        candidates: [ITEM_A, PAUSED_ITEM],
        inReview: 2,
        settings: { reviewBacklogLimit: 3 },
      });

      expect(await world.startNext()).toEqual({ started: "item-p" });
    });

    test("does not resume a run that waits at the gate when nobody asked to", async () => {
      const world = setUp({ ...WAITING, settings: { reviewBacklogLimit: 5 } });

      await world.startNext();

      expect(world.started).not.toContain("run-p");
    });
  });

  test("shares the round with the work-item start", async () => {
    const { startNext, synced } = setUp({
      checkConfigs: async (round) => {
        await round.check("acme/web", { throttle: false });
      },
    });

    await startNext();

    expect(synced).toEqual(["acme/web"]);
  });

  // ファクトリー全体の理由を、設定の読み出しの後にも読み直すことを守る。先に読んだ答えを使い回すと、上限のまま始めてしまう。
  test.each<[string, Options]>([
    ["a todo item", {}],
    ["a requested resume", WITH_PAUSED],
  ])(
    "does not start %s when the usage limit is reached while the configs are read",
    async (_case, base) => {
      const options: Options = { ...base };
      options.checkConfigs = async () => {
        options.rateLimit = REJECTED;
      };
      const world = setUp(options);

      expect(await world.startNext()).toEqual({ idle: "usage_limited" });
      expect(world.started).toEqual([]);
      expect(world.statuses).toEqual([]);
    },
  );
});

describe("resuming", () => {
  test("resumes a requested run before the todo items", async () => {
    const world = setUp(WITH_PAUSED);

    expect(await world.startNext()).toEqual({ started: "item-p" });
  });

  test("moves the paused item to running", async () => {
    const world = setUp(WITH_PAUSED);

    await world.startNext();

    expect(world.statuses).toEqual([["item-p", "paused", "running"]]);
  });

  test("resumes the item and the run in one human change", async () => {
    const world = setUp(WITH_PAUSED);

    await world.startNext();

    expect(world.changes).toEqual([
      {
        at: NOW,
        actor: "human",
        reason: "resume",
        runId: "run-p",
        run: {
          result: "running",
          pauseReason: null,
          pausedAt: null,
          resumeAt: null,
          resumeRequestedAt: null,
          pausedMs: 5 * 60_000,
        },
      },
    ]);
  });

  test("adds the pause to the paused time of earlier pauses", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [{ ...PAUSED, pausedMs: 1000 }],
    });

    await world.startNext();

    expect(world.changes[0]?.run?.pausedMs).toBe(5 * 60_000 + 1000);
  });

  test("adds no paused time when the pause time is unknown", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [{ ...PAUSED, pausedAt: null }],
    });

    await world.startNext();

    expect(world.changes[0]?.run?.pausedMs).toBe(0);
  });

  test.each<[string, Run, Run]>([
    [
      "a withdrawn resume request",
      PAUSED,
      { ...PAUSED, pauseReason: "user", resumeRequestedAt: null },
    ],
    [
      "a usage-limit pause turned into a user pause",
      {
        ...PAUSED,
        pauseReason: "usage_limit",
        resumeAt: new Date(NOW.getTime() - 60_000),
        resumeRequestedAt: null,
      },
      { ...PAUSED, pauseReason: "user", resumeRequestedAt: null },
    ],
  ])(
    "resumes nothing when the checks outlived %s",
    async (_case, before, after) => {
      const world = setUp({
        ...WITH_PAUSED,
        paused: [before],
        pausedAfterLogin: [after],
      });

      await world.startNext();

      expect(world.statuses).toEqual([]);
    },
  );

  test("records the resume as the run read at write time says", async () => {
    const due: Run = {
      ...PAUSED,
      pauseReason: "usage_limit",
      resumeAt: new Date(NOW.getTime() - 60_000),
      resumeRequestedAt: null,
    };
    const world = setUp({
      ...WITH_PAUSED,
      paused: [due],
      pausedAfterLogin: [{ ...due, resumeRequestedAt: NOW }],
    });

    await world.startNext();

    expect(world.changes[0]).toMatchObject({
      actor: "human",
      reason: "resume",
    });
  });

  test("starts the resumed run", async () => {
    const world = setUp(WITH_PAUSED);

    await world.startNext();

    expect(world.started).toEqual(["run-p"]);
  });

  describe("a paused revision run", () => {
    const REVISION_PAUSED: Options = {
      ...WITH_PAUSED,
      paused: [{ ...PAUSED, originRunId: "run-0" }],
    };

    test("resumes like any other paused run", async () => {
      const world = setUp(REVISION_PAUSED);

      expect(await world.startNext()).toEqual({ started: "item-p" });
    });

    test("moves the item from paused back to running, and not to review", async () => {
      const world = setUp(REVISION_PAUSED);

      await world.startNext();

      expect(world.statuses).toEqual([["item-p", "paused", "running"]]);
    });

    test("starts the same run", async () => {
      const world = setUp(REVISION_PAUSED);

      await world.startNext();

      expect(world.started).toEqual(["run-p"]);
    });

    test("resumes while auto run is off", async () => {
      const world = setUp({
        ...REVISION_PAUSED,
        settings: { autoRun: false },
      });

      expect(await world.startNext()).toEqual({ started: "item-p" });
    });
  });

  test("resumes while auto run is off", async () => {
    const world = setUp({ ...WITH_PAUSED, settings: { autoRun: false } });

    expect(await world.startNext()).toEqual({ started: "item-p" });
  });

  test.each<[string, Options]>([
    ["the review backlog", { inReview: 3 }],
    ["the stops that wait for input", { unanswered: 3 }],
    ["the usage threshold", { rateLimit: HIGH_USAGE }],
    ["the weekly usage threshold", { rateLimit: HIGH_WEEKLY_USAGE }],
  ])("resumes despite %s", async (_case, options) => {
    const world = setUp({ ...WITH_PAUSED, ...options });

    expect(await world.startNext()).toEqual({ started: "item-p" });
  });

  test.each<[string, Options, IdleReason]>([
    ["another run is running", { running: RUNNING }, "busy"],
    ["a stopped flow has not ended", { active: true }, "busy"],
    [
      "claude is logged out",
      { login: { loggedIn: false, expiresAt: null } },
      "not_logged_in",
    ],
    ["gh is logged out", { ghLoggedIn: false }, "gh_not_logged_in"],
    [
      "betterleaks cannot be started",
      { leakScannerAvailable: false },
      "leak_scanner_missing",
    ],
    ["the usage limit holds", { rateLimit: REJECTED }, "usage_limited"],
  ])("waits while %s", async (_case, options, idle) => {
    const world = setUp({ ...WITH_PAUSED, ...options });

    expect(await world.startNext()).toEqual({ idle });
  });

  test.each<[string, Options]>([
    [
      "nobody asked to resume",
      { paused: [{ ...PAUSED, resumeRequestedAt: null }] },
    ],
    [
      "the item is no longer paused",
      { candidates: [ITEM_A, candidate("item-p", 9, { status: "canceled" })] },
    ],
  ])("starts the next todo item when %s", async (_case, options) => {
    const world = setUp({ ...WITH_PAUSED, ...options });

    expect(await world.startNext()).toEqual({ started: "item-a" });
  });

  test("stays idle with auto run off when nobody asked to resume", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [{ ...PAUSED, resumeRequestedAt: null }],
      settings: { autoRun: false },
    });

    expect(await world.startNext()).toEqual({ idle: "auto_run_off" });
  });

  test("adds no todo run when a resume is requested during the check", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [],
      pausedAfterBranchCheck: [PAUSED],
    });

    await world.startNext();

    expect(world.added).toEqual([]);
  });

  test("resumes a run whose resume was requested during the check", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [],
      pausedAfterBranchCheck: [PAUSED],
    });

    expect(await world.startNext()).toEqual({ started: "item-p" });
  });

  test("resumes a run requested during a check that found nothing to start", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [],
      pausedAfterLogin: [PAUSED],
      configs: {},
    });

    expect(await world.startNext()).toEqual({ started: "item-p" });
  });

  test("starts nothing when the item changed before the resume", async () => {
    const world = setUp({ ...WITH_PAUSED, unmovable: ["item-p"] });

    expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
  });

  test("does not start the run when the item changed before the resume", async () => {
    const world = setUp({ ...WITH_PAUSED, unmovable: ["item-p"] });

    await world.startNext();

    expect(world.started).toEqual([]);
  });
});

describe("a pause by a change of the CI files", () => {
  // push の前に、CI のファイルの変更で止めた実行。止めてから5分経っている。
  const HELD_PAUSE: Run = {
    ...PAUSED,
    pauseReason: "ci_files_changed",
    resumeRequestedAt: null,
  };

  test("does not resume by itself while auto run is on", async () => {
    const world = setUp({
      paused: [HELD_PAUSE],
      candidates: [PAUSED_ITEM],
      settings: { autoRun: true },
    });

    expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
  });

  test("starts nothing for the run while auto run is off", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [HELD_PAUSE],
      settings: { autoRun: false },
    });

    expect(await world.startNext()).toEqual({ idle: "auto_run_off" });
  });

  test("resumes after the person approves it", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [{ ...HELD_PAUSE, resumeRequestedAt: NOW }],
    });

    expect(await world.startNext()).toEqual({ started: "item-p" });
  });

  test("records the approved resume as a change by the person", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [{ ...HELD_PAUSE, resumeRequestedAt: NOW }],
    });

    await world.startNext();

    expect(world.changes[0]).toMatchObject({
      actor: "human",
      reason: "resume",
      runId: "run-p",
    });
  });
});

// 利用の上限で止めた実行。解除は3時間後。
const LIMITED: Run = {
  ...PAUSED,
  pauseReason: "usage_limit",
  resumeRequestedAt: null,
  resumeAt: LATER,
};

// 利用の上限で止め、解除の時刻を過ぎた実行。
const RESET_PASSED: Run = {
  ...LIMITED,
  resumeAt: new Date(NOW.getTime() - 1000),
};

describe("usage-limit pauses", () => {
  test("waits until the reset even without the report in memory", async () => {
    const world = setUp({ ...WITH_PAUSED, paused: [LIMITED] });

    expect(await world.startNext()).toEqual({ idle: "usage_limited" });
  });

  test("waits from the pause when the reset time is unknown", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [{ ...LIMITED, resumeAt: null }],
    });

    expect(await world.startNext()).toEqual({ idle: "usage_limited" });
  });

  test("resumes the paused run after the reset when auto run is on", async () => {
    const world = setUp({ ...WITH_PAUSED, paused: [RESET_PASSED] });

    expect(await world.startNext()).toEqual({ started: "item-p" });
  });

  test.each<[string, Options]>([
    ["the review backlog", { inReview: 3 }],
    ["the usage threshold", { rateLimit: HIGH_USAGE }],
    ["the weekly usage threshold", { rateLimit: HIGH_WEEKLY_USAGE }],
  ])("resumes after the reset despite %s", async (_case, options) => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [RESET_PASSED],
      ...options,
    });

    expect(await world.startNext()).toEqual({ started: "item-p" });
  });

  test("records the reset as a factory change", async () => {
    const world = setUp({ ...WITH_PAUSED, paused: [RESET_PASSED] });

    await world.startNext();

    expect(world.changes[0]).toMatchObject({
      actor: "factory",
      reason: "usage_limit_reset",
      runId: "run-p",
    });
  });

  test("records a requested resume after the reset as a human change", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [{ ...RESET_PASSED, resumeRequestedAt: NOW }],
    });

    await world.startNext();

    expect(world.changes[0]).toMatchObject({
      actor: "human",
      reason: "resume",
      runId: "run-p",
    });
  });

  test("leaves the paused run while auto run is off", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [RESET_PASSED],
      settings: { autoRun: false },
    });

    expect(await world.startNext()).toEqual({ idle: "auto_run_off" });
  });
});

// ファクトリーが止まって一時停止にした実行。「再開」は押されていない。再開した回数を指せる。
function stoppedRun(
  autoResumes: number,
  overrides: Partial<Run> = {},
): PausedRunFixture {
  return {
    ...PAUSED,
    pauseReason: "factory_stopped",
    resumeRequestedAt: null,
    autoResumes,
    ...overrides,
  };
}

describe("pauses by a stopped factory", () => {
  test("resumes the run by itself when auto run is on", async () => {
    const world = setUp({ ...WITH_PAUSED, paused: [stoppedRun(0)] });

    expect(await world.startNext()).toEqual({ started: "item-p" });
  });

  test("records the resume as a factory change with its own reason", async () => {
    const world = setUp({ ...WITH_PAUSED, paused: [stoppedRun(0)] });

    await world.startNext();

    expect(world.changes[0]).toMatchObject({
      actor: "factory",
      reason: "factory_stopped_resume",
      runId: "run-p",
    });
  });

  test("starts the resumed run", async () => {
    const world = setUp({ ...WITH_PAUSED, paused: [stoppedRun(0)] });

    await world.startNext();

    expect(world.started).toEqual(["run-p"]);
  });

  test("resumes a run that was paused while it prepared, like a requested resume", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [stoppedRun(0, { phase: "preparing" })],
    });

    await world.startNext();

    expect(world.started).toEqual(["run-p"]);
  });

  test("resumes the run one resume short of the limit", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [stoppedRun(MAX_AUTO_RESUMES_AFTER_STOP - 1)],
    });

    expect(await world.startNext()).toEqual({ started: "item-p" });
  });

  test("leaves the run once the factory resumed it as often as allowed", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [stoppedRun(MAX_AUTO_RESUMES_AFTER_STOP)],
    });

    await world.startNext();

    expect(world.statuses).not.toContainEqual(["item-p", "paused", "running"]);
  });

  test("starts the next todo item instead of a run that used up its resumes", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [stoppedRun(MAX_AUTO_RESUMES_AFTER_STOP)],
    });

    expect(await world.startNext()).toEqual({ started: "item-a" });
  });

  test("resumes a run that a stop paused exactly the maximum age ago", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [
        stoppedRun(0, {
          pausedAt: new Date(NOW.getTime() - MAX_AUTO_RESUME_AGE_MS),
        }),
      ],
    });

    expect(await world.startNext()).toEqual({ started: "item-p" });
  });

  test.each<[string, Date | null]>([
    [
      "older than the maximum age",
      new Date(NOW.getTime() - MAX_AUTO_RESUME_AGE_MS - 1),
    ],
    ["without a pause time", null],
  ])("leaves a run that a stop paused %s", async (_case, pausedAt) => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [stoppedRun(0, { pausedAt })],
    });

    await world.startNext();

    expect(world.statuses).not.toContainEqual(["item-p", "paused", "running"]);
  });

  test("leaves the run while auto run is off", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [stoppedRun(0)],
      settings: { autoRun: false },
    });

    expect(await world.startNext()).toEqual({ idle: "auto_run_off" });
  });

  test("waits while another run holds the slot", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [stoppedRun(0)],
      running: RUNNING,
    });

    expect(await world.startNext()).toEqual({ idle: "busy" });
  });

  test("starts nothing while the previous run is still running, though a stopped run and a todo item are ready", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [stoppedRun(0)],
      running: { ...RUNNING, pauseReason: "factory_stopped" },
    });

    await world.startNext();

    expect(world.started).toEqual([]);
  });

  test("waits while a flow of the previous evaluation is still draining, and resumes once it ended", async () => {
    const options: Options = {
      ...WITH_PAUSED,
      paused: [stoppedRun(0)],
      active: true,
    };
    const world = setUp(options);

    const first = await world.startNext();
    options.active = false;
    const second = await world.startNext();

    expect([first, second]).toEqual([{ idle: "busy" }, { started: "item-p" }]);
  });

  test("resumes a run that a person asked to resume before a stopped one", async () => {
    const world = setUp({
      candidates: [
        ITEM_A,
        PAUSED_ITEM,
        candidate("item-q", 10, { status: "paused" }),
      ],
      paused: [
        stoppedRun(0, {
          id: "run-q",
          workItemId: "item-q",
          pausedAt: new Date(1),
        }),
        PAUSED,
      ],
    });

    expect(await world.startNext()).toEqual({ started: "item-p" });
  });

  test("records a requested resume as a human change that uses no automatic resume", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [
        stoppedRun(MAX_AUTO_RESUMES_AFTER_STOP, { resumeRequestedAt: NOW }),
      ],
    });

    await world.startNext();

    expect(world.changes[0]).toMatchObject({
      actor: "human",
      reason: "resume",
    });
  });
});

// レビューに codex のモデルを選んだ設定。
const CODEX_REVIEWS = {
  agentModel: "opus",
  reviewModel: "gpt-6-luna",
} as const;

describe("createStartNextWorkItem", () => {
  // 各行は、次に確かめる条件にも当たる。先に確かめる条件の理由が返ることを示す。
  test.each([
    ["auto_run_off", { settings: { autoRun: false }, running: RUNNING }],
    ["busy", { running: RUNNING, login: { loggedIn: false, expiresAt: null } }],
    [
      "not_logged_in",
      {
        login: { loggedIn: false, expiresAt: null },
        ghLoggedIn: false,
        inReview: 3,
      },
    ],
    [
      "login_expired",
      {
        login: { loggedIn: true, expiresAt: NOW },
        settings: CODEX_REVIEWS,
        ghLoggedIn: false,
        inReview: 3,
      },
    ],
    [
      "codex_not_logged_in",
      { settings: CODEX_REVIEWS, ghLoggedIn: false, inReview: 3 },
    ],
    [
      "gh_not_logged_in",
      { ghLoggedIn: false, leakScannerAvailable: false, inReview: 3 },
    ],
    ["leak_scanner_missing", { leakScannerAvailable: false, inReview: 3 }],
    ["review_backlog", { inReview: 3, rateLimit: REJECTED }],
    ["usage_limited", { rateLimit: REJECTED }],
    ["usage_threshold", { rateLimit: HIGH_USAGE, candidates: [] }],
    ["nothing_to_start", { candidates: [] }],
  ] satisfies [IdleReason, Options][])(
    "stays idle in the order of the checks (%s)",
    async (reason, options) => {
      const { startNext } = setUp(options);

      expect(await startNext()).toEqual({ idle: reason });
    },
  );

  test("starts a work item with a codex model once codex is logged in", async () => {
    const { startNext } = setUp({
      settings: CODEX_REVIEWS,
      codexLoggedIn: true,
    });

    expect(await startNext()).toEqual({ started: "item-a" });
  });

  test("stays idle as not logged in when the login cannot be read", async () => {
    const { startNext } = setUp({ login: null });

    expect(await startNext()).toEqual({ idle: "not_logged_in" });
  });

  test.each([
    [
      "usage below the threshold",
      {
        rateLimit: {
          ...HIGH_USAGE,
          windows: [{ key: "five_hour", utilization: 0.79, resetsAt: LATER }],
        },
      },
    ],
    ["usage not reported", { rateLimit: { ...HIGH_USAGE, windows: [] } }],
    [
      "usage window already reset",
      {
        rateLimit: {
          ...HIGH_USAGE,
          windows: [{ key: "five_hour", utilization: 0.8, resetsAt: NOW }],
        },
      },
    ],
    [
      "a weekly window above the five hour threshold but below its own",
      {
        rateLimit: {
          ...HIGH_WEEKLY_USAGE,
          windows: [{ key: "seven_day", utilization: 0.85, resetsAt: LATER }],
        },
      },
    ],
    [
      "a raised weekly threshold",
      {
        rateLimit: HIGH_WEEKLY_USAGE,
        settings: { weeklyUsageThresholdPercent: 95 },
      },
    ],
    ["login without an expiry", { login: { loggedIn: true, expiresAt: null } }],
    ["review backlog below the limit", { inReview: 2 }],
    [
      "raised review backlog limit",
      { inReview: 3, settings: { reviewBacklogLimit: 4 } },
    ],
  ] satisfies [string, Options][])(
    "starts the next item (%s)",
    async (_case, options) => {
      const { startNext } = setUp(options);

      expect(await startNext()).toEqual({ started: "item-a" });
    },
  );

  test.each([
    ["until the reset time", { rateLimit: REJECTED }],
    [
      "for a while when the reset time is unknown",
      {
        rateLimit: { ...REJECTED, resetsAt: null },
        recordedAt: new Date(NOW.getTime() - UNKNOWN_RESET_WAIT_MS + 1),
      },
    ],
  ] satisfies [string, Options][])(
    "stays idle after the usage limit is reached (%s)",
    async (_case, options) => {
      const { startNext } = setUp(options);

      expect(await startNext()).toEqual({ idle: "usage_limited" });
    },
  );

  test.each([
    [
      "reset time passed",
      {
        rateLimit: {
          ...REJECTED,
          resetsAt: NOW,
          windows: LOW_USAGE_WINDOWS,
        },
      },
    ],
    [
      "unknown reset time and a while passed",
      {
        rateLimit: { ...REJECTED, resetsAt: null, windows: LOW_USAGE_WINDOWS },
        recordedAt: new Date(NOW.getTime() - UNKNOWN_RESET_WAIT_MS),
      },
    ],
  ] satisfies [string, Options][])(
    "starts again after the usage limit (%s)",
    async (_case, options) => {
      const { startNext } = setUp(options);

      expect(await startNext()).toEqual({ started: "item-a" });
    },
  );

  test("starts over the usage threshold when its reset time is unknown", async () => {
    const { startNext } = setUp({
      rateLimit: { ...HIGH_USAGE, windows: [] },
    });

    expect(await startNext()).toEqual({ started: "item-a" });
  });

  describe("usage threshold of each window", () => {
    test.each([
      ["a weekly window at its threshold", HIGH_WEEKLY_USAGE],
      [
        "a window of an unknown name at the weekly threshold",
        {
          ...HIGH_WEEKLY_USAGE,
          windows: [
            { key: "seven_day_opus", utilization: 0.9, resetsAt: LATER },
          ],
        },
      ],
      [
        "a weekly window over its threshold next to a five hour window under it",
        {
          ...HIGH_WEEKLY_USAGE,
          windows: [
            { key: "five_hour", utilization: 0.1, resetsAt: LATER },
            { key: "seven_day", utilization: 0.95, resetsAt: LATER },
          ],
        },
      ],
    ] satisfies [string, RateLimitInfo][])(
      "stays idle at the usage threshold (%s)",
      async (_case, rateLimit) => {
        const { startNext } = setUp({ rateLimit, candidates: [] });

        expect(await startNext()).toEqual({ idle: "usage_threshold" });
      },
    );
  });

  describe("gh login", () => {
    test("does not ask gh while the claude login is missing", async () => {
      const { startNext, gh } = setUp({
        login: { loggedIn: false, expiresAt: null },
      });

      await startNext();

      expect(gh.checks).toBe(0);
    });

    test("does not start an item without a gh login", async () => {
      const { startNext, added } = setUp({ ghLoggedIn: false });

      await startNext();

      expect(added).toEqual([]);
    });

    test("asks gh again at the next check after a failed login", async () => {
      const { startNext, gh } = setUp({ ghLoggedIn: false });
      await startNext();
      gh.loggedIn = true;

      expect(await startNext()).toEqual({ started: "item-a" });
    });

    test("reuses a logged-in answer for 5 minutes", async () => {
      const { startNext, gh, clock } = setUp({ candidates: [] });
      await startNext();
      clock.now = new Date(NOW.getTime() + FIVE_MINUTES_MS - 1);

      await startNext();

      expect(gh.checks).toBe(1);
    });

    test("asks gh again after 5 minutes", async () => {
      const { startNext, gh, clock } = setUp({ candidates: [] });
      await startNext();
      clock.now = new Date(NOW.getTime() + FIVE_MINUTES_MS);

      await startNext();

      expect(gh.checks).toBe(2);
    });

    test("notices a logout once the answer has expired", async () => {
      const { startNext, gh, clock } = setUp({ candidates: [] });
      await startNext();
      gh.loggedIn = false;
      clock.now = new Date(NOW.getTime() + FIVE_MINUTES_MS);

      expect(await startNext()).toEqual({ idle: "gh_not_logged_in" });
    });
  });

  describe("codex login", () => {
    const WITH_CODEX: Options = { settings: CODEX_REVIEWS, candidates: [] };

    test("does not ask codex while only models of claude are chosen", async () => {
      const { startNext, codex } = setUp();

      await startNext();

      expect(codex.checks).toBe(0);
    });

    test("asks codex again at the next check after a failed login", async () => {
      const { startNext, codex } = setUp(WITH_CODEX);
      await startNext();
      codex.loggedIn = true;

      expect(await startNext()).toEqual({ idle: "nothing_to_start" });
    });

    test.each([
      ["reuses a logged-in answer for 5 minutes", FIVE_MINUTES_MS - 1, 1],
      ["asks codex again after 5 minutes", FIVE_MINUTES_MS, 2],
    ])("%s", async (_case, laterMs, checks) => {
      const { startNext, codex, clock } = setUp({
        ...WITH_CODEX,
        codexLoggedIn: true,
      });
      await startNext();
      clock.now = new Date(NOW.getTime() + laterMs);

      await startNext();

      expect(codex.checks).toBe(checks);
    });

    test("notices a logout once the answer has expired", async () => {
      const { startNext, codex, clock } = setUp({
        ...WITH_CODEX,
        codexLoggedIn: true,
      });
      await startNext();
      codex.loggedIn = false;
      clock.now = new Date(NOW.getTime() + FIVE_MINUTES_MS);

      expect(await startNext()).toEqual({ idle: "codex_not_logged_in" });
    });
  });

  describe("leak scanner", () => {
    test("does not check betterleaks while gh is logged out", async () => {
      const { startNext, leakScanner } = setUp({ ghLoggedIn: false });

      await startNext();

      expect(leakScanner.checks).toBe(0);
    });

    test("does not start an item while betterleaks cannot be started", async () => {
      const { startNext, added } = setUp({ leakScannerAvailable: false });

      await startNext();

      expect(added).toEqual([]);
    });

    test("checks betterleaks again at the next check after a failure", async () => {
      const { startNext, leakScanner } = setUp({ leakScannerAvailable: false });
      await startNext();
      leakScanner.available = true;

      expect(await startNext()).toEqual({ started: "item-a" });
    });

    test("does not remember a failed check as passed", async () => {
      const { startNext, added } = setUp({ leakScannerAvailable: false });
      await startNext();

      await startNext();

      expect(added).toEqual([]);
    });

    test("reuses an available answer for 5 minutes", async () => {
      const { startNext, leakScanner, clock } = setUp({ candidates: [] });
      await startNext();
      clock.now = new Date(NOW.getTime() + FIVE_MINUTES_MS - 1);

      await startNext();

      expect(leakScanner.checks).toBe(1);
    });

    test("checks betterleaks again after 5 minutes", async () => {
      const { startNext, leakScanner, clock } = setUp({ candidates: [] });
      await startNext();
      clock.now = new Date(NOW.getTime() + FIVE_MINUTES_MS);

      await startNext();

      expect(leakScanner.checks).toBe(2);
    });
  });

  test("starts the topmost item", async () => {
    const { startNext } = setUp({
      candidates: [candidate("item-b", 1), candidate("item-a", 0)],
    });

    expect(await startNext()).toEqual({ started: "item-a" });
  });

  test.each([
    ["no product", { productId: null }],
    ["deleted product", { productId: "gone" }],
    ["several repositories and no choice", { productId: "both" }],
    [
      "chosen repository no longer in the product",
      { productId: "both", repository: "acme/old" },
    ],
  ] satisfies [string, Partial<Candidate>][])(
    "skips an item whose repository is undetermined (%s)",
    async (_case, overrides) => {
      const { startNext } = setUp({
        candidates: [candidate("item-a", 0, overrides), ITEM_B],
        products: [...PRODUCTS, product("both", ["acme/web", "acme/api"])],
      });

      expect(await startNext()).toEqual({ started: "item-b" });
    },
  );

  test("runs in the repository chosen for the item", async () => {
    const { startNext, added } = setUp({
      candidates: [
        candidate("item-a", 0, { productId: "both", repository: "acme/api" }),
      ],
      products: [product("both", ["acme/web", "acme/api"])],
    });

    await startNext();

    expect(added.map((run) => run.repository)).toEqual(["acme/api"]);
  });

  test("reads the config at the head of the default branch", async () => {
    const { startNext, read } = setUp({
      candidates: [ITEM_A],
      syncs: { "acme/web": { ok: true, defaultBranch: "trunk", sha: NEW_SHA } },
    });

    await startNext();

    expect(read).toEqual([`acme/web@${NEW_SHA}:${CONFIG_PATH}`]);
  });

  test.each([
    ["missing", {}],
    ["unreadable", { "acme/web": "{" }],
  ] satisfies [string, Record<string, string>][])(
    "starts the next item when the config is %s",
    async (_case, configs) => {
      const { startNext } = setUp({
        configs: { ...configs, "acme/api": "config" },
      });

      expect(await startNext()).toEqual({ started: "item-b" });
    },
  );

  test.each([
    ["missing", {}, "missing_config"],
    ["malformed", { "acme/web": "{" }, "invalid_config"],
  ] satisfies [string, Record<string, string>, StartBlockReason][])(
    "marks an item whose config is %s",
    async (_case, configs, reason) => {
      const { startNext, blocks } = setUp({
        configs: { ...configs, "acme/api": "config" },
      });

      await startNext();

      expect(blocks.list()).toEqual([{ workItemId: "item-a", reason }]);
    },
  );

  test("keeps where the config is malformed on the mark", async () => {
    const { startNext, blocks } = setUp({
      configs: { "acme/web": "{", "acme/api": "config" },
    });

    await startNext();

    expect(blocks.get("item-a")).toEqual({
      reason: "invalid_config",
      repository: "acme/web",
      issues: { items: [{ kind: "json" }], omitted: 0 },
    });
  });

  test("keeps the count of the issues beyond the listed ones on the mark", async () => {
    const { startNext, blocks } = setUp({
      configs: { "acme/web": "many issues", "acme/api": "config" },
    });

    await startNext();

    expect(blocks.get("item-a")).toEqual({
      reason: "invalid_config",
      repository: "acme/web",
      issues: MANY_ISSUES,
    });
  });

  test("reads the config of a repository once per check", async () => {
    const { startNext, read } = setUp({
      candidates: [ITEM_A, candidate("item-c", 2)],
      configs: { "acme/web": "{" },
    });

    await startNext();

    expect(read).toEqual([`acme/web@${SHA}:${CONFIG_PATH}`]);
  });

  test("marks every item of a repository from one read", async () => {
    const { startNext, blocks } = setUp({
      candidates: [ITEM_A, candidate("item-c", 2)],
      configs: { "acme/web": "{" },
    });

    await startNext();

    expect(blocks.list()).toEqual([
      { workItemId: "item-a", reason: "invalid_config" },
      { workItemId: "item-c", reason: "invalid_config" },
    ]);
  });

  test("removes the mark of an item whose config was fixed", async () => {
    const { startNext, blocks } = setUp();
    blocks.set("item-a", {
      reason: "invalid_config",
      repository: "acme/web",
      issues: { items: [{ kind: "json" }], omitted: 0 },
    });

    await startNext();

    expect(blocks.list()).toEqual([]);
  });

  test("removes the marks of the items that can no longer start", async () => {
    const { startNext, blocks } = setUp({ candidates: [] });
    blocks.set("item-gone", {
      reason: "missing_config",
      repository: "acme/web",
    });

    await startNext();

    expect(blocks.list()).toEqual([]);
  });

  test("syncs a repository once per check", async () => {
    const { startNext, synced } = setUp({
      candidates: [candidate("item-a", 0), candidate("item-b", 1)],
      configs: {},
    });

    await startNext();

    expect(synced).toEqual(["acme/web"]);
  });

  test("starts the next item when a repository cannot be synced", async () => {
    const { startNext } = setUp({
      syncs: { "acme/web": { ok: false, detail: "network down" } },
    });

    expect(await startNext()).toEqual({ started: "item-b" });
  });

  test("reports a repository that cannot be synced", async () => {
    const { startNext, errors } = setUp({
      syncs: { "acme/web": { ok: false, detail: "network down" } },
    });

    await startNext();

    expect(String(errors[0])).toBe(
      "Error: could not sync acme/web: network down",
    );
  });

  test("skips an item whose product changed while checking", async () => {
    const { startNext } = setUp({
      candidates: [ITEM_A],
      changed: { productId: "api" },
      products: PRODUCTS,
    });

    expect(await startNext()).toEqual({ idle: "nothing_to_start" });
  });

  test("skips an item that lost its product while checking", async () => {
    const { startNext } = setUp({
      candidates: [ITEM_A],
      changed: { productId: null },
    });

    expect(await startNext()).toEqual({ idle: "nothing_to_start" });
  });

  test("does not add a run for an item whose repository changed", async () => {
    const { startNext, added } = setUp({
      candidates: [ITEM_A],
      changed: { productId: "api" },
    });

    await startNext();

    expect(added).toEqual([]);
  });

  test("starts an item whose chosen repository stays the same", async () => {
    const { startNext } = setUp({
      candidates: [
        candidate("item-a", 0, { productId: "both", repository: "acme/api" }),
      ],
      products: [product("both", ["acme/web", "acme/api"])],
      changed: { productId: "both", repository: "acme/api" },
    });

    expect(await startNext()).toEqual({ started: "item-a" });
  });

  describe("branch of the run", () => {
    test("asks the repository whether the branch is taken", async () => {
      const { startNext, branchChecks } = setUp({ runCount: 2 });

      await startNext();

      expect(branchChecks).toEqual([["acme/web", "feature/afk-12-3"]]);
    });

    test("uses the next free suffix when the branch exists on origin", async () => {
      const { startNext, added } = setUp({
        takenBranches: ["feature/afk-12"],
      });

      await startNext();

      expect(added.map((run) => run.branch)).toEqual(["feature/afk-12-2"]);
    });

    test("skips every taken suffix", async () => {
      const { startNext, added } = setUp({
        runCount: 1,
        takenBranches: ["feature/afk-12-2", "feature/afk-12-3"],
      });

      await startNext();

      expect(added.map((run) => run.branch)).toEqual(["feature/afk-12-4"]);
    });

    test("keeps the attempt number when the suffix moves on", async () => {
      const { startNext, added } = setUp({
        takenBranches: ["feature/afk-12"],
      });

      await startNext();

      expect(added.map((run) => run.attempt)).toEqual([1]);
    });

    test("does not use a suffix below the attempt", async () => {
      const { startNext, branchChecks } = setUp({
        runCount: 2,
        takenBranches: ["feature/afk-12-3"],
      });

      await startNext();

      expect(branchChecks.map(([, branch]) => branch)).toEqual([
        "feature/afk-12-3",
        "feature/afk-12-4",
      ]);
    });

    test("names the branch after the kind of the item", async () => {
      const { startNext, added } = setUp({ changed: { kind: "bug" } });

      await startNext();

      expect(added.map((run) => run.branch)).toEqual(["fix/afk-12"]);
    });

    test.each([
      ["deleted", { deletedAfterBranchCheck: ["item-a"] }],
      ["deleted during the sync", { deletedAfterSync: ["item-a"] }],
      ["its kind changed", { changedAfterBranchCheck: { kind: "bug" } }],
      ["another run was added", { runCountAfterBranchCheck: 1 }],
    ] satisfies [string, Options][])(
      "skips the item when it changed during the check (%s)",
      async (_case, options) => {
        const { startNext } = setUp({ candidates: [ITEM_A], ...options });

        expect(await startNext()).toEqual({ idle: "nothing_to_start" });
      },
    );
  });

  describe("repositories whose config is missing", () => {
    const MISSING = { candidates: [ITEM_A], configs: {} } satisfies Options;

    function after(ms: number): Date {
      return new Date(NOW.getTime() + ms);
    }

    test("does not sync a marked repository again within the wait", async () => {
      const { startNext, clock, synced } = setUp(MISSING);
      await startNext();
      clock.now = after(RECHECK_WAIT_MS - 1);

      await startNext();

      expect(synced).toEqual(["acme/web"]);
    });

    test("syncs a marked repository again after the wait", async () => {
      const { startNext, clock, synced } = setUp(MISSING);
      await startNext();
      clock.now = after(RECHECK_WAIT_MS);

      await startNext();

      expect(synced).toEqual(["acme/web", "acme/web"]);
    });

    test("keeps the mark while it does not sync", async () => {
      const { startNext, clock, blocks } = setUp(MISSING);
      await startNext();
      clock.now = after(TICK_MS);

      await startNext();

      expect(blocks.list()).toEqual([
        { workItemId: "item-a", reason: "missing_config" },
      ]);
    });

    test("waits for each repository on its own", async () => {
      const { startNext, clock, synced } = setUp({
        configs: { "acme/api": "config" },
      });
      await startNext();
      clock.now = after(TICK_MS);

      await startNext();

      expect(synced).toEqual(["acme/web", "acme/api", "acme/api"]);
    });

    test("starts a marked item after the wait once its config appears", async () => {
      const { startNext, clock, syncResults, configs } = setUp(MISSING);
      await startNext();
      syncResults["acme/web"] = {
        ok: true,
        defaultBranch: "main",
        sha: NEW_SHA,
      };
      configs["acme/web"] = "config";
      clock.now = after(RECHECK_WAIT_MS);

      expect(await startNext()).toEqual({ started: "item-a" });
    });

    test("leaves a marked item alone within the wait even when its config appears", async () => {
      const { startNext, clock, syncResults, configs } = setUp(MISSING);
      await startNext();
      syncResults["acme/web"] = {
        ok: true,
        defaultBranch: "main",
        sha: NEW_SHA,
      };
      configs["acme/web"] = "config";
      clock.now = after(TICK_MS);

      expect(await startNext()).toEqual({ idle: "nothing_to_start" });
    });

    test("syncs a marked repository within the wait when an unmarked item uses it", async () => {
      // 印のない item-c は、同じリポジトリを使い、item-a より下にある。
      const { startNext, clock, listed, syncResults, configs } = setUp(MISSING);
      await startNext();
      listed.candidates = [ITEM_A, candidate("item-c", 2)];
      syncResults["acme/web"] = {
        ok: true,
        defaultBranch: "main",
        sha: NEW_SHA,
      };
      configs["acme/web"] = "config";
      clock.now = after(TICK_MS);

      expect(await startNext()).toEqual({ started: "item-a" });
    });

    test("syncs an item that is not marked on every check", async () => {
      const { startNext, clock, synced } = setUp({
        candidates: [ITEM_A],
        syncs: { "acme/web": { ok: false, detail: "network down" } },
      });
      await startNext();
      clock.now = after(TICK_MS);

      await startNext();

      expect(synced).toEqual(["acme/web", "acme/web"]);
    });
  });

  describe("config reads across checks", () => {
    const MALFORMED = {
      candidates: [ITEM_A],
      configs: { "acme/web": "{" },
    } satisfies Options;

    function after(ms: number): Date {
      return new Date(NOW.getTime() + ms);
    }

    test("does not read the config again while the default branch stays", async () => {
      const { startNext, clock, read } = setUp(MALFORMED);
      await startNext();
      clock.now = after(RECHECK_WAIT_MS);

      await startNext();

      expect(read).toEqual([`acme/web@${SHA}:${CONFIG_PATH}`]);
    });

    test("does not read the config again for an unmarked item while the default branch stays", async () => {
      const { startNext, clock, read } = setUp({ candidates: [ITEM_A] });
      await startNext();
      clock.now = after(TICK_MS);

      await startNext();

      expect(read).toEqual([`acme/web@${SHA}:${CONFIG_PATH}`]);
    });

    test("reads a missing config again while the default branch stays", async () => {
      // ないという結果は、git の失敗と見分けられないので覚えない。
      const { startNext, clock, read } = setUp({
        candidates: [ITEM_A],
        configs: {},
      });
      await startNext();
      clock.now = after(RECHECK_WAIT_MS);

      await startNext();

      expect(read).toEqual([
        `acme/web@${SHA}:${CONFIG_PATH}`,
        `acme/web@${SHA}:${CONFIG_PATH}`,
      ]);
    });

    test("starts an item whose missing config reads at the same default branch", async () => {
      const { startNext, clock, configs } = setUp({
        candidates: [ITEM_A],
        configs: {},
      });
      await startNext();
      configs["acme/web"] = "config";
      clock.now = after(RECHECK_WAIT_MS);

      expect(await startNext()).toEqual({ started: "item-a" });
    });

    test("removes the missing config mark once the config reads at the same default branch", async () => {
      const { startNext, clock, configs, blocks } = setUp({
        candidates: [ITEM_A],
        configs: {},
      });
      await startNext();
      configs["acme/web"] = "config";
      clock.now = after(RECHECK_WAIT_MS);

      await startNext();

      expect(blocks.list()).toEqual([]);
    });

    test("marks a new item from the config read in an earlier check", async () => {
      // 印のない item-c は、同じリポジトリを使うので、待たずに fetch する。
      const { startNext, clock, listed, blocks } = setUp(MALFORMED);
      await startNext();
      listed.candidates = [ITEM_A, candidate("item-c", 2)];
      clock.now = after(TICK_MS);

      await startNext();

      expect(blocks.get("item-c")).toEqual({
        reason: "invalid_config",
        repository: "acme/web",
        issues: { items: [{ kind: "json" }], omitted: 0 },
      });
    });

    test("reads the config again after the default branch moves", async () => {
      const { startNext, clock, syncResults, read } = setUp(MALFORMED);
      await startNext();
      syncResults["acme/web"] = {
        ok: true,
        defaultBranch: "main",
        sha: NEW_SHA,
      };
      clock.now = after(RECHECK_WAIT_MS);

      await startNext();

      expect(read).toEqual([
        `acme/web@${SHA}:${CONFIG_PATH}`,
        `acme/web@${NEW_SHA}:${CONFIG_PATH}`,
      ]);
    });

    test("starts a marked item once the moved default branch fixes its config", async () => {
      const { startNext, clock, syncResults, configs } = setUp(MALFORMED);
      await startNext();
      syncResults["acme/web"] = {
        ok: true,
        defaultBranch: "main",
        sha: NEW_SHA,
      };
      configs["acme/web"] = "config";
      clock.now = after(RECHECK_WAIT_MS);

      expect(await startNext()).toEqual({ started: "item-a" });
    });

    test.each([
      ["missing", {}, "missing_config"],
      ["malformed", { "acme/web": "{" }, "invalid_config"],
    ] satisfies [string, Record<string, string>, StartBlockReason][])(
      "keeps the mark of a %s config while the repository cannot be synced",
      async (_case, configs, reason) => {
        const { startNext, clock, syncResults, blocks } = setUp({
          candidates: [ITEM_A],
          configs,
        });
        await startNext();
        syncResults["acme/web"] = { ok: false, detail: "network down" };
        clock.now = after(RECHECK_WAIT_MS);

        await startNext();

        expect(blocks.list()).toEqual([{ workItemId: "item-a", reason }]);
      },
    );
  });

  describe("reports of a repository that cannot be synced", () => {
    const OFFLINE = {
      candidates: [ITEM_A],
      syncs: { "acme/web": { ok: false, detail: "network down" } },
    } satisfies Options;

    function after(ms: number): Date {
      return new Date(NOW.getTime() + ms);
    }

    test("reports it once within the wait", async () => {
      const { startNext, clock, errors } = setUp(OFFLINE);
      await startNext();
      clock.now = after(RECHECK_WAIT_MS - 1);

      await startNext();

      expect(errors).toHaveLength(1);
    });

    test("reports it again after the wait", async () => {
      const { startNext, clock, errors } = setUp(OFFLINE);
      await startNext();
      clock.now = after(RECHECK_WAIT_MS);

      await startNext();

      expect(errors).toHaveLength(2);
    });

    test("reports a new failure after a successful sync", async () => {
      const { startNext, clock, syncResults, errors } = setUp(OFFLINE);
      await startNext();
      clock.now = after(TICK_MS);
      delete syncResults["acme/web"];
      await startNext();
      clock.now = after(2 * TICK_MS);
      syncResults["acme/web"] = { ok: false, detail: "network down" };

      await startNext();

      expect(errors).toHaveLength(2);
    });

    test("marks the waiting item with the reason", async () => {
      const { startNext, blocks } = setUp(OFFLINE);

      await startNext();

      expect(blocks.reasonOf("item-a")).toBe("repository_unsynced");
    });

    test("syncs again at the next round in spite of the mark", async () => {
      const { startNext, clock, synced } = setUp(OFFLINE);
      await startNext();
      clock.now = after(TICK_MS);

      await startNext();

      expect(synced).toEqual(["acme/web", "acme/web"]);
    });

    test("keeps the mark while it tries again", async () => {
      const { startNext, clock, blocks, syncResults } = setUp(OFFLINE);
      await startNext();
      clock.now = after(TICK_MS);
      const during: unknown[] = [];
      Object.defineProperty(syncResults, "acme/web", {
        get: () => {
          during.push(blocks.reasonOf("item-a"));
          return { ok: false, detail: "network down" };
        },
      });

      await startNext();

      expect(during).toEqual(["repository_unsynced"]);
    });

    test("says what is wrong with the config file once the repository is synced", async () => {
      const { startNext, clock, blocks, syncResults } = setUp({
        ...OFFLINE,
        configs: {},
      });
      await startNext();
      clock.now = after(TICK_MS);
      delete syncResults["acme/web"];

      await startNext();

      expect(blocks.reasonOf("item-a")).toBe("missing_config");
    });

    test("takes the mark off when the slots are full, which is why it waits then", async () => {
      const options: Options = { ...OFFLINE };
      const { startNext, clock, blocks } = setUp(options);
      await startNext();
      clock.now = after(TICK_MS);
      options.running = RUNNING;

      expect(await startNext()).toEqual({ idle: "busy" });

      expect(blocks.reasonOf("item-a")).toBeUndefined();
    });

    test("takes the mark off when auto-run is turned off", async () => {
      const options: Options = { ...OFFLINE };
      const { startNext, clock, blocks } = setUp(options);
      await startNext();
      clock.now = after(TICK_MS);
      options.settings = { autoRun: false };

      await startNext();

      expect(blocks.reasonOf("item-a")).toBeUndefined();
    });

    test("leaves the reason of the config file that was read before", async () => {
      const { startNext, blocks } = setUp(OFFLINE);
      blocks.set("item-a", {
        reason: "missing_config",
        repository: "acme/web",
      });

      await startNext();

      expect(blocks.reasonOf("item-a")).toBe("missing_config");
    });

    test("does not mark an investigation, which starts without the config file", async () => {
      const { startNext, blocks } = setUp({
        ...OFFLINE,
        candidates: [
          candidate("item-a", 0, { kind: "investigation" }),
          candidate("item-i", 1, { kind: "investigation" }),
        ],
      });

      await startNext();

      expect(blocks.reasonOf("item-i")).toBeUndefined();
    });

    test("does not sync a marked repository that failed to sync within the wait", async () => {
      const { startNext, clock, blocks, syncResults, synced } = setUp({
        ...OFFLINE,
        configs: {},
      });
      blocks.set("item-a", {
        reason: "missing_config",
        repository: "acme/web",
      });
      await startNext();
      clock.now = after(TICK_MS);
      delete syncResults["acme/web"];

      await startNext();

      expect(synced).toEqual(["acme/web"]);
    });
  });

  test("sets the started item to running", async () => {
    const { startNext, statuses } = setUp();

    await startNext();

    expect(statuses).toEqual([["item-a", "todo", "running"]]);
  });

  test("records the start as a factory change", async () => {
    const world = setUp();

    await world.startNext();

    expect(world.changes).toEqual([
      { at: NOW, actor: "factory", reason: "start", runId: "run-1" },
    ]);
  });

  test("adds a run with the next attempt and its branch", async () => {
    const { startNext, added } = setUp({ runCount: 2 });

    await startNext();

    expect(added).toEqual([
      {
        extensionRepository: null,
        extensionSha: null,
        id: "run-1",
        workItemId: "item-a",
        attempt: 3,
        repository: "acme/web",
        repositoryId: null,
        branch: "feature/afk-12-3",
        startedAt: NOW,
        pattern: "implementation",
        commitSignature: DEFAULT_FACTORY_SETTINGS.commitSignature,
        recording: false,
      },
    ]);
  });

  test("copies the choice to keep a recording that the item has when the run starts", async () => {
    const { startNext, added } = setUp({
      changedAfterBranchCheck: { recording: true },
    });

    await startNext();

    expect(added.map((run) => run.recording)).toEqual([true]);
  });

  test("records the signature of the settings in the run that it adds", async () => {
    const { startNext, added } = setUp({
      settings: { commitSignature: "By: the setting" },
    });

    await startNext();

    expect(added.map((run) => run.commitSignature)).toEqual([
      "By: the setting",
    ]);
  });

  describe("an Issue item that awaits the pattern judgement", () => {
    // item-a は、判断を待つ Issue のタスク。item-b は、ふつうのタスク。
    const AWAITING = candidate("item-a", 0, { awaitsPatternJudgement: true });
    const ISSUE = { source: "github_issue", patternJudgedAt: null } as const;

    test("is not started", async () => {
      const { startNext } = setUp({
        candidates: [AWAITING],
        items: { "item-a": ISSUE },
      });

      expect(await startNext()).toEqual({ idle: "nothing_to_start" });
    });

    test("does not add a run for it", async () => {
      const { startNext, added } = setUp({
        candidates: [AWAITING],
        items: { "item-a": ISSUE },
      });

      await startNext();

      expect(added).toEqual([]);
    });

    test("does not check the repository of it on GitHub", async () => {
      const { startNext, checked } = setUp({
        candidates: [AWAITING],
        items: { "item-a": ISSUE },
      });

      await startNext();

      expect(checked).toEqual([]);
    });

    test("lets the next candidate start", async () => {
      const { startNext } = setUp({
        candidates: [AWAITING, ITEM_B],
        items: { "item-a": ISSUE },
      });

      expect(await startNext()).toEqual({ started: "item-b" });
    });

    test("starts once the judgement is done", async () => {
      const { startNext } = setUp({
        candidates: [{ ...AWAITING, awaitsPatternJudgement: false }],
        items: { "item-a": { ...ISSUE, patternJudgedAt: NOW } },
      });

      expect(await startNext()).toEqual({ started: "item-a" });
    });

    test("starts with the pattern that the factory chose", async () => {
      const { startNext, added } = setUp({
        candidates: [{ ...AWAITING, awaitsPatternJudgement: false }],
        items: {
          "item-a": {
            ...ISSUE,
            pattern: "requirements_first",
            patternChosenBy: "factory",
          },
        },
      });

      await startNext();

      expect(added.map((run) => run.pattern)).toEqual(["requirements_first"]);
    });

    test("starts with the default pattern when the factory chose the default", async () => {
      const { startNext, added } = setUp({
        candidates: [{ ...AWAITING, awaitsPatternJudgement: false }],
        items: { "item-a": { ...ISSUE, patternChosenBy: "factory" } },
      });

      await startNext();

      expect(added.map((run) => run.pattern)).toEqual(["implementation"]);
    });

    test("starts with the default pattern when the attempt to judge it failed", async () => {
      const { startNext, added } = setUp({
        candidates: [{ ...AWAITING, awaitsPatternJudgement: false }],
        items: { "item-a": { ...ISSUE, patternJudgedAt: NOW } },
      });

      await startNext();

      expect(added.map((run) => run.pattern)).toEqual(["implementation"]);
    });
  });

  describe("an item whose pattern is being judged", () => {
    test("is not started although its mark is written", async () => {
      const { startNext } = setUp({
        candidates: [ITEM_A],
        items: { "item-a": { source: "github_issue", patternJudgedAt: NOW } },
        judging: ["item-a"],
      });

      expect(await startNext()).toEqual({ idle: "nothing_to_start" });
    });

    test("lets the next candidate start", async () => {
      const { startNext } = setUp({ judging: ["item-a"] });

      expect(await startNext()).toEqual({ started: "item-b" });
    });
  });

  describe("an item with a start time", () => {
    const LATER = new Date(NOW.getTime() + 60_000);
    const SCHEDULED_A = { ...ITEM_A, startAfter: LATER };

    test("is passed over for the item behind it until the time comes", async () => {
      const { startNext } = setUp({ candidates: [SCHEDULED_A, ITEM_B] });

      expect(await startNext()).toEqual({ started: "item-b" });
    });

    test("is not checked while it waits", async () => {
      const { startNext, checked } = setUp({ candidates: [SCHEDULED_A] });

      const result = await startNext();

      expect([result, checked]).toEqual([{ idle: "nothing_to_start" }, []]);
    });

    test("starts in the order of the queue once the time comes", async () => {
      const { startNext, clock } = setUp({ candidates: [SCHEDULED_A, ITEM_B] });
      clock.now = LATER;

      expect(await startNext()).toEqual({ started: "item-a" });
    });

    test("does not start while it is on hold, even after the time", async () => {
      const { startNext, clock } = setUp({
        candidates: [{ ...SCHEDULED_A, status: "on_hold" }],
      });
      clock.now = LATER;

      expect(await startNext()).toEqual({ idle: "nothing_to_start" });
    });

    test("loses the mark of an earlier check while it waits", async () => {
      const { startNext, blocks } = setUp({ candidates: [SCHEDULED_A] });
      blocks.set("item-a", {
        reason: "missing_config",
        repository: "acme/web",
      });

      await startNext();

      expect(blocks.list()).toEqual([]);
    });

    test("is not started when it got the time while the round checked it", async () => {
      const { startNext, added } = setUp({
        candidates: [ITEM_A],
        changedAfterBranchCheck: { startAfter: LATER },
      });

      await startNext();

      expect(added).toEqual([]);
    });

    test("does not open the way past the review backlog", async () => {
      const { startNext, configChecks } = setUp({
        candidates: [{ ...SCHEDULED_A, kind: "investigation" }],
        inReview: 3,
      });

      const result = await startNext();

      expect([result, configChecks.count]).toEqual([
        { idle: "review_backlog" },
        1,
      ]);
    });
  });

  describe("an item whose text was edited while the round checked it", () => {
    test("is not started when the edit put it back to awaiting the judgement", async () => {
      const { startNext, added } = setUp({
        candidates: [ITEM_A],
        changedAfterBranchCheck: {
          source: "github_issue",
          patternJudgedAt: new Date("2026-12-03T08:00:00.000Z"),
        },
      });

      await startNext();

      expect(added).toEqual([]);
    });

    test("is not started when the judgement began meanwhile", async () => {
      const { startNext, added } = setUp({
        candidates: [ITEM_A],
        judgingAfterBranchCheck: ["item-a"],
      });

      await startNext();

      expect(added).toEqual([]);
    });
  });

  test("writes the pattern that the item has when the run starts", async () => {
    const { startNext, added } = setUp({
      items: { "item-a": { pattern: "design_first" } },
    });

    await startNext();

    expect(added.map((run) => run.pattern)).toEqual(["design_first"]);
  });

  test("records the GitHub ID of the repository that the product registered", async () => {
    const { startNext, added } = setUp({
      githubIds: { "acme/web": "R_1" },
    });

    await startNext();

    expect(added.map((run) => run.repositoryId)).toEqual(["R_1"]);
  });

  test("runs the added run", async () => {
    const { startNext, started } = setUp();

    await startNext();

    expect(started).toEqual(["run-1"]);
  });

  test("returns before the run finishes", async () => {
    const { startNext } = setUp({ runWorkItem: () => new Promise(() => {}) });

    expect(await startNext()).toEqual({ started: "item-a" });
  });

  test("reports a run that throws", async () => {
    const failure = new Error("database is locked");
    const { startNext, errors } = setUp({
      runWorkItem: () => Promise.reject(failure),
    });

    await startNext();
    // 待たずに始めた実行の失敗は、次の micro task で届く。
    await Promise.resolve();

    expect(errors).toEqual([failure]);
  });

  test("does not report the run settled while it runs", async () => {
    const { startNext, settled } = setUp({
      runWorkItem: () => new Promise(() => {}),
    });

    await startNext();
    await Promise.resolve();

    expect(settled.count).toBe(0);
  });

  test("reports the run settled once it finishes", async () => {
    const finish = Promise.withResolvers<void>();
    const { startNext, settled } = setUp({ runWorkItem: () => finish.promise });
    await startNext();

    finish.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(settled.count).toBe(1);
  });

  test("reports the run settled when it throws", async () => {
    const { startNext, settled } = setUp({
      runWorkItem: () => Promise.reject(new Error("database is locked")),
    });

    await startNext();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(settled.count).toBe(1);
  });

  test("does not report a settled run when nothing started", async () => {
    const { startNext, settled } = setUp({ settings: { autoRun: false } });

    await startNext();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(settled.count).toBe(0);
  });

  test("skips an item deleted while checking", async () => {
    const { startNext } = setUp({ deleted: ["item-a"] });

    expect(await startNext()).toEqual({ started: "item-b" });
  });

  test("skips an item whose status changed while checking", async () => {
    const { startNext } = setUp({ unmovable: ["item-a"] });

    expect(await startNext()).toEqual({ started: "item-b" });
  });

  test("fails the added run when the status changed while checking", async () => {
    const { startNext, updates } = setUp({
      candidates: [ITEM_A],
      unmovable: ["item-a"],
    });

    await startNext();

    expect(updates).toEqual([
      [
        "run-1",
        {
          result: "failed",
          failureKind: "agent_error",
          failureDetail: "the work item changed before start",
          finishedAt: NOW,
        },
      ],
    ]);
  });

  test("does not run an item whose status changed while checking", async () => {
    const { startNext, started } = setUp({
      candidates: [ITEM_A],
      unmovable: ["item-a"],
    });

    await startNext();

    expect(started).toEqual([]);
  });

  test("leaves the item waiting when the run cannot be added", async () => {
    const { startNext, statuses } = setUp({
      addRun: () => {
        throw new Error("database is locked");
      },
    });

    await startNext().catch(() => {});

    expect(statuses).toEqual([]);
  });

  test("records the reason a check did not start", async () => {
    const { startNext, recorded } = setUp({ settings: { autoRun: false } });

    await startNext();

    expect(recorded).toEqual([{ idle: "auto_run_off" }]);
  });

  test("records the item a check started", async () => {
    const { startNext, recorded } = setUp();

    await startNext();

    expect(recorded).toEqual([{ started: "item-a" }]);
  });

  test("records a shared check once", async () => {
    const { startNext, recorded } = setUp();

    await Promise.all([startNext(), startNext()]);

    expect(recorded).toHaveLength(1);
  });

  test("records nothing when a check throws", async () => {
    const { startNext, recorded } = setUp({
      addRun: () => {
        throw new Error("database is locked");
      },
    });

    await startNext().catch(() => {});

    expect(recorded).toEqual([]);
  });

  test("shares one check between concurrent calls", async () => {
    const { startNext, added } = setUp();

    await Promise.all([startNext(), startNext()]);

    expect(added).toHaveLength(1);
  });

  test("starts no todo item while a stopped flow has not ended", async () => {
    const world = setUp({ active: true });

    expect(await world.startNext()).toEqual({ idle: "busy" });
  });

  test("checks again after the previous check finished", async () => {
    const { startNext, synced } = setUp({ candidates: [ITEM_A] });
    await startNext();

    await startNext();

    expect(synced).toEqual(["acme/web", "acme/web"]);
  });
});

const DENIED: RepositoryCheckOutcome = { kind: "denied", reason: "no_push" };

describe("GitHub checks before start", () => {
  test("checks the repository of the item it starts", async () => {
    const world = setUp();

    await world.startNext();

    expect(world.checked).toEqual([["web", "acme/web"]]);
  });

  test("marks an item whose repository may not be used", async () => {
    const world = setUp({ access: { "acme/web": DENIED } });

    await world.startNext();

    expect(world.blocks.get("item-a")).toEqual({
      reason: "no_push",
      repository: "acme/web",
    });
  });

  // item-a と item-c は acme/web を使い、間の item-b は acme/api を使う。item-b は、設定のファイルがなく着手しない。
  // 人は、item-b のリポジトリを確かめている間に、画面の「再確認」で、acme/web を使えると分かって印が外れる。
  test("does not reuse a denial within a check once the person rechecks the repository", async () => {
    const answers: Record<string, RepositoryCheckOutcome> = {
      "acme/web": DENIED,
    };
    const held: { world?: ReturnType<typeof setUp> } = {};
    held.world = setUp({
      candidates: [ITEM_A, ITEM_B, candidate("item-c", 2)],
      configs: { "acme/web": "config" },
      checkRepository: async (_productId, fullName) => {
        if (fullName === "acme/api") {
          answers["acme/web"] = {
            kind: "allowed",
            fullName: "acme/web",
            githubId: "R_1",
          };
          held.world?.blocks.clearAccess("acme/web");
        }
        return (
          answers[fullName] ?? { kind: "allowed", fullName, githubId: "R_1" }
        );
      },
    });

    expect(await held.world.startNext()).toEqual({ started: "item-c" });
  });

  test("starts the next item when a repository may not be used", async () => {
    const world = setUp({ access: { "acme/web": DENIED } });

    expect(await world.startNext()).toEqual({ started: "item-b" });
  });

  test("does not sync a repository that may not be used", async () => {
    const world = setUp({ access: { "acme/web": DENIED } });

    await world.startNext();

    expect(world.synced).toEqual(["acme/api"]);
  });

  test.each([
    ["timeout", "gh_timeout", "gh_timeout"],
    ["not logged in", "gh_unauthenticated", "gh_not_logged_in"],
  ] as const)("stays idle when gh fails (%s)", async (_case, failure, idle) => {
    const world = setUp({
      access: { "acme/web": { kind: "failed", failure } },
    });

    expect(await world.startNext()).toEqual({ idle });
  });

  test("marks nothing when gh fails", async () => {
    const world = setUp({
      access: { "acme/web": { kind: "failed", failure: "gh_network" } },
    });

    await world.startNext();

    expect(world.blocks.list()).toEqual([]);
  });

  test("logs the kind of a gh failure", async () => {
    const world = setUp({
      access: { "acme/web": { kind: "failed", failure: "gh_network" } },
    });

    await world.startNext();

    expect(String(world.errors[0])).toContain("acme/web on GitHub: gh_network");
  });

  test("logs the failure of one repository once in the recheck wait", async () => {
    const world = setUp({
      access: { "acme/web": { kind: "failed", failure: "gh_network" } },
    });
    await world.startNext();
    world.clock.now = new Date(NOW.getTime() + TICK_MS);

    await world.startNext();

    expect(world.errors).toHaveLength(1);
  });

  test("logs the failure again after the recheck wait", async () => {
    const world = setUp({
      access: { "acme/web": { kind: "failed", failure: "gh_network" } },
    });
    await world.startNext();
    world.clock.now = new Date(NOW.getTime() + RECHECK_WAIT_MS);

    await world.startNext();

    expect(world.errors).toHaveLength(2);
  });

  test("forgets the logged failure once the repository can be checked", async () => {
    const world = setUp({
      access: { "acme/web": { kind: "failed", failure: "gh_network" } },
    });
    await world.startNext();
    world.accessAnswers["acme/web"] = DENIED;
    world.clock.now = new Date(NOW.getTime() + TICK_MS);
    await world.startNext();
    world.accessAnswers["acme/web"] = { kind: "failed", failure: "gh_network" };
    world.clock.now = new Date(NOW.getTime() + 2 * TICK_MS);
    world.listed.candidates = [candidate("item-c", 2)];

    await world.startNext();

    expect(world.errors).toHaveLength(2);
  });

  test("checks a repository once per check", async () => {
    const world = setUp({
      access: { "acme/web": DENIED },
      candidates: [ITEM_A, candidate("item-c", 1)],
    });

    await world.startNext();

    expect(world.checked).toEqual([["web", "acme/web"]]);
  });

  test("checks the same name again for another product in one check", async () => {
    // 2つのプロダクトの行は、同じ名前でも、別の GitHub の ID を持ちうる。
    const world = setUp({
      access: { "acme/web": DENIED },
      products: [...PRODUCTS, product("other", ["acme/web"])],
      candidates: [ITEM_A, candidate("item-c", 1, { productId: "other" })],
    });

    await world.startNext();

    expect(world.checked).toEqual([
      ["web", "acme/web"],
      ["other", "acme/web"],
    ]);
  });

  test("does not let a check for one product hold back a marked item of another", async () => {
    const world = setUp({
      access: { "acme/web": DENIED },
      products: [...PRODUCTS, product("other", ["acme/web"])],
      candidates: [ITEM_A],
    });
    await world.startNext();
    world.listed.candidates = [
      ITEM_A,
      candidate("item-c", 1, { productId: "other" }),
    ];
    world.blocks.set("item-c", { reason: "no_push", repository: "acme/web" });
    world.clock.now = new Date(NOW.getTime() + TICK_MS);

    await world.startNext();

    expect(world.checked).toEqual([
      ["web", "acme/web"],
      ["other", "acme/web"],
    ]);
  });

  test("does not check a marked item again within the recheck wait", async () => {
    const world = setUp({
      access: { "acme/web": DENIED },
      candidates: [ITEM_A],
    });
    await world.startNext();
    world.clock.now = new Date(NOW.getTime() + TICK_MS);

    await world.startNext();

    expect(world.checked).toHaveLength(1);
  });

  test("checks a marked item again after the recheck wait", async () => {
    const world = setUp({
      access: { "acme/web": DENIED },
      candidates: [ITEM_A],
    });
    await world.startNext();
    world.clock.now = new Date(NOW.getTime() + RECHECK_WAIT_MS);

    await world.startNext();

    expect(world.checked).toHaveLength(2);
  });

  test("does not fetch a marked repository again while its last fetch is recent", async () => {
    // 複製を最新にするのに1分かかり、確かめた時刻より、最新にした時刻が1分遅れる。
    const world = setUp({
      candidates: [ITEM_A],
      configs: {},
      syncTakesMs: 60_000,
    });
    await world.startNext();
    world.clock.now = new Date(NOW.getTime() + RECHECK_WAIT_MS);

    await world.startNext();

    expect(world.synced).toHaveLength(1);
  });

  test("checks a marked item at once when an unmarked item uses its repository", async () => {
    const world = setUp({
      access: { "acme/web": DENIED },
      candidates: [ITEM_A],
    });
    await world.startNext();
    world.listed.candidates = [ITEM_A, candidate("item-c", 1)];
    world.clock.now = new Date(NOW.getTime() + TICK_MS);

    await world.startNext();

    expect(world.checked).toHaveLength(2);
  });

  test("starts a marked item once its repository may be used again", async () => {
    const world = setUp({
      access: { "acme/web": DENIED },
      candidates: [ITEM_A],
    });
    await world.startNext();
    delete world.accessAnswers["acme/web"];
    world.clock.now = new Date(NOW.getTime() + RECHECK_WAIT_MS);

    expect(await world.startNext()).toEqual({ started: "item-a" });
  });

  test("syncs a renamed repository under its new name", async () => {
    const world = setUp({
      renamedTo: { "acme/web": "acme/site" },
      configs: { "acme/site": "config", "acme/api": "config" },
    });

    await world.startNext();

    expect(world.synced).toEqual(["acme/site"]);
  });

  test("adds the run with the extension repository the product has when it starts", async () => {
    const world = setUp({
      extensions: { web: "acme/kit" },
      configs: { "acme/web": "config" },
    });

    await world.startNext();

    expect(world.added[0]?.extensionRepository).toBe("acme/kit");
  });

  test("adds the run with the commit the check judged, so that the run reads only that commit", async () => {
    const world = setUp({
      extensions: { web: "acme/kit" },
      configs: { "acme/web": "config" },
    });

    await world.startNext();

    expect(world.added[0]?.extensionSha).toBe(EXTENSION_SHA);
  });

  test("adds the run with the head the check synced, not the commit of an earlier round", async () => {
    const newHead = "f".repeat(40);
    const world = setUp({
      extensions: { web: "acme/kit" },
      configs: { "acme/web": "config" },
      syncs: { "acme/kit": { ok: true, defaultBranch: "main", sha: newHead } },
    });

    await world.startNext();

    expect(world.added[0]?.extensionSha).toBe(newHead);
  });

  test("adds a run without an extension repository for a product that has none", async () => {
    const world = setUp({ configs: { "acme/web": "config" } });

    await world.startNext();

    expect([
      world.added[0]?.extensionRepository,
      world.added[0]?.extensionSha,
    ]).toEqual([null, null]);
  });

  // 監査は、作る側の設定から独立に見直すので、プロダクトの拡張を実行に写さない。着手の前の確かめは、ほかのタスクと同じである。
  test("adds the run of an audit without the extension repository of the product", async () => {
    const world = setUp({
      extensions: { web: "acme/kit" },
      configs: { "acme/web": "config" },
      items: { "item-a": { source: "audit" } },
    });

    await world.startNext();

    expect([
      world.added[0]?.extensionRepository,
      world.added[0]?.extensionSha,
    ]).toEqual([null, null]);
  });

  test("still starts an audit when the extension repository of the product is valid", async () => {
    const world = setUp({
      extensions: { web: "acme/kit" },
      configs: { "acme/web": "config" },
      items: { "item-a": { source: "audit" } },
    });

    expect(await world.startNext()).toEqual({ started: "item-a" });
  });

  test("adds the run of a renamed repository under its new name", async () => {
    const world = setUp({
      renamedTo: { "acme/web": "acme/site" },
      configs: { "acme/site": "config", "acme/api": "config" },
    });

    await world.startNext();

    expect(world.added[0]?.repository).toBe("acme/site");
  });
});

describe("GitHub checks before resume", () => {
  // 一時停止のタスクは、別のプロダクトの acme/gone を使い、そのリポジトリは使ってはいけない。
  const DENIED_PAUSED: Options = {
    paused: [{ ...PAUSED, repository: "acme/gone" }],
    candidates: [
      ITEM_A,
      candidate("item-p", 9, { status: "paused", productId: "gone" }),
    ],
    products: [...PRODUCTS, product("gone", ["acme/gone"])],
    access: { "acme/gone": DENIED },
  };

  test("checks the repository of the paused run", async () => {
    const world = setUp(WITH_PAUSED);

    await world.startNext();

    expect(world.checked[0]).toEqual(["web", "acme/web"]);
  });

  test("checks the run of an item without a product by name", async () => {
    const world = setUp({
      paused: [PAUSED],
      candidates: [
        candidate("item-p", 9, { status: "paused", productId: null }),
      ],
    });

    await world.startNext();

    expect(world.checked[0]).toEqual([null, "acme/web"]);
  });

  test("keeps a run paused when its repository may not be used", async () => {
    const world = setUp({ ...WITH_PAUSED, access: { "acme/web": DENIED } });

    await world.startNext();

    expect(world.statuses).toEqual([]);
  });

  test("marks a paused item whose repository may not be used", async () => {
    const world = setUp({ ...WITH_PAUSED, access: { "acme/web": DENIED } });

    await world.startNext();

    expect(world.blocks.get("item-p")).toEqual({
      reason: "no_push",
      repository: "acme/web",
    });
  });

  test("stays idle when gh fails before a resume", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      access: { "acme/web": { kind: "failed", failure: "gh_rate_limited" } },
    });

    expect(await world.startNext()).toEqual({ idle: "gh_rate_limited" });
  });

  test("starts a todo item while a denied paused run waits", async () => {
    const world = setUp(DENIED_PAUSED);
    await world.startNext();
    world.clock.now = new Date(NOW.getTime() + TICK_MS);

    expect(await world.startNext()).toEqual({ started: "item-a" });
  });

  test("keeps the mark of a paused item through the next check", async () => {
    const world = setUp(DENIED_PAUSED);
    await world.startNext();
    world.clock.now = new Date(NOW.getTime() + TICK_MS);

    await world.startNext();

    expect(world.blocks.get("item-p")).toEqual({
      reason: "no_push",
      repository: "acme/gone",
    });
  });

  test("resumes once the repository may be used again", async () => {
    const world = setUp({ ...WITH_PAUSED, access: { "acme/web": DENIED } });
    await world.startNext();
    delete world.accessAnswers["acme/web"];
    world.clock.now = new Date(NOW.getTime() + RECHECK_WAIT_MS);

    expect(await world.startNext()).toEqual({ started: "item-p" });
  });

  test("starts nothing when the paused run changed while checking", async () => {
    const world = setUp({ ...WITH_PAUSED, pausedAfterCheck: [] });

    expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
  });
});

describe("GitHub checks when another repository holds the new name", () => {
  // 確かめた acme/web は、GitHub では acme/site に改名している。
  // 同じプロダクトの別の行(別の GitHub の ID)が acme/site を持つので、保存先は名前を書き戻さない。
  const TAKEN: Options = {
    candidates: [candidate("item-a", 0, { repository: "acme/web" }), ITEM_B],
    products: [
      product("web", ["acme/web", "acme/site"]),
      product("api", ["acme/api"]),
    ],
    access: {
      "acme/web": { kind: "allowed", fullName: "acme/site", githubId: "R_1" },
    },
    configs: { "acme/api": "config" },
  };

  test("starts the next item", async () => {
    const world = setUp(TAKEN);

    expect(await world.startNext()).toEqual({ started: "item-b" });
  });

  test("does not sync the name the item did not choose", async () => {
    const world = setUp(TAKEN);

    await world.startNext();

    expect(world.synced).toEqual(["acme/api"]);
  });

  test("does not mark the item", async () => {
    const world = setUp(TAKEN);

    await world.startNext();

    expect(world.blocks.get("item-a")).toBeUndefined();
  });
});

describe("GitHub checks before resuming a renamed repository", () => {
  // acme/web は acme/site に改名し、保存先は、プロダクトの行を新しい名前に書き換えてある。
  // 一時停止の実行は、動き始めたときの acme/web を持つ。
  const RENAMED: Options = {
    ...WITH_PAUSED,
    products: [product("web", ["acme/site"]), product("api", ["acme/api"])],
  };

  const FOUND: GithubAnswer<FoundRepository> = {
    ok: true,
    value: {
      viewerLogin: "kumo-labs",
      repository: {
        githubId: "R_1",
        fullName: "acme/site",
        isPrivate: false,
        isArchived: false,
        permission: "WRITE",
        owner: { kind: "organization", login: "acme", viewerIsMember: true },
      },
    },
  };

  // 保存した acme/site の行(ID は R_1)を持つ、本物の確かめを組み立て、GitHub への問い合わせを記録する。
  function realCheck(asked: string[]): CheckRepository {
    return createCheckRepository({
      products: {
        findRepository: (productId, fullName) =>
          fullName === "acme/site"
            ? {
                id: "row-site",
                productId,
                fullName,
                githubId: "R_1",
                lastCheck: null,
              }
            : undefined,
        recordRepositoryCheck: () => {},
      },
      github: {
        findById: async (githubId) => {
          asked.push(`id:${githubId}`);
          return FOUND;
        },
        findByName: async (fullName) => {
          asked.push(`name:${fullName}`);
          return FOUND;
        },
      },
      clock: { now: () => NOW },
    });
  }

  test("asks GitHub by the stored id, not by the old name", async () => {
    const asked: string[] = [];
    const world = setUp({ ...RENAMED, checkRepository: realCheck(asked) });

    await world.startNext();

    expect(asked).toEqual(["id:R_1"]);
  });

  test("resumes the run after the check by id", async () => {
    const world = setUp({ ...RENAMED, checkRepository: realCheck([]) });

    expect(await world.startNext()).toEqual({ started: "item-p" });
  });

  test("checks the repository the paused item chose", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      candidates: [
        ITEM_A,
        candidate("item-p", 9, { status: "paused", repository: "acme/site" }),
      ],
      products: [
        product("web", ["acme/web", "acme/site"]),
        product("api", ["acme/api"]),
      ],
    });

    await world.startNext();

    expect(world.checked[0]).toEqual(["web", "acme/site"]);
  });

  test("checks the current name of the work item", async () => {
    const world = setUp(RENAMED);

    await world.startNext();

    expect(world.checked[0]).toEqual(["web", "acme/site"]);
  });

  test.each<[string, Options]>([
    [
      "product without repositories",
      { products: [product("web", []), product("api", ["acme/api"])] },
    ],
    [
      "item without a product",
      {
        candidates: [
          candidate("item-p", 9, { status: "paused", productId: null }),
        ],
      },
    ],
  ])(
    "asks GitHub by the run's name without a current repository (%s)",
    async (_case, options) => {
      const asked: string[] = [];
      const world = setUp({
        ...WITH_PAUSED,
        ...options,
        checkRepository: realCheck(asked),
      });

      await world.startNext();

      expect(asked).toEqual(["name:acme/web"]);
    },
  );

  test("looks up the run's name when the repository was renamed", async () => {
    const world = setUp(RENAMED);

    await world.startNext();

    expect(world.lookedUp).toEqual(["acme/web"]);
  });

  test("asks GitHub afresh before a resume", async () => {
    const world = setUp(WITH_PAUSED);

    await world.startNext();

    expect(world.checkOptions).toEqual([{ reuse: false }]);
  });

  test("lets a start reuse a remembered check", async () => {
    const world = setUp();

    await world.startNext();

    expect(world.checkOptions).toEqual([{ reuse: true }]);
  });

  test("keeps the not-found mark while a recheck ends the same way", async () => {
    const world = setUp({
      ...RENAMED,
      runNameAnswer: foundByName("acme/web", "R_2"),
    });
    await world.startNext();
    world.clock.now = new Date(NOW.getTime() + RECHECK_WAIT_MS);

    await world.startNext();

    expect(world.marksAtLookup).toEqual([
      undefined,
      { reason: "not_found", repository: "acme/web" },
    ]);
  });

  test("clears the not-found mark once the run's name leads to the repository again", async () => {
    const world = setUp({
      ...RENAMED,
      runNameAnswer: foundByName("acme/web", "R_2"),
    });
    await world.startNext();
    world.clock.now = new Date(NOW.getTime() + RECHECK_WAIT_MS);
    world.runNameAnswer.current = foundByName("acme/web");

    await world.startNext();

    expect(world.blocks.get("item-p")).toBeUndefined();
  });

  test("does not look up the run's name when it is the current name", async () => {
    const world = setUp(WITH_PAUSED);

    await world.startNext();

    expect(world.lookedUp).toEqual([]);
  });

  test("resumes when the run's name still leads to the same repository", async () => {
    const world = setUp(RENAMED);

    expect(await world.startNext()).toEqual({ started: "item-p" });
  });

  test.each<[string, GithubAnswer<FoundRepository>]>([
    ["another repository took the name", foundByName("acme/web", "R_2")],
    [
      "nothing has the name",
      { ok: true, value: { viewerLogin: "kumo-labs", repository: null } },
    ],
  ])(
    "does not resume when the run's name no longer leads to the repository (%s)",
    async (_case, runNameAnswer) => {
      const world = setUp({ ...RENAMED, runNameAnswer });

      expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
    },
  );

  test("does not resume when the check knows no id to compare", async () => {
    const world = setUp({
      ...RENAMED,
      access: {
        "acme/site": { kind: "allowed", fullName: "acme/site", githubId: null },
      },
    });

    expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
  });

  test("marks the paused item as not found when another repository took the run's name", async () => {
    const world = setUp({
      ...RENAMED,
      runNameAnswer: foundByName("acme/web", "R_2"),
    });

    await world.startNext();

    expect(world.blocks.get("item-p")).toEqual({
      reason: "not_found",
      repository: "acme/web",
    });
  });

  test("does not resume when the run's name cannot be looked up", async () => {
    const world = setUp({
      ...RENAMED,
      runNameAnswer: { ok: false, failure: "gh_network" },
    });

    expect(await world.startNext()).toEqual({ idle: "gh_network" });
  });

  test("resumes by the run's name without a current repository", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      products: [product("web", []), product("api", ["acme/api"])],
      checkRepository: realCheck([]),
    });

    expect(await world.startNext()).toEqual({ started: "item-p" });
  });
});

describe("setup items", () => {
  const SETUP_A = candidate("item-a", 0, { kind: "setup" });
  // 設定のファイルが、どのリポジトリにもない。
  const NO_CONFIGS = { configs: {} } as const;

  test("starts a setup item when the config file is missing", async () => {
    const world = setUp({ candidates: [SETUP_A], ...NO_CONFIGS });

    expect(await world.startNext()).toEqual({ started: "item-a" });
  });

  test("starts the run of a setup item with the branch of the chore kind", async () => {
    const world = setUp({ candidates: [SETUP_A], ...NO_CONFIGS });

    await world.startNext();

    expect(world.added[0]?.branch).toBe("chore/afk-12");
  });

  test("leaves no mark on a setup item that may start", async () => {
    const world = setUp({ candidates: [SETUP_A], ...NO_CONFIGS });

    await world.startNext();

    expect(world.blocks.get("item-a")).toBeUndefined();
  });

  test("does not start a setup item when the config file is already there", async () => {
    const world = setUp({ candidates: [SETUP_A] });

    expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
  });

  test("marks a setup item that finds the config file already there", async () => {
    const world = setUp({ candidates: [SETUP_A] });

    await world.startNext();

    expect(world.blocks.get("item-a")).toEqual({
      reason: "config_present",
      repository: "acme/web",
    });
  });

  test("goes on to the next item when the config file is already there", async () => {
    const world = setUp({ candidates: [SETUP_A, ITEM_B] });

    expect(await world.startNext()).toEqual({ started: "item-b" });
  });

  test("keeps the mark of a malformed config on a setup item", async () => {
    const world = setUp({
      candidates: [SETUP_A],
      configs: { "acme/web": "{" },
    });

    await world.startNext();

    expect(world.blocks.get("item-a")).toMatchObject({
      reason: "invalid_config",
    });
  });

  test("does not start an ordinary item when the config file is missing", async () => {
    const world = setUp({ candidates: [ITEM_A], ...NO_CONFIGS });

    expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
  });

  test("skips an ordinary item above a setup item when the config file is missing", async () => {
    const world = setUp({
      candidates: [ITEM_A, candidate("item-c", 1, { kind: "setup" })],
      ...NO_CONFIGS,
    });

    expect(await world.startNext()).toEqual({ started: "item-c" });
  });

  test("still checks whether the repository may be used before it starts a setup item", async () => {
    const world = setUp({
      candidates: [SETUP_A],
      ...NO_CONFIGS,
      access: { "acme/web": { kind: "denied", reason: "no_push" } },
    });

    await world.startNext();

    expect(world.blocks.get("item-a")).toEqual({
      reason: "no_push",
      repository: "acme/web",
    });
  });

  test("does not start a setup item whose repository may not be used", async () => {
    const world = setUp({
      candidates: [SETUP_A],
      ...NO_CONFIGS,
      access: { "acme/web": { kind: "denied", reason: "archived" } },
    });

    expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
  });

  test("asks for the review backlog limit like any other item", async () => {
    const world = setUp({
      candidates: [SETUP_A],
      ...NO_CONFIGS,
      inReview: DEFAULT_FACTORY_SETTINGS.reviewBacklogLimit,
    });

    expect(await world.startNext()).toEqual({ idle: "review_backlog" });
  });
});

describe("one setup item at a time for a repository", () => {
  // 先に進んでいる初期設定のタスク(item-a)と、後から積んだ同じリポジトリの初期設定のタスク(item-c)。
  function behind(earlierStatus: Candidate["status"]): Candidate[] {
    return [
      candidate("item-a", 0, { kind: "setup", status: earlierStatus }),
      candidate("item-c", 1, { kind: "setup" }),
    ];
  }
  const NO_CONFIGS = { configs: {} } as const;

  test.each(["running", "paused", "in_review"] as const)(
    "does not start a setup item while another one of the repository is %s",
    async (earlier) => {
      const world = setUp({ candidates: behind(earlier), ...NO_CONFIGS });

      expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
    },
  );

  test("marks the later setup item with the reason", async () => {
    const world = setUp({ candidates: behind("in_review"), ...NO_CONFIGS });

    await world.startNext();

    expect(world.blocks.get("item-c")).toEqual({
      reason: "setup_in_progress",
      repository: "acme/web",
    });
  });

  test("goes on to the next item when a setup item is held back", async () => {
    const world = setUp({
      candidates: [...behind("in_review"), ITEM_B],
      ...NO_CONFIGS,
      configs: { "acme/web": "{", "acme/api": "config" },
    });

    expect(await world.startNext()).toEqual({ started: "item-b" });
  });

  test.each(["done", "canceled", "failed"] as const)(
    "starts a setup item once the other one of the repository is %s",
    async (earlier) => {
      const world = setUp({ candidates: behind(earlier), ...NO_CONFIGS });

      expect(await world.startNext()).toEqual({ started: "item-c" });
    },
  );

  test("starts a setup item that was held back once the other one is gone", async () => {
    const world = setUp({ candidates: behind("in_review"), ...NO_CONFIGS });
    await world.startNext();

    world.listed.candidates = behind("done");

    expect(await world.startNext()).toEqual({ started: "item-c" });
  });

  test("starts the earlier setup item first when both are waiting", async () => {
    const world = setUp({
      candidates: [
        candidate("item-a", 0, { kind: "setup" }),
        candidate("item-c", 1, { kind: "setup" }),
      ],
      ...NO_CONFIGS,
    });

    expect(await world.startNext()).toEqual({ started: "item-a" });
  });

  test("never holds back the earlier item behind a later waiting one", async () => {
    const world = setUp({
      candidates: [
        candidate("item-a", 1, { kind: "setup" }),
        candidate("item-c", 0, { kind: "setup", status: "in_review" }),
      ],
      ...NO_CONFIGS,
    });

    expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
  });

  test("does not hold back a setup item of another repository", async () => {
    const world = setUp({
      candidates: [
        candidate("item-p", 0, { kind: "setup", status: "in_review" }),
        candidate("item-c", 1, { kind: "setup", productId: "api" }),
      ],
      ...NO_CONFIGS,
    });

    expect(await world.startNext()).toEqual({ started: "item-c" });
  });

  test("holds back a setup item of another product that uses the same repository by name", async () => {
    const world = setUp({
      candidates: [
        candidate("item-p", 0, {
          kind: "setup",
          status: "in_review",
          productId: "web",
        }),
        candidate("item-c", 1, { kind: "setup", productId: "mirror" }),
      ],
      products: [...PRODUCTS, product("mirror", ["ACME/Web"])],
      ...NO_CONFIGS,
    });

    expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
  });

  test("holds back a setup item whose repository has another name but the same GitHub ID", async () => {
    const world = setUp({
      candidates: [
        candidate("item-p", 0, { kind: "setup", status: "in_review" }),
        candidate("item-c", 1, { kind: "setup", productId: "mirror" }),
      ],
      products: [...PRODUCTS, product("mirror", ["acme/renamed"])],
      githubIds: { "acme/web": "R_1", "acme/renamed": "R_1" },
      ...NO_CONFIGS,
    });

    expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
  });

  test("does not hold back an ordinary item behind a setup item of the repository", async () => {
    const world = setUp({
      candidates: [
        candidate("item-p", 0, { kind: "setup", status: "in_review" }),
        candidate("item-c", 1),
      ],
    });

    expect(await world.startNext()).toEqual({ started: "item-c" });
  });

  test("does not count an ordinary item in review as a setup item in progress", async () => {
    const world = setUp({
      candidates: [
        candidate("item-p", 0, { status: "in_review" }),
        candidate("item-c", 1, { kind: "setup" }),
      ],
      ...NO_CONFIGS,
    });

    expect(await world.startNext()).toEqual({ started: "item-c" });
  });
});

describe("change requests", () => {
  // 確認待ちのタスク item-r の、PR を作った実行。着手のコミットと PR の番号を持つ。
  const ORIGIN: InReviewRun = {
    ...RUNNING,
    id: "run-o",
    workItemId: "item-r",
    attempt: 1,
    branch: "feature/afk-9",
    result: "succeeded",
    phase: "publishing",
    startSha: SHA,
    prNumber: 7,
    prUrl: "https://github.com/acme/web/pull/7",
    defaultBranch: "main",
    workItemKind: "feature",
  };
  const REQUEST: ChangeRequest = {
    id: "request-1",
    workItemId: "item-r",
    originRunId: "run-o",
    entries: [
      {
        id: "entry-1",
        kind: "screen",
        github: null,
        body: "Rename the helper.",
        reply: null,
      },
    ],
    requestedAt: NOW,
    runId: null,
    withdrawnAt: null,
  };
  const WITH_REQUEST: Options = {
    requests: [REQUEST],
    origins: [ORIGIN],
    items: { "item-r": { status: "in_review" } },
  };

  describe("while the factory holds new work", () => {
    test("leaves the request queued", async () => {
      const world = setUp({ ...WITH_REQUEST, hold: { active: true } });

      expect(await world.startNext()).toEqual({ idle: "held" });
    });

    test("starts no revision run", async () => {
      const world = setUp({ ...WITH_REQUEST, hold: { active: true } });

      await world.startNext();

      expect(world.revisions).toEqual([]);
    });

    test("starts no revision run when the hold begins during the GitHub check", async () => {
      const hold = { active: false };
      const world = setUp({
        ...WITH_REQUEST,
        hold,
        checkRepository: async (_productId, fullName) => {
          hold.active = true;
          return { kind: "allowed", fullName, githubId: "R_1" };
        },
      });

      expect(await world.startNext()).toEqual({ idle: "held" });
    });

    test("keeps the mark of the repository when the hold begins during the GitHub check of a revision", async () => {
      const hold = { active: false };
      const world = setUp({
        ...WITH_REQUEST,
        hold,
        checkRepository: async (_productId, fullName) => {
          hold.active = true;
          return { kind: "allowed", fullName, githubId: "R_1" };
        },
      });
      world.blocks.set("item-r", {
        reason: "archived",
        repository: "acme/web",
      });

      await world.startNext();

      expect(world.blocks.get("item-r")).toEqual({
        reason: "archived",
        repository: "acme/web",
      });
    });

    test("starts the request once the hold is over", async () => {
      const hold = { active: true };
      const world = setUp({ ...WITH_REQUEST, hold });
      await world.startNext();
      hold.active = false;

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });
  });

  test("starts the revision run although the stops fill the backlog", async () => {
    const world = setUp({ ...WITH_REQUEST, unanswered: 3 });

    expect(await world.startNext()).toEqual({ started: "item-r" });
  });

  test("copies the extension repository and its commit from the run that created the pull request", async () => {
    const world = setUp({
      ...WITH_REQUEST,
      origins: [
        {
          ...ORIGIN,
          extensionRepository: "acme/kit",
          extensionSha: "e".repeat(40),
        },
      ],
    });

    await world.startNext();

    expect(world.revisions[0]?.run).toMatchObject({
      extensionRepository: "acme/kit",
      extensionSha: "e".repeat(40),
    });
  });

  test("copies the run that owns the worktree when the pull request was made by a continuation run", async () => {
    const world = setUp({
      ...WITH_REQUEST,
      origins: [{ ...ORIGIN, continuesRunId: "run-root" }],
    });

    await world.startNext();

    expect(world.revisions[0]?.run.continuesRunId).toBe("run-root");
  });

  test("copies the extension of the origin even when the product has another one now", async () => {
    const world = setUp({
      ...WITH_REQUEST,
      origins: [{ ...ORIGIN, extensionRepository: "acme/kit" }],
      extensions: { web: "acme/other-kit" },
    });

    await world.startNext();

    expect(world.revisions[0]?.run.extensionRepository).toBe("acme/kit");
  });

  test("starts a queued request before the todo items", async () => {
    const world = setUp(WITH_REQUEST);

    expect(await world.startNext()).toEqual({ started: "item-r" });
  });

  test("starts the revision run in one write of the item, the request and the run", async () => {
    const world = setUp({ ...WITH_REQUEST, runCount: 2 });

    await world.startNext();

    expect(world.revisions).toEqual([
      {
        requestId: "request-1",
        run: {
          extensionRepository: null,
          extensionSha: null,
          id: "run-1",
          workItemId: "item-r",
          attempt: 3,
          repository: "acme/web",
          repositoryId: null,
          branch: "feature/afk-9",
          startedAt: NOW,
          originRunId: "run-o",
          continuesRunId: null,
          startSha: SHA,
          prNumber: 7,
          prUrl: "https://github.com/acme/web/pull/7",
          defaultBranch: "main",
          pattern: null,
          commitSignature: DEFAULT_FACTORY_SETTINGS.commitSignature,
          recording: false,
        },
        change: {
          at: NOW,
          actor: "human",
          reason: "change_requested",
          runId: "run-1",
        },
      },
    ]);
  });

  test("copies the pattern of the run that made the pull request to the revision run", async () => {
    const world = setUp({
      ...WITH_REQUEST,
      origins: [{ ...ORIGIN, pattern: "design_first" }],
    });

    await world.startNext();

    expect(world.revisions.map((started) => started.run.pattern)).toEqual([
      "design_first",
    ]);
  });

  test("copies the choice to keep a recording from the run that made the pull request to the revision run", async () => {
    const world = setUp({
      ...WITH_REQUEST,
      origins: [{ ...ORIGIN, recording: true }],
    });

    await world.startNext();

    expect(world.revisions.map((started) => started.run.recording)).toEqual([
      true,
    ]);
  });

  test("records the signature of the settings, not of the run that made the pull request, in the revision run", async () => {
    const world = setUp({
      ...WITH_REQUEST,
      origins: [{ ...ORIGIN, commitSignature: "By: the earlier setting" }],
      settings: { commitSignature: "By: the setting" },
    });

    await world.startNext();

    expect(
      world.revisions.map((started) => started.run.commitSignature),
    ).toEqual(["By: the setting"]);
  });

  test("adds no todo run and moves no other item", async () => {
    const world = setUp(WITH_REQUEST);

    await world.startNext();

    expect([world.added, world.statuses]).toEqual([[], []]);
  });

  test("starts the revision run", async () => {
    const world = setUp(WITH_REQUEST);

    await world.startNext();

    expect(world.started).toEqual(["run-1"]);
  });

  test("starts while auto run is off", async () => {
    const world = setUp({ ...WITH_REQUEST, settings: { autoRun: false } });

    expect(await world.startNext()).toEqual({ started: "item-r" });
  });

  test("starts a request that asks to resolve the conflict while auto run is off", async () => {
    const world = setUp({
      ...WITH_REQUEST,
      requests: [
        {
          ...REQUEST,
          entries: [
            {
              id: "entry-c",
              kind: "conflict",
              github: null,
              body: CONFLICT_ENTRY_BODY,
              reply: null,
            },
          ],
        },
      ],
      settings: { autoRun: false },
    });

    expect(await world.startNext()).toEqual({ started: "item-r" });
  });

  // GitHub のコメントだけの依頼。画面と CLI で打った中身を持たない。
  const GITHUB_ONLY: ChangeRequest = {
    ...REQUEST,
    entries: [
      {
        id: "entry-g",
        kind: "issue_comment",
        github: {
          nodeId: "IC_1",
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
        body: "Rename the helper.",
        reply: null,
      },
    ],
  };
  const WITH_GITHUB_ONLY: Options = {
    ...WITH_REQUEST,
    requests: [GITHUB_ONLY],
  };

  describe("a request that holds only GitHub comments", () => {
    test("starts while auto run is on", async () => {
      const world = setUp(WITH_GITHUB_ONLY);

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });

    test("does not start while auto run is off", async () => {
      const world = setUp({
        ...WITH_GITHUB_ONLY,
        settings: { autoRun: false },
      });

      expect(await world.startNext()).toEqual({ idle: "auto_run_off" });
    });

    test("starts no revision run while auto run is off", async () => {
      const world = setUp({
        ...WITH_GITHUB_ONLY,
        settings: { autoRun: false },
      });

      await world.startNext();

      expect(world.revisions).toEqual([]);
    });

    test("does not start above the usage threshold", async () => {
      const world = setUp({ ...WITH_GITHUB_ONLY, rateLimit: HIGH_USAGE });

      expect(await world.startNext()).toEqual({ idle: "usage_threshold" });
    });

    test.each<[string, RateLimitInfo]>([
      ["a weekly window at its threshold", HIGH_WEEKLY_USAGE],
      [
        "a window of an unknown name at the weekly threshold",
        {
          ...HIGH_WEEKLY_USAGE,
          windows: [
            { key: "seven_day_opus", utilization: 0.9, resetsAt: LATER },
          ],
        },
      ],
      [
        "a weekly window over its threshold next to a five hour window under it",
        {
          ...HIGH_WEEKLY_USAGE,
          windows: [
            { key: "five_hour", utilization: 0.1, resetsAt: LATER },
            { key: "seven_day", utilization: 0.95, resetsAt: LATER },
          ],
        },
      ],
    ])("does not start with %s", async (_case, rateLimit) => {
      const world = setUp({ ...WITH_GITHUB_ONLY, rateLimit });

      expect(await world.startNext()).toEqual({ idle: "usage_threshold" });
    });

    test("starts a weekly window under its own threshold but over the five hour one", async () => {
      const world = setUp({
        ...WITH_GITHUB_ONLY,
        rateLimit: {
          ...HIGH_WEEKLY_USAGE,
          windows: [{ key: "seven_day", utilization: 0.85, resetsAt: LATER }],
        },
      });

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });

    test("starts despite the review backlog", async () => {
      const world = setUp({ ...WITH_GITHUB_ONLY, inReview: 3 });

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });

    test("waits while the usage limit holds", async () => {
      const world = setUp({ ...WITH_GITHUB_ONLY, rateLimit: REJECTED });

      expect(await world.startNext()).toEqual({ idle: "usage_limited" });
    });

    test("waits while another run is running", async () => {
      const world = setUp({ ...WITH_GITHUB_ONLY, running: RUNNING });

      expect(await world.startNext()).toEqual({ idle: "busy" });
    });

    test("starts the request before the todo items while auto run is on", async () => {
      const world = setUp({ ...WITH_GITHUB_ONLY, candidates: [ITEM_B] });

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });

    test("resumes a requested run while auto run is off", async () => {
      const world = setUp({
        ...WITH_GITHUB_ONLY,
        ...WITH_PAUSED,
        items: { "item-r": { status: "in_review" } },
        settings: { autoRun: false },
      });

      expect(await world.startNext()).toEqual({ started: "item-p" });
    });

    test("leaves it queued after the resume when auto run is off", async () => {
      const world = setUp({
        ...WITH_GITHUB_ONLY,
        ...WITH_PAUSED,
        items: { "item-r": { status: "in_review" } },
        settings: { autoRun: false },
        pausedAfterCheck: [],
      });

      expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
    });
  });

  // ファクトリーが並べた衝突の解消の依頼だけの依頼。人が今頼んだ中身も、GitHub のコメントも持たない。
  const AUTO_ONLY: ChangeRequest = {
    ...REQUEST,
    entries: [
      {
        id: "entry-a",
        kind: "auto_conflict",
        github: null,
        body: AUTO_CONFLICT_ENTRY_BODY,
        reply: null,
      },
    ],
  };
  const WITH_AUTO_ONLY: Options = { ...WITH_REQUEST, requests: [AUTO_ONLY] };

  describe("a request that holds only an entry that the factory queued", () => {
    test("starts while auto run is on", async () => {
      const world = setUp(WITH_AUTO_ONLY);

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });

    test("does not start while auto run is off", async () => {
      const world = setUp({
        ...WITH_AUTO_ONLY,
        settings: { autoRun: false },
      });

      expect(await world.startNext()).toEqual({ idle: "auto_run_off" });
    });

    test("does not start above the usage threshold", async () => {
      const world = setUp({ ...WITH_AUTO_ONLY, rateLimit: HIGH_USAGE });

      expect(await world.startNext()).toEqual({ idle: "usage_threshold" });
    });

    test("does not start above the weekly usage threshold", async () => {
      const world = setUp({ ...WITH_AUTO_ONLY, rateLimit: HIGH_WEEKLY_USAGE });

      expect(await world.startNext()).toEqual({ idle: "usage_threshold" });
    });

    test("starts despite the review backlog", async () => {
      const world = setUp({ ...WITH_AUTO_ONLY, inReview: 3 });

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });

    test("does not start while the findings of the review are undecided", async () => {
      const world = setUp({
        ...WITH_AUTO_ONLY,
        candidates: [],
        reviewHeld: ["item-r"],
      });

      expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
    });

    test("lets a todo item start while it waits for the review", async () => {
      const world = setUp({
        ...WITH_AUTO_ONLY,
        candidates: [ITEM_B],
        reviewHeld: ["item-r"],
      });

      expect(await world.startNext()).toEqual({ started: "item-b" });
    });

    test.each(["conflict", "issue_comment"] as const)(
      "does not wait for the review once an entry of the kind %s is queued with it",
      async (kind) => {
        const [comment] = GITHUB_ONLY.entries;
        const added =
          kind === "conflict"
            ? {
                id: "entry-c",
                kind,
                github: null,
                body: CONFLICT_ENTRY_BODY,
                reply: null,
              }
            : comment;
        const world = setUp({
          ...WITH_REQUEST,
          requests: [
            {
              ...AUTO_ONLY,
              entries: [
                ...AUTO_ONLY.entries,
                ...(added === undefined ? [] : [added]),
              ],
            },
          ],
          reviewHeld: ["item-r"],
        });

        expect(await world.startNext()).toEqual({ started: "item-r" });
      },
    );

    test("records the start as a move of the factory, not of a human", async () => {
      const world = setUp(WITH_AUTO_ONLY);

      await world.startNext();

      expect(world.revisions[0]?.change.actor).toBe("factory");
    });

    test("records the start as a move of a human once a human entry is queued with it", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        requests: [
          {
            ...AUTO_ONLY,
            entries: [
              ...AUTO_ONLY.entries,
              {
                id: "entry-c",
                kind: "conflict",
                github: null,
                body: CONFLICT_ENTRY_BODY,
                reply: null,
              },
            ],
          },
        ],
        settings: { autoRun: false },
      });

      await world.startNext();

      expect(world.revisions[0]?.change.actor).toBe("human");
    });

    test("records the start of a request of GitHub comments as a move of a human, as before", async () => {
      const world = setUp(WITH_GITHUB_ONLY);

      await world.startNext();

      expect(world.revisions[0]?.change.actor).toBe("human");
    });

    test("starts once a human entry is queued with it, while auto run is off", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        requests: [
          {
            ...AUTO_ONLY,
            entries: [
              ...AUTO_ONLY.entries,
              {
                id: "entry-c",
                kind: "conflict",
                github: null,
                body: CONFLICT_ENTRY_BODY,
                reply: null,
              },
            ],
          },
        ],
        settings: { autoRun: false },
      });

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });
  });

  // レビューの指摘だけの依頼。人が今頼んだ中身も、GitHub のコメントも持たない。
  const FINDINGS_ONLY: ChangeRequest = {
    ...REQUEST,
    entries: [
      {
        id: "entry-f",
        kind: "review_finding",
        github: null,
        finding: {
          reviewRunId: "run-review",
          index: 0,
          reviewedHeadSha: SHA,
          label: "imo",
          depth: null,
          path: "src/a.ts",
          line: 3,
          title: "Reads twice",
        },
        body: "The second read can be stale.",
        reply: null,
      },
    ],
  };
  const WITH_FINDINGS_ONLY: Options = {
    ...WITH_REQUEST,
    requests: [FINDINGS_ONLY],
  };

  describe("a request that holds only review findings", () => {
    test("starts while auto run is on", async () => {
      const world = setUp(WITH_FINDINGS_ONLY);

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });

    test("does not start while auto run is off", async () => {
      const world = setUp({
        ...WITH_FINDINGS_ONLY,
        settings: { autoRun: false },
      });

      expect(await world.startNext()).toEqual({ idle: "auto_run_off" });
    });

    test("does not start above the usage threshold", async () => {
      const world = setUp({ ...WITH_FINDINGS_ONLY, rateLimit: HIGH_USAGE });

      expect(await world.startNext()).toEqual({ idle: "usage_threshold" });
    });

    test("does not start above the weekly usage threshold", async () => {
      const world = setUp({
        ...WITH_FINDINGS_ONLY,
        rateLimit: HIGH_WEEKLY_USAGE,
      });

      expect(await world.startNext()).toEqual({ idle: "usage_threshold" });
    });

    test("does not start while the switch of fixing findings is off", async () => {
      const world = setUp({
        ...WITH_FINDINGS_ONLY,
        settings: { reviewFindingFix: false },
      });

      await world.startNext();

      expect(world.revisions).toEqual([]);
    });

    test("does not start while the review of pull requests is off", async () => {
      const world = setUp({
        ...WITH_FINDINGS_ONLY,
        settings: { pullRequestReview: false },
      });

      await world.startNext();

      expect(world.revisions).toEqual([]);
    });

    test("starts a request with a typed entry, though the review of pull requests is off", async () => {
      const world = setUp({
        ...WITH_FINDINGS_ONLY,
        requests: [
          {
            ...FINDINGS_ONLY,
            entries: [...FINDINGS_ONLY.entries, ...REQUEST.entries],
          },
        ],
        settings: { pullRequestReview: false },
      });

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });

    test.each(["gone", "unchecked"] as const)(
      "does not start while the label is %s",
      async (findingLabel) => {
        const world = setUp({ ...WITH_FINDINGS_ONLY, findingLabel });

        await world.startNext();

        expect(world.revisions).toEqual([]);
      },
    );

    test("records the start as a move of the factory, not of a human", async () => {
      const world = setUp(WITH_FINDINGS_ONLY);

      await world.startNext();

      expect(world.revisions[0]?.change.actor).toBe("factory");
    });

    test("records the start as a move of a human once a typed entry is queued with it", async () => {
      const world = setUp({
        ...WITH_FINDINGS_ONLY,
        requests: [
          {
            ...FINDINGS_ONLY,
            entries: [...FINDINGS_ONLY.entries, ...REQUEST.entries],
          },
        ],
      });

      await world.startNext();

      expect(world.revisions[0]?.change.actor).toBe("human");
    });

    test("starts a request with a typed entry, though the switch is off and the label is gone", async () => {
      const world = setUp({
        ...WITH_FINDINGS_ONLY,
        requests: [
          {
            ...FINDINGS_ONLY,
            entries: [...FINDINGS_ONLY.entries, ...REQUEST.entries],
          },
        ],
        settings: { reviewFindingFix: false },
        findingLabel: "gone",
      });

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });

    test("starts once a typed entry is queued with it, while auto run is off", async () => {
      const world = setUp({
        ...WITH_FINDINGS_ONLY,
        requests: [
          {
            ...FINDINGS_ONLY,
            entries: [...FINDINGS_ONLY.entries, ...REQUEST.entries],
          },
        ],
        settings: { autoRun: false },
      });

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });
  });

  describe("a request that holds a typed entry", () => {
    const MIXED: ChangeRequest = {
      ...REQUEST,
      entries: [...GITHUB_ONLY.entries, ...REQUEST.entries],
    };

    test("starts while auto run is off", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        requests: [MIXED],
        settings: { autoRun: false },
      });

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });

    test("starts above the usage threshold", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        requests: [MIXED],
        rateLimit: HIGH_USAGE,
      });

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });

    test("starts above the weekly usage threshold", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        requests: [MIXED],
        rateLimit: HIGH_WEEKLY_USAGE,
      });

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });

    test("starts before an older request of GitHub comments while auto run is off", async () => {
      const world = setUp({
        requests: [
          {
            ...GITHUB_ONLY,
            id: "request-g",
            workItemId: "item-g",
            originRunId: "run-g",
          },
          {
            ...REQUEST,
            id: "request-t",
            requestedAt: new Date(NOW.getTime() + 1),
          },
        ],
        origins: [ORIGIN, { ...ORIGIN, id: "run-g", workItemId: "item-g" }],
        items: {
          "item-r": { status: "in_review" },
          "item-g": { status: "in_review" },
        },
        settings: { autoRun: false },
      });
      await world.startNext();

      expect(world.revisions.map((revision) => revision.requestId)).toEqual([
        "request-t",
      ]);
    });
  });

  test.each<[string, Options]>([
    ["the review backlog", { inReview: 3 }],
    ["the usage threshold", { rateLimit: HIGH_USAGE }],
    ["the weekly usage threshold", { rateLimit: HIGH_WEEKLY_USAGE }],
  ])("starts despite %s", async (_case, options) => {
    const world = setUp({ ...WITH_REQUEST, ...options });

    expect(await world.startNext()).toEqual({ started: "item-r" });
  });

  test.each<[string, Options, IdleReason]>([
    ["another run is running", { running: RUNNING }, "busy"],
    ["a stopped flow has not ended", { active: true }, "busy"],
    [
      "claude is logged out",
      { login: { loggedIn: false, expiresAt: null } },
      "not_logged_in",
    ],
    ["gh is logged out", { ghLoggedIn: false }, "gh_not_logged_in"],
    [
      "betterleaks cannot be started",
      { leakScannerAvailable: false },
      "leak_scanner_missing",
    ],
    ["the usage limit holds", { rateLimit: REJECTED }, "usage_limited"],
  ])("waits while %s", async (_case, options, idle) => {
    const world = setUp({ ...WITH_REQUEST, ...options });

    expect(await world.startNext()).toEqual({ idle });
  });

  test("resumes a requested run before a queued request", async () => {
    const world = setUp({
      ...WITH_REQUEST,
      ...WITH_PAUSED,
      items: { "item-r": { status: "in_review" } },
    });

    expect(await world.startNext()).toEqual({ started: "item-p" });
  });

  test("does not start the request in the round that resumed a run", async () => {
    const world = setUp({
      ...WITH_REQUEST,
      ...WITH_PAUSED,
      items: { "item-r": { status: "in_review" } },
    });

    await world.startNext();

    expect(world.revisions).toEqual([]);
  });

  test("starts the request when the run to resume cannot be resumed", async () => {
    const world = setUp({
      ...WITH_REQUEST,
      ...WITH_PAUSED,
      items: { "item-r": { status: "in_review" } },
      pausedAfterCheck: [],
    });

    expect(await world.startNext()).toEqual({ started: "item-r" });
  });

  test("starts the oldest request of two", async () => {
    const world = setUp({
      ...WITH_REQUEST,
      requests: [
        REQUEST,
        {
          ...REQUEST,
          id: "request-2",
          workItemId: "item-s",
          originRunId: "run-s",
        },
      ],
      origins: [ORIGIN, { ...ORIGIN, id: "run-s", workItemId: "item-s" }],
      items: {
        "item-r": { status: "in_review" },
        "item-s": { status: "in_review" },
      },
    });

    await world.startNext();

    expect(world.revisions.map((revision) => revision.requestId)).toEqual([
      "request-1",
    ]);
  });

  test.each<[string, Options]>([
    [
      "the item is no longer in review",
      { items: { "item-r": { status: "done" } } },
    ],
    ["the item is gone", { deleted: ["item-r"] }],
    [
      "the item is a setup item",
      { items: { "item-r": { status: "in_review", kind: "setup" } } },
    ],
    [
      "the pull request was replaced",
      { origins: [{ ...ORIGIN, id: "run-new" }] },
    ],
    ["the item has no pull request", { origins: [] }],
  ])("starts the next todo item when %s", async (_case, options) => {
    const world = setUp({ ...WITH_REQUEST, ...options });

    expect(await world.startNext()).toEqual({ started: "item-a" });
  });

  test("stays idle with auto run off when the request cannot start", async () => {
    const world = setUp({
      ...WITH_REQUEST,
      origins: [],
      settings: { autoRun: false },
    });

    expect(await world.startNext()).toEqual({ idle: "auto_run_off" });
  });

  test("checks the repository of the item before it starts", async () => {
    const world = setUp(WITH_REQUEST);

    await world.startNext();

    expect(world.checked).toEqual([["web", "acme/web"]]);
  });

  test("asks GitHub again instead of using an earlier answer", async () => {
    const world = setUp(WITH_REQUEST);

    await world.startNext();

    expect(world.checkOptions).toEqual([{ reuse: false }]);
  });

  test("starts nothing and marks the item when its repository may not be used", async () => {
    const world = setUp({ ...WITH_REQUEST, access: { "acme/web": DENIED } });

    expect([await world.startNext(), world.blocks.get("item-r")]).toEqual([
      { idle: "nothing_to_start" },
      { reason: "no_push", repository: "acme/web" },
    ]);
  });

  test("starts the todo item of another repository after the request was denied", async () => {
    const world = setUp({
      ...WITH_REQUEST,
      access: { "acme/web": DENIED },
      candidates: [ITEM_B],
    });
    await world.startNext();
    world.clock.now = new Date(NOW.getTime() + TICK_MS);

    expect(await world.startNext()).toEqual({ started: "item-b" });
  });

  test("starts the request again once the repository may be used again", async () => {
    const world = setUp({ ...WITH_REQUEST, access: { "acme/web": DENIED } });
    await world.startNext();
    delete world.accessAnswers["acme/web"];
    world.clock.now = new Date(NOW.getTime() + RECHECK_WAIT_MS);

    expect(await world.startNext()).toEqual({ started: "item-r" });
  });

  test("stays idle when gh fails before the request", async () => {
    const world = setUp({
      ...WITH_REQUEST,
      access: { "acme/web": { kind: "failed", failure: "gh_rate_limited" } },
    });

    expect(await world.startNext()).toEqual({ idle: "gh_rate_limited" });
  });

  test("clears the mark of the item once its repository may be used", async () => {
    const world = setUp(WITH_REQUEST);
    world.blocks.set("item-r", { reason: "no_push", repository: "acme/web" });

    await world.startNext();

    expect(world.blocks.get("item-r")).toBeUndefined();
  });

  test("looks up the name of the run after the repository was renamed", async () => {
    const world = setUp({
      ...WITH_REQUEST,
      renamedTo: { "acme/web": "acme/site" },
    });

    await world.startNext();

    expect(world.lookedUp).toEqual(["acme/web"]);
  });

  test("starts nothing when the name of the run points at another repository", async () => {
    const world = setUp({
      ...WITH_REQUEST,
      renamedTo: { "acme/web": "acme/site" },
      runNameAnswer: foundByName("acme/web", "R_2"),
    });

    expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
  });

  test("stays idle when gh cannot look up the name of the run", async () => {
    const world = setUp({
      ...WITH_REQUEST,
      renamedTo: { "acme/web": "acme/site" },
      runNameAnswer: { ok: false, failure: "gh_rate_limited" },
    });

    expect(await world.startNext()).toEqual({ idle: "gh_rate_limited" });
  });

  test("starts nothing when the request was withdrawn before the write", async () => {
    const world = setUp({ ...WITH_REQUEST, revisionUnstartable: true });

    expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
  });

  test("launches no run when the request was withdrawn before the write", async () => {
    const world = setUp({ ...WITH_REQUEST, revisionUnstartable: true });

    await world.startNext();

    expect(world.started).toEqual([]);
  });

  test("starts nothing when the run that created the pull request has no start commit", async () => {
    const world = setUp({
      ...WITH_REQUEST,
      origins: [{ ...ORIGIN, startSha: null }],
    });

    expect([await world.startNext(), world.revisions]).toEqual([
      { idle: "nothing_to_start" },
      [],
    ]);
  });

  test.each<[string, Partial<InReviewRun>]>([
    ["number", { prNumber: null }],
    ["address", { prUrl: null }],
  ])(
    "starts nothing when the pull request has no %s",
    async (_case, overrides) => {
      const world = setUp({
        ...WITH_REQUEST,
        origins: [{ ...ORIGIN, ...overrides }],
      });

      expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
    },
  );

  test("starts the request filed during the check, not a todo item", async () => {
    const world = setUp({
      ...WITH_REQUEST,
      requests: [],
      requestsAfterBranchCheck: [REQUEST],
    });

    expect(await world.startNext()).toEqual({ started: "item-r" });
  });

  test("adds no todo run when a request is filed during the check", async () => {
    const world = setUp({
      ...WITH_REQUEST,
      requests: [],
      requestsAfterBranchCheck: [REQUEST],
    });

    await world.startNext();

    expect(world.added).toEqual([]);
  });
});

describe("investigation items", () => {
  const INVESTIGATION_A = candidate("item-a", 0, { kind: "investigation" });
  const LIMIT = 5;
  // 設定のファイルが、どのリポジトリにもない。
  const NO_CONFIGS = { configs: {} } as const;
  const FULL_BACKLOG = DEFAULT_FACTORY_SETTINGS.reviewBacklogLimit;

  test("starts an investigation when the config file is missing", async () => {
    const world = setUp({ candidates: [INVESTIGATION_A], ...NO_CONFIGS });

    expect(await world.startNext()).toEqual({ started: "item-a" });
  });

  test("starts an investigation when the config file is malformed", async () => {
    const world = setUp({
      candidates: [INVESTIGATION_A],
      configs: { "acme/web": "{" },
    });

    expect(await world.startNext()).toEqual({ started: "item-a" });
  });

  test("starts an investigation when the config file is there", async () => {
    const world = setUp({ candidates: [INVESTIGATION_A] });

    expect(await world.startNext()).toEqual({ started: "item-a" });
  });

  test("leaves no mark on an investigation that starts", async () => {
    const world = setUp({ candidates: [INVESTIGATION_A], ...NO_CONFIGS });

    await world.startNext();

    expect(world.blocks.get("item-a")).toBeUndefined();
  });

  test("clears a mark that an earlier check left on an investigation", async () => {
    const world = setUp({ candidates: [INVESTIGATION_A], ...NO_CONFIGS });
    world.blocks.set("item-a", {
      reason: "missing_config",
      repository: "acme/web",
    });

    await world.startNext();

    expect(world.blocks.get("item-a")).toBeUndefined();
  });

  test("starts the run of an investigation with the branch of the chore kind", async () => {
    const world = setUp({ candidates: [INVESTIGATION_A], ...NO_CONFIGS });

    await world.startNext();

    expect(world.added[0]?.branch).toBe("chore/afk-12");
  });

  describe("the extension repository", () => {
    const LINKED = {
      candidates: [INVESTIGATION_A],
      extensions: { web: "acme/kit" },
    } as const;
    const BROKEN: ProductStageRead = {
      ok: false,
      issues: [{ file: "mcp.json", problem: "not_json" }],
    };

    test("starts an investigation whose extension repository is valid, with no config file", async () => {
      const world = setUp({ ...LINKED, ...NO_CONFIGS });

      expect(await world.startNext()).toEqual({ started: "item-a" });
    });

    test("records the extension repository on the run of an investigation", async () => {
      const world = setUp({ ...LINKED, ...NO_CONFIGS });

      await world.startNext();

      expect(world.added[0]?.extensionRepository).toBe("acme/kit");
    });

    test("records the commit the check judged on the run of an investigation", async () => {
      const world = setUp({ ...LINKED, ...NO_CONFIGS });

      await world.startNext();

      expect(world.added[0]?.extensionSha).toBe(EXTENSION_SHA);
    });

    test("records no extension on the run of an investigation of a product that has none", async () => {
      const world = setUp({ candidates: [INVESTIGATION_A], ...NO_CONFIGS });

      await world.startNext();

      expect([
        world.added[0]?.extensionRepository,
        world.added[0]?.extensionSha,
      ]).toEqual([null, null]);
    });

    test("starts nothing when the extension repository is invalid, although no config file is needed", async () => {
      const world = setUp({
        ...LINKED,
        ...NO_CONFIGS,
        extensionStages: { "acme/kit": BROKEN },
      });

      expect([await world.startNext(), world.added]).toEqual([
        { idle: "nothing_to_start" },
        [],
      ]);
    });

    test("marks the investigation as extension_invalid when the extension repository is invalid", async () => {
      const world = setUp({
        ...LINKED,
        ...NO_CONFIGS,
        extensionStages: { "acme/kit": BROKEN },
      });

      await world.startNext();

      expect(world.blocks.get("item-a")).toEqual({
        reason: "extension_invalid",
        githubId: "X_acme/kit",
        issues: {
          items: [{ file: "mcp.json", problem: "not_json" }],
          omitted: 0,
        },
      });
    });

    test("marks the investigation as extension_unavailable when the extension repository cannot be synced", async () => {
      const world = setUp({
        ...LINKED,
        ...NO_CONFIGS,
        syncs: { "acme/kit": { ok: false, detail: "not found" } },
      });

      await world.startNext();

      expect(world.blocks.get("item-a")).toEqual({
        reason: "extension_unavailable",
        githubId: "X_acme/kit",
      });
    });

    test("keeps the extension mark through the config step of an investigation", async () => {
      const world = setUp({
        ...LINKED,
        ...NO_CONFIGS,
        extensionStages: { "acme/kit": BROKEN },
      });
      world.blocks.set("item-a", {
        reason: "extension_invalid",
        githubId: "X_acme/kit",
        issues: {
          items: [{ file: "mcp.json", problem: "not_json" }],
          omitted: 0,
        },
      });

      await world.startNext();

      expect(world.blocks.get("item-a")?.reason).toBe("extension_invalid");
    });

    test("does not sync a broken extension repository again when the limit of reported investigations came and went within the wait", async () => {
      const statusCounts: Partial<Record<WorkItemStatus, number>> = {};
      const { startNext, synced, clock } = setUp({
        ...LINKED,
        ...NO_CONFIGS,
        statusCounts,
        extensionStages: { "acme/kit": BROKEN },
      });
      await startNext();
      statusCounts.reported = LIMIT;
      clock.now = new Date(clock.now.getTime() + TICK_MS);
      await startNext();
      statusCounts.reported = 0;
      clock.now = new Date(clock.now.getTime() + TICK_MS);

      await startNext();

      expect(synced.filter((name) => name === "acme/kit")).toEqual([
        "acme/kit",
      ]);
    });

    test("keeps the extension mark while the limit of reported investigations holds the item back", async () => {
      const statusCounts: Partial<Record<WorkItemStatus, number>> = {};
      const world = setUp({
        ...LINKED,
        ...NO_CONFIGS,
        statusCounts,
        extensionStages: { "acme/kit": BROKEN },
      });
      await world.startNext();
      statusCounts.reported = LIMIT;

      await world.startNext();

      expect(world.blocks.get("item-a")?.reason).toBe("extension_invalid");
    });

    test("does not sync a broken extension repository again within the wait when the investigation is marked", async () => {
      const { startNext, synced, clock } = setUp({
        ...LINKED,
        ...NO_CONFIGS,
        extensionStages: { "acme/kit": BROKEN },
      });
      await startNext();
      clock.now = new Date(clock.now.getTime() + TICK_MS);

      await startNext();

      expect(synced.filter((name) => name === "acme/kit")).toEqual([
        "acme/kit",
      ]);
    });
  });

  test("still checks whether the repository may be used", async () => {
    const world = setUp({
      candidates: [INVESTIGATION_A],
      access: { "acme/web": { kind: "denied", reason: "no_push" } },
    });

    expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
  });

  test("still waits for the gh login like any other item", async () => {
    const world = setUp({ candidates: [INVESTIGATION_A], ghLoggedIn: false });

    expect(await world.startNext()).toEqual({ idle: "gh_not_logged_in" });
  });

  describe("the review backlog", () => {
    test("starts an investigation when the review backlog is full", async () => {
      const world = setUp({
        candidates: [INVESTIGATION_A],
        inReview: FULL_BACKLOG,
      });

      expect(await world.startNext()).toEqual({ started: "item-a" });
    });

    test("does not start an ordinary item when the review backlog is full", async () => {
      const world = setUp({ candidates: [ITEM_A], inReview: FULL_BACKLOG });

      expect(await world.startNext()).toEqual({ idle: "review_backlog" });
    });

    test("skips the ordinary item above an investigation when the review backlog is full", async () => {
      const world = setUp({
        candidates: [ITEM_A, candidate("item-c", 1, { kind: "investigation" })],
        inReview: FULL_BACKLOG,
      });

      expect(await world.startNext()).toEqual({ started: "item-c" });
    });

    test("keeps the review backlog as the reason when the investigation cannot start either", async () => {
      const world = setUp({
        candidates: [INVESTIGATION_A],
        inReview: FULL_BACKLOG,
        statusCounts: { reported: LIMIT },
      });

      expect(await world.startNext()).toEqual({ idle: "review_backlog" });
    });

    test("keeps the review backlog as the reason when the only investigation is not waiting", async () => {
      const world = setUp({
        candidates: [
          candidate("item-a", 0, { kind: "investigation", status: "running" }),
        ],
        inReview: FULL_BACKLOG,
      });

      expect(await world.startNext()).toEqual({ idle: "review_backlog" });
    });

    test("counts the stops that wait for an answer with the open pull requests", async () => {
      const world = setUp({
        candidates: [ITEM_A],
        inReview: FULL_BACKLOG - 1,
        unanswered: 1,
      });

      expect(await world.startNext()).toEqual({ idle: "review_backlog" });
    });

    test("holds back the start when the stops alone reach the limit", async () => {
      const world = setUp({
        candidates: [ITEM_A],
        unanswered: FULL_BACKLOG,
      });

      expect(await world.startNext()).toEqual({ idle: "review_backlog" });
    });

    test("starts the item when the pull requests and the stops are below the limit", async () => {
      const world = setUp({
        candidates: [ITEM_A],
        inReview: FULL_BACKLOG - 2,
        unanswered: 1,
      });

      expect(await world.startNext()).toEqual({ started: "item-a" });
    });

    test("starts an investigation when the stops fill the review backlog", async () => {
      const world = setUp({
        candidates: [INVESTIGATION_A],
        unanswered: FULL_BACKLOG,
      });

      expect(await world.startNext()).toEqual({ started: "item-a" });
    });

    test("starts the item when the limit is raised above the stops", async () => {
      const world = setUp({
        candidates: [ITEM_A],
        unanswered: FULL_BACKLOG,
        settings: { reviewBacklogLimit: FULL_BACKLOG + 1 },
      });

      expect(await world.startNext()).toEqual({ started: "item-a" });
    });

    test("does not count the reported investigations in the review backlog", async () => {
      const world = setUp({
        candidates: [ITEM_A],
        statusCounts: { reported: LIMIT },
      });

      expect(await world.startNext()).toEqual({ started: "item-a" });
    });
  });

  describe("a child that relies on an earlier child", () => {
    const children = [
      {
        childId: "item-0",
        parentId: "parent",
        order: 1,
        dependsOn: [],
        criteria: [1],
      },
      {
        childId: "item-a",
        parentId: "parent",
        order: 2,
        dependsOn: [1],
        criteria: [2],
      },
    ];

    test("waits until the pull request of the earlier child is merged", async () => {
      const world = setUp({
        candidates: [ITEM_A],
        splitChildren: children,
        items: { "item-0": { status: "in_review" } },
      });

      expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
      expect(world.blocks.reasonOf("item-a")).toBe("predecessor_unmerged");
    });

    test("waits while the earlier child is gone", async () => {
      const world = setUp({
        candidates: [ITEM_A],
        splitChildren: children,
        deleted: ["item-0"],
      });

      expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
    });

    test("waits while the earlier child is done but in the trash", async () => {
      const world = setUp({
        candidates: [ITEM_A],
        splitChildren: children,
        items: { "item-0": { status: "done" } },
        deleted: ["item-0"],
      });

      expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
      expect(world.blocks.reasonOf("item-a")).toBe("predecessor_unmerged");
    });

    test("starts the item once the earlier child is purged", async () => {
      // 完全に消したサブタスクは、分割のサブタスクの行も消えるので、兄弟に出てこない。
      const world = setUp({
        candidates: [ITEM_A],
        splitChildren: children.filter((child) => child.childId === "item-a"),
      });

      expect(await world.startNext()).toEqual({ started: "item-a" });
    });

    test("waits for another earlier child while one is purged", async () => {
      const world = setUp({
        candidates: [ITEM_A],
        splitChildren: [
          {
            childId: "item-b",
            parentId: "parent",
            order: 2,
            dependsOn: [],
            criteria: [2],
          },
          {
            childId: "item-a",
            parentId: "parent",
            order: 3,
            dependsOn: [1, 2],
            criteria: [3],
          },
        ],
        items: { "item-b": { status: "in_review" } },
      });

      expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
      expect(world.blocks.reasonOf("item-a")).toBe("predecessor_unmerged");
    });

    test("starts the item when its row is not among the children of its parent", async () => {
      const world = setUp({
        candidates: [ITEM_A],
        orphanedChildren: { "item-a": "parent" },
      });

      expect(await world.startNext()).toEqual({ started: "item-a" });
    });

    test.each(["merge_checking", "done"] as const)(
      "starts once the earlier child is %s",
      async (status) => {
        const world = setUp({
          candidates: [ITEM_A],
          splitChildren: children,
          items: { "item-0": { status } },
        });

        expect(await world.startNext()).toEqual({ started: "item-a" });
      },
    );
  });

  describe("the limit of reported investigations", () => {
    test("does not start an investigation when the limit is reached", async () => {
      const world = setUp({
        candidates: [INVESTIGATION_A],
        statusCounts: { reported: LIMIT },
      });

      expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
    });

    test("marks the investigation with its own reason", async () => {
      const world = setUp({
        candidates: [INVESTIGATION_A],
        statusCounts: { reported: LIMIT },
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-a")).toBe("investigation_backlog");
    });

    test("starts an investigation when one place is left", async () => {
      const world = setUp({
        candidates: [INVESTIGATION_A],
        statusCounts: { reported: LIMIT - 1 },
      });

      expect(await world.startNext()).toEqual({ started: "item-a" });
    });

    test.each([
      [LIMIT, LIMIT + 1, { started: "item-a" }],
      [2, 2, { idle: "nothing_to_start" }],
    ])(
      "with %s waiting, follows the limit of %s in the settings",
      async (reported, reportedInvestigationLimit, expected) => {
        const world = setUp({
          candidates: [INVESTIGATION_A],
          statusCounts: { reported },
          settings: { reportedInvestigationLimit },
        });

        expect<unknown>(await world.startNext()).toEqual(expected);
      },
    );

    test("starts an ordinary item below an investigation that waits for the limit", async () => {
      const world = setUp({
        candidates: [INVESTIGATION_A, ITEM_B],
        statusCounts: { reported: LIMIT },
      });

      expect(await world.startNext()).toEqual({ started: "item-b" });
    });

    test("does not hold an ordinary item back when the limit is reached", async () => {
      const world = setUp({
        candidates: [ITEM_A],
        statusCounts: { reported: LIMIT },
      });

      expect(await world.startNext()).toEqual({ started: "item-a" });
    });

    test("clears the mark once a place is free", async () => {
      const world = setUp({ candidates: [INVESTIGATION_A] });
      world.blocks.setWait("item-a", "investigation_backlog");

      await world.startNext();

      expect(world.blocks.reasonOf("item-a")).toBeUndefined();
    });
  });
});

describe("review items", () => {
  const REVIEW_A = candidate("item-a", 0, { kind: "review" });
  const LIMIT = 5;
  const FULL_BACKLOG = DEFAULT_FACTORY_SETTINGS.reviewBacklogLimit;

  test("starts a review when the config file is missing", async () => {
    const world = setUp({ candidates: [REVIEW_A], configs: {} });

    expect(await world.startNext()).toEqual({ started: "item-a" });
  });

  test("starts a review when the config file is malformed", async () => {
    const world = setUp({
      candidates: [REVIEW_A],
      configs: { "acme/web": "{" },
    });

    expect(await world.startNext()).toEqual({ started: "item-a" });
  });

  test("clears a mark that an earlier check left on a review", async () => {
    const world = setUp({ candidates: [REVIEW_A], configs: {} });
    world.blocks.set("item-a", {
      reason: "missing_config",
      repository: "acme/web",
    });

    await world.startNext();

    expect(world.blocks.get("item-a")).toBeUndefined();
  });

  test("starts a review when the review backlog is full", async () => {
    const world = setUp({ candidates: [REVIEW_A], inReview: FULL_BACKLOG });

    expect(await world.startNext()).toEqual({ started: "item-a" });
  });

  test("skips the ordinary item above a review when the review backlog is full", async () => {
    const world = setUp({
      candidates: [ITEM_A, candidate("item-c", 1, { kind: "review" })],
      inReview: FULL_BACKLOG,
    });

    expect(await world.startNext()).toEqual({ started: "item-c" });
  });

  test("keeps the review backlog as the reason when the only review is not waiting", async () => {
    const world = setUp({
      candidates: [
        candidate("item-a", 0, { kind: "review", status: "running" }),
      ],
      inReview: FULL_BACKLOG,
    });

    expect(await world.startNext()).toEqual({ idle: "review_backlog" });
  });

  test("does not hold a review back when the limit of reported investigations is reached", async () => {
    const world = setUp({
      candidates: [REVIEW_A],
      statusCounts: { reported: LIMIT },
    });

    expect(await world.startNext()).toEqual({ started: "item-a" });
  });

  test("counts only the reported investigations against the limit of an investigation", async () => {
    const world = setUp({
      candidates: [candidate("item-a", 0, { kind: "investigation" })],
    });

    await world.startNext();

    expect(world.countedKinds).toContainEqual(["investigation"]);
  });

  describe("the wait for the CI of the pull request", () => {
    test("does not start a review while its CI is running", async () => {
      const world = setUp({ candidates: [REVIEW_A], waitsForCi: ["item-a"] });

      expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
    });

    test("marks the review with the reason that it waits for the CI", async () => {
      const world = setUp({ candidates: [REVIEW_A], waitsForCi: ["item-a"] });

      await world.startNext();

      expect(world.blocks.reasonOf("item-a")).toBe("ci_running");
    });

    test("starts the review below one that waits for its CI", async () => {
      const world = setUp({
        candidates: [REVIEW_A, candidate("item-c", 1, { kind: "review" })],
        waitsForCi: ["item-a"],
      });

      expect(await world.startNext()).toEqual({ started: "item-c" });
    });

    test("starts an ordinary item below a review that waits for its CI", async () => {
      const world = setUp({
        candidates: [REVIEW_A, ITEM_B],
        waitsForCi: ["item-a"],
      });

      expect(await world.startNext()).toEqual({ started: "item-b" });
    });

    test("starts the review once its CI does not hold it", async () => {
      const world = setUp({ candidates: [REVIEW_A] });

      expect(await world.startNext()).toEqual({ started: "item-a" });
    });

    test("clears the mark once the CI no longer holds the review", async () => {
      const world = setUp({ candidates: [REVIEW_A] });
      world.blocks.setWait("item-a", "ci_running");

      await world.startNext();

      expect(world.blocks.reasonOf("item-a")).toBeUndefined();
    });

    test("asks about reviews only", async () => {
      const world = setUp({ candidates: [ITEM_A] });

      await world.startNext();

      expect(world.ciWaits).toEqual([]);
    });

    test("ends the wait record of the review that it started", async () => {
      const world = setUp({ candidates: [REVIEW_A] });

      await world.startNext();

      expect(world.ciSettled).toEqual(["item-a"]);
    });

    test("does not end the wait record of a review that it did not start", async () => {
      const world = setUp({ candidates: [REVIEW_A], waitsForCi: ["item-a"] });

      await world.startNext();

      expect(world.ciSettled).toEqual([]);
    });

    test("keeps the wait records of the candidates only", async () => {
      const world = setUp({ candidates: [REVIEW_A, ITEM_B] });

      await world.startNext();

      expect(world.ciKept).toEqual([["item-a", "item-b"]]);
    });
  });

  test("starts the run of a review with the branch of the chore kind", async () => {
    const world = setUp({ candidates: [REVIEW_A], configs: {} });

    await world.startNext();

    expect(world.added[0]?.branch).toBe("chore/afk-12");
  });
});

describe("continuing a stop that a person answered", () => {
  // 入力待ちのタスク item-s の、止まった実行。準備を終え、検証が通らずに止まった。
  const STOPPED: Run = {
    ...RUNNING,
    id: "run-s",
    workItemId: "item-s",
    attempt: 2,
    branch: "feature/afk-9",
    startSha: SHA,
    defaultBranch: "main",
    phase: "verifying",
    result: "failed",
    failureKind: "checks_failed",
    sessionId: "session-s",
    finishedAt: NOW,
  };
  // 人が補足を渡した、開いた止まり。
  const ANSWERED: InputRequest = {
    id: "input-1",
    workItemId: "item-s",
    runId: "run-s",
    failureKind: "checks_failed",
    facts: null,
    factsUnreadable: true,
    brief: null,
    agentMessage: null,
    agentMessageTruncated: false,
    askedAt: NOW,
    note: "Use the second option.",
    answeredAt: NOW,
    answeredEntry: null,
    continuationRunId: null,
    closedAt: null,
  };
  const WITH_ANSWER: Options = {
    answered: [ANSWERED],
    itemRuns: { "item-s": [STOPPED] },
    items: { "item-s": { status: "awaiting_input" } },
    runCount: 2,
  };

  describe("while the factory holds new work", () => {
    test("leaves the answer waiting", async () => {
      const world = setUp({ ...WITH_ANSWER, hold: { active: true } });

      expect(await world.startNext()).toEqual({ idle: "held" });
    });

    test("starts no continuation run", async () => {
      const world = setUp({ ...WITH_ANSWER, hold: { active: true } });

      await world.startNext();

      expect(world.continuations).toEqual([]);
    });

    test("starts no continuation run when the hold begins during the GitHub check", async () => {
      const hold = { active: false };
      const world = setUp({
        ...WITH_ANSWER,
        hold,
        checkRepository: async (_productId, fullName) => {
          hold.active = true;
          return { kind: "allowed", fullName, githubId: "R_1" };
        },
      });

      expect(await world.startNext()).toEqual({ idle: "held" });
    });

    test("keeps the mark of the repository when the hold begins during the GitHub check of a continuation", async () => {
      const hold = { active: false };
      const world = setUp({
        ...WITH_ANSWER,
        hold,
        checkRepository: async (_productId, fullName) => {
          hold.active = true;
          return { kind: "allowed", fullName, githubId: "R_1" };
        },
      });
      world.blocks.set("item-s", {
        reason: "archived",
        repository: "acme/web",
      });

      await world.startNext();

      expect(world.blocks.get("item-s")).toEqual({
        reason: "archived",
        repository: "acme/web",
      });
    });

    test("continues once the hold is over", async () => {
      const hold = { active: true };
      const world = setUp({ ...WITH_ANSWER, hold });
      await world.startNext();
      hold.active = false;

      expect(await world.startNext()).toEqual({ started: "item-s" });
    });
  });

  test("starts a continuation run", async () => {
    const world = setUp(WITH_ANSWER);

    expect(await world.startNext()).toEqual({ started: "item-s" });
  });

  test("starts a continuation run although the stops and the pull requests fill the backlog", async () => {
    const world = setUp({ ...WITH_ANSWER, inReview: 3, unanswered: 3 });

    expect(await world.startNext()).toEqual({ started: "item-s" });
  });

  test("copies the pattern of the run that stopped to the continuation run", async () => {
    const world = setUp({
      ...WITH_ANSWER,
      itemRuns: { "item-s": [{ ...STOPPED, pattern: "design_first" }] },
    });

    await world.startNext();

    expect(world.continuations.map((started) => started.run.pattern)).toEqual([
      "design_first",
    ]);
  });

  test("copies the choice to keep a recording from the run that stopped to the continuation run", async () => {
    const world = setUp({
      ...WITH_ANSWER,
      itemRuns: { "item-s": [{ ...STOPPED, recording: true }] },
    });

    await world.startNext();

    expect(world.continuations.map((started) => started.run.recording)).toEqual(
      [true],
    );
  });

  test("records the signature of the settings, not of the run that stopped, in the continuation run", async () => {
    const world = setUp({
      ...WITH_ANSWER,
      itemRuns: {
        "item-s": [{ ...STOPPED, commitSignature: "By: the earlier setting" }],
      },
      settings: { commitSignature: "By: the setting" },
    });

    await world.startNext();

    expect(
      world.continuations.map((started) => started.run.commitSignature),
    ).toEqual(["By: the setting"]);
  });

  test("launches the run that it added", async () => {
    const world = setUp(WITH_ANSWER);

    await world.startNext();

    expect(world.started).toEqual(["run-1"]);
  });

  test("tells the settled run to the caller", async () => {
    const world = setUp(WITH_ANSWER);

    await world.startNext();
    await Promise.resolve();

    expect(world.settled.count).toBe(1);
  });

  test("starts the continuation in one write of the stop, the run and the history", async () => {
    const world = setUp(WITH_ANSWER);

    await world.startNext();

    expect(world.continuations).toEqual([
      {
        requestId: "input-1",
        run: {
          extensionRepository: null,
          extensionSha: null,
          id: "run-1",
          workItemId: "item-s",
          attempt: 3,
          repository: "acme/web",
          repositoryId: null,
          branch: "feature/afk-9",
          startedAt: NOW,
          continuesRunId: "run-s",
          startSha: SHA,
          defaultBranch: "main",
          pattern: null,
          commitSignature: DEFAULT_FACTORY_SETTINGS.commitSignature,
          recording: false,
        },
        change: {
          at: NOW,
          actor: "human",
          reason: "input_given",
          runId: "run-1",
        },
      },
    ]);
  });

  test("points at the run at the root of the chain when the run that stopped continued an earlier one", async () => {
    const world = setUp({
      ...WITH_ANSWER,
      itemRuns: {
        "item-s": [{ ...STOPPED, continuesRunId: "run-root" }],
      },
    });

    await world.startNext();

    expect(world.continuations[0]?.run.continuesRunId).toBe("run-root");
  });

  test("copies the extension repository and its commit from the run that stopped", async () => {
    const world = setUp({
      ...WITH_ANSWER,
      itemRuns: {
        "item-s": [
          {
            ...STOPPED,
            extensionRepository: "acme/kit",
            extensionSha: "e".repeat(40),
          },
        ],
      },
    });

    await world.startNext();

    expect(world.continuations[0]?.run).toMatchObject({
      extensionRepository: "acme/kit",
      extensionSha: "e".repeat(40),
    });
  });

  test("adds no todo run and moves no other item", async () => {
    const world = setUp(WITH_ANSWER);

    await world.startNext();

    expect([world.added, world.statuses]).toEqual([[], []]);
  });

  test("starts before the todo items", async () => {
    const world = setUp({ ...WITH_ANSWER, candidates: [ITEM_A] });

    expect(await world.startNext()).toEqual({ started: "item-s" });
  });

  test("starts while auto run is off", async () => {
    const world = setUp({ ...WITH_ANSWER, settings: { autoRun: false } });

    expect(await world.startNext()).toEqual({ started: "item-s" });
  });

  test.each<[string, Options]>([
    ["the review backlog", { inReview: 3 }],
    ["the usage threshold", { rateLimit: HIGH_USAGE }],
    ["the weekly usage threshold", { rateLimit: HIGH_WEEKLY_USAGE }],
  ])("starts despite %s", async (_case, options) => {
    const world = setUp({ ...WITH_ANSWER, ...options });

    expect(await world.startNext()).toEqual({ started: "item-s" });
  });

  test.each<[string, Options, IdleReason]>([
    ["another run is running", { running: RUNNING }, "busy"],
    ["a stopped flow has not ended", { active: true }, "busy"],
    [
      "claude is logged out",
      { login: { loggedIn: false, expiresAt: null } },
      "not_logged_in",
    ],
    [
      "the login of claude has expired",
      { login: { loggedIn: true, expiresAt: NOW } },
      "login_expired",
    ],
    ["gh is logged out", { ghLoggedIn: false }, "gh_not_logged_in"],
    [
      "betterleaks cannot be started",
      { leakScannerAvailable: false },
      "leak_scanner_missing",
    ],
    ["the usage limit holds", { rateLimit: REJECTED }, "usage_limited"],
  ])("waits while %s", async (_case, options, idle) => {
    const world = setUp({ ...WITH_ANSWER, ...options });

    expect(await world.startNext()).toEqual({ idle });
  });

  test("resumes a requested run before it", async () => {
    const world = setUp({ ...WITH_ANSWER, ...WITH_PAUSED });

    expect(await world.startNext()).toEqual({ started: "item-p" });
  });

  describe("with a queued change request", () => {
    const ORIGIN: InReviewRun = {
      ...RUNNING,
      id: "run-o",
      workItemId: "item-r",
      result: "succeeded",
      phase: "publishing",
      startSha: SHA,
      prNumber: 7,
      prUrl: "https://github.com/acme/web/pull/7",
      defaultBranch: "main",
      workItemKind: "feature",
    };
    const REQUEST: ChangeRequest = {
      id: "request-1",
      workItemId: "item-r",
      originRunId: "run-o",
      entries: [
        {
          id: "entry-1",
          kind: "screen",
          github: null,
          body: "Rename the helper.",
          reply: null,
        },
      ],
      requestedAt: NOW,
      runId: null,
      withdrawnAt: null,
    };
    const WITH_REQUEST: Options = {
      ...WITH_ANSWER,
      requests: [REQUEST],
      origins: [ORIGIN],
      items: {
        "item-s": { status: "awaiting_input" },
        "item-r": { status: "in_review" },
      },
    };

    test("starts the continuation before the change request", async () => {
      const world = setUp(WITH_REQUEST);

      expect(await world.startNext()).toEqual({ started: "item-s" });
    });

    test("starts no revision run before the continuation", async () => {
      const world = setUp(WITH_REQUEST);

      await world.startNext();

      expect(world.revisions).toEqual([]);
    });

    test("starts the change request when no stop was answered", async () => {
      const world = setUp({ ...WITH_REQUEST, answered: [] });

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });
  });

  test("starts a stop that was answered during the check, before the todo item", async () => {
    const world = setUp({
      ...WITH_ANSWER,
      answered: [],
      answeredAfterBranchCheck: [ANSWERED],
    });

    expect(await world.startNext()).toEqual({ started: "item-s" });
  });

  test("adds no todo run for a stop that was answered during the check", async () => {
    const world = setUp({
      ...WITH_ANSWER,
      answered: [],
      answeredAfterBranchCheck: [ANSWERED],
    });

    await world.startNext();

    expect(world.added).toEqual([]);
  });

  test("checks the repository of the run that stopped", async () => {
    const world = setUp(WITH_ANSWER);

    await world.startNext();

    expect(world.checked[0]).toEqual(["web", "acme/web"]);
  });

  test("asks GitHub again, without reusing a past answer", async () => {
    const world = setUp(WITH_ANSWER);

    await world.startNext();

    expect(world.checkOptions[0]).toEqual({ reuse: false });
  });

  describe("a repository that may not be used", () => {
    const DENIED_ANSWER: Options = {
      ...WITH_ANSWER,
      access: { "acme/web": DENIED },
    };

    test("starts no continuation", async () => {
      const world = setUp(DENIED_ANSWER);

      await world.startNext();

      expect(world.continuations).toEqual([]);
    });

    test("marks the item", async () => {
      const world = setUp(DENIED_ANSWER);

      await world.startNext();

      expect(world.blocks.get("item-s")).toEqual({
        reason: "no_push",
        repository: "acme/web",
      });
    });

    test("keeps the mark while the item waits for a slot", async () => {
      const world = setUp({ ...DENIED_ANSWER, candidates: [ITEM_B] });
      await world.startNext();
      world.clock.now = new Date(NOW.getTime() + TICK_MS);

      await world.startNext();

      expect(world.blocks.get("item-s")?.reason).toBe("no_push");
    });

    test("starts a todo item meanwhile", async () => {
      const world = setUp({ ...DENIED_ANSWER, candidates: [ITEM_B] });
      await world.startNext();
      world.clock.now = new Date(NOW.getTime() + TICK_MS);

      expect(await world.startNext()).toEqual({ started: "item-b" });
    });

    test("stays idle when gh fails", async () => {
      const world = setUp({
        ...WITH_ANSWER,
        access: { "acme/web": { kind: "failed", failure: "gh_rate_limited" } },
      });

      expect(await world.startNext()).toEqual({ idle: "gh_rate_limited" });
    });

    test("clears the mark once the repository may be used", async () => {
      const world = setUp(WITH_ANSWER);
      world.blocks.set("item-s", { reason: "no_push", repository: "acme/web" });

      await world.startNext();

      expect(world.blocks.get("item-s")).toBeUndefined();
    });
  });

  describe("a repository that was renamed", () => {
    test("does not start when the old name points at another repository", async () => {
      const world = setUp({
        ...WITH_ANSWER,
        renamedTo: { "acme/web": "acme/site" },
        runNameAnswer: foundByName("acme/web", "R_2"),
      });

      expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
    });

    test("marks the item when the old name points at another repository", async () => {
      const world = setUp({
        ...WITH_ANSWER,
        renamedTo: { "acme/web": "acme/site" },
        runNameAnswer: foundByName("acme/web", "R_2"),
      });

      await world.startNext();

      expect(world.blocks.get("item-s")?.reason).toBe("not_found");
    });

    test("stays idle when gh cannot look up the old name", async () => {
      const world = setUp({
        ...WITH_ANSWER,
        renamedTo: { "acme/web": "acme/site" },
        runNameAnswer: { ok: false, failure: "gh_rate_limited" },
      });

      expect(await world.startNext()).toEqual({ idle: "gh_rate_limited" });
    });

    test("starts when the old name still points at the same repository", async () => {
      const world = setUp({
        ...WITH_ANSWER,
        renamedTo: { "acme/web": "acme/site" },
      });

      expect(await world.startNext()).toEqual({ started: "item-s" });
    });
  });

  describe("a stop that changed while the check went on", () => {
    test("starts nothing when the answer was taken back during the check", async () => {
      const world = setUp({ ...WITH_ANSWER, answeredAfterCheck: [] });

      expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
    });

    test("writes nothing when the answer was taken back during the check", async () => {
      const world = setUp({ ...WITH_ANSWER, answeredAfterCheck: [] });

      await world.startNext();

      expect(world.continuations).toEqual([]);
    });

    test("starts nothing when the write is refused", async () => {
      const world = setUp({ ...WITH_ANSWER, continuationUnstartable: true });

      expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
    });

    test("launches no run when the write is refused", async () => {
      const world = setUp({ ...WITH_ANSWER, continuationUnstartable: true });

      await world.startNext();

      expect(world.started).toEqual([]);
    });
  });

  describe("a stop that cannot be continued", () => {
    test.each<[string, Options]>([
      [
        "the item does not wait for input any more",
        { items: { "item-s": { status: "canceled" } } },
      ],
      ["the item is gone", { deleted: ["item-s"] }],
      [
        "the run that stopped is not the latest run of the item",
        {
          itemRuns: {
            "item-s": [{ ...STOPPED, id: "run-newer" }, STOPPED],
          },
        },
      ],
      ["the item has no run", { itemRuns: {} }],
    ])("starts nothing when %s", async (_case, options) => {
      const world = setUp({ ...WITH_ANSWER, candidates: [], ...options });

      expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
    });

    test("ignores the revision runs of the item when it looks for the latest run", async () => {
      const world = setUp({
        ...WITH_ANSWER,
        itemRuns: {
          "item-s": [
            { ...STOPPED, id: "run-rev", originRunId: "run-s" },
            STOPPED,
          ],
        },
      });

      expect(await world.startNext()).toEqual({ started: "item-s" });
    });

    test("starts nothing when the run that stopped has no commit to continue from", async () => {
      const world = setUp({
        ...WITH_ANSWER,
        candidates: [],
        itemRuns: { "item-s": [{ ...STOPPED, startSha: null }] },
      });

      expect(await world.startNext()).toEqual({ idle: "nothing_to_start" });
    });
  });
});

describe("the hold for an update", () => {
  // 止めている間は、どの種類の作業も始めない。表の各行は、止めなければ始まる作業である。
  const WORK: readonly (readonly [string, Options])[] = [
    ["a todo item with auto run on", {}],
    ["a requested resume with auto run on", WITH_PAUSED],
    [
      "a requested resume with auto run off",
      { ...WITH_PAUSED, settings: { autoRun: false } },
    ],
    [
      "an automatic resume after the factory stopped",
      { ...WITH_PAUSED, paused: [stoppedRun(0)] },
    ],
  ];

  test.each(WORK)("starts nothing for %s", async (_case, options) => {
    const world = setUp({ ...options, hold: { active: true } });

    expect(await world.startNext()).toEqual({ idle: "held" });
  });

  test.each(WORK)(
    "writes nothing to the stores for %s",
    async (_case, options) => {
      const world = setUp({ ...options, hold: { active: true } });

      await world.startNext();

      expect([world.added, world.statuses, world.started]).toEqual([
        [],
        [],
        [],
      ]);
    },
  );

  test.each(WORK)(
    "starts %s again once the hold is over",
    async (_case, options) => {
      const hold = { active: true };
      const world = setUp({ ...options, hold });
      await world.startNext();
      hold.active = false;

      expect("started" in (await world.startNext())).toBe(true);
    },
  );

  test("reads nothing from GitHub while it holds", async () => {
    const world = setUp({ hold: { active: true } });

    await world.startNext();

    expect(world.checked).toEqual([]);
  });

  test("does not sync a clone while it holds", async () => {
    const world = setUp({ hold: { active: true } });

    await world.startNext();

    expect(world.synced).toEqual([]);
  });

  test("records the hold as the reason that it started nothing", async () => {
    const world = setUp({ hold: { active: true } });

    await world.startNext();

    expect(world.recorded).toEqual([{ idle: "held" }]);
  });

  test("holds before it looks at the other reasons", async () => {
    const world = setUp({
      hold: { active: true },
      running: RUNNING,
      ghLoggedIn: false,
    });

    expect(await world.startNext()).toEqual({ idle: "held" });
  });

  test("starts no item when the hold begins during the branch check", async () => {
    const hold = { active: false };
    const world = setUp({
      hold,
      onBranchCheck: () => {
        hold.active = true;
      },
    });

    expect(await world.startNext()).toEqual({ idle: "held" });
  });

  test("adds no run when the hold begins during the branch check", async () => {
    const hold = { active: false };
    const world = setUp({
      hold,
      onBranchCheck: () => {
        hold.active = true;
      },
    });

    await world.startNext();

    expect(world.added).toEqual([]);
  });

  test("resumes no run when the hold begins during the GitHub check", async () => {
    const hold = { active: false };
    const world = setUp({
      ...WITH_PAUSED,
      hold,
      checkRepository: async (_productId, fullName) => {
        hold.active = true;
        return { kind: "allowed", fullName, githubId: "R_1" };
      },
    });

    expect(await world.startNext()).toEqual({ idle: "held" });
  });

  test("keeps the mark of the repository when the hold begins during the GitHub check of a resume", async () => {
    const hold = { active: false };
    const world = setUp({
      ...WITH_PAUSED,
      hold,
      checkRepository: async (_productId, fullName) => {
        hold.active = true;
        return { kind: "allowed", fullName, githubId: "R_1" };
      },
    });
    world.blocks.set("item-p", {
      reason: "archived",
      repository: "acme/web",
    });

    await world.startNext();

    expect(world.blocks.get("item-p")).toEqual({
      reason: "archived",
      repository: "acme/web",
    });
  });

  test("leaves the run in progress alone", async () => {
    const world = setUp({ running: RUNNING, hold: { active: true } });

    await world.startNext();

    expect(world.updates).toEqual([]);
  });
});

describe("the automatic update, in the gap between two works", () => {
  test("starts nothing, and says the hold, when an update is reserved", async () => {
    const world = setUp({ automaticUpdate: true });

    expect(await world.startNext()).toEqual({ idle: "held" });
  });

  test("writes nothing to the stores when an update is reserved", async () => {
    const world = setUp({ ...WITH_PAUSED, automaticUpdate: true });

    await world.startNext();

    expect([world.added, world.statuses, world.started]).toEqual([[], [], []]);
  });

  test("reads nothing from GitHub when an update is reserved", async () => {
    const world = setUp({ automaticUpdate: true });

    await world.startNext();

    expect(world.checked).toEqual([]);
  });

  test("puts the update before an automatic resume after the factory stopped", async () => {
    const world = setUp({
      ...WITH_PAUSED,
      paused: [stoppedRun(0)],
      automaticUpdate: true,
    });

    expect(await world.startNext()).toEqual({ idle: "held" });
  });

  test("records the hold as the reason that it started nothing", async () => {
    const world = setUp({ automaticUpdate: true });

    await world.startNext();

    expect(world.recorded).toEqual([{ idle: "held" }]);
  });

  test("starts the next item when no update is reserved", async () => {
    const world = setUp({ automaticUpdate: false });

    expect("started" in (await world.startNext())).toBe(true);
  });

  test("does not ask for an update while a run is running", async () => {
    const world = setUp({ running: RUNNING, automaticUpdate: true });

    expect([await world.startNext(), world.automaticUpdates.asked]).toEqual([
      { idle: "update_pending" },
      0,
    ]);
  });

  test("gives busy while an update could be reserved but nothing waits to start", async () => {
    const world = setUp({
      running: RUNNING,
      automaticUpdate: true,
      candidates: [],
    });

    expect(await world.startNext()).toEqual({ idle: "busy" });
  });

  // 自動進行が切れていても、人が頼んだ作業は更新を待つ。着手待ちのタスクがなくても、そのことを出す。
  test("says the update waits while only human work waits and auto run is off", async () => {
    const world = setUp({
      settings: { autoRun: false },
      running: RUNNING,
      automaticUpdate: true,
      paused: [PAUSED],
      // 着手待ちのタスクには並べず、止まりのタスクだけを読めるようにする。
      items: { "item-p": { status: "paused" } },
      candidates: [],
    });

    expect(await world.startNext()).toEqual({ idle: "update_pending" });
  });

  test("gives auto run off while nothing waits, auto run is off, and an update could be reserved", async () => {
    const world = setUp({
      settings: { autoRun: false },
      running: RUNNING,
      automaticUpdate: true,
      candidates: [],
    });

    expect(await world.startNext()).toEqual({ idle: "auto_run_off" });
  });

  test("gives busy while a run is running and no update can be reserved", async () => {
    const world = setUp({ running: RUNNING, automaticUpdate: false });

    expect(await world.startNext()).toEqual({ idle: "busy" });
  });

  test("does not ask for an update while the factory holds", async () => {
    const world = setUp({ hold: { active: true }, automaticUpdate: true });

    await world.startNext();

    expect(world.automaticUpdates.asked).toBe(0);
  });

  test("asks for an update even when auto run is off", async () => {
    const world = setUp({
      settings: { autoRun: false },
      automaticUpdate: true,
    });

    expect(await world.startNext()).toEqual({ idle: "held" });
  });
});

describe("the automatic update with the real update run", () => {
  const AT = Date.parse("2026-12-19T12:00:00.000Z");

  // 動いている実行の有無を、テストが書き換えられる世界。更新の本物と、本物の止めを使う。
  function updating() {
    let nowMs = AT;
    const clock = { now: () => new Date(nowMs) };
    const hold = createFactoryHold({ clock });
    let record: UpdateRecord | undefined;
    let remembered: string | null = null;
    const starts = { count: 0 };
    const updateRun = createUpdateRun({
      countError: () => {},
      updates: {
        status: () => ({ kind: "available", tag: "v0.22.0", blocker: null }),
        recheck: () => {},
      },
      records: { read: async () => record },
      starter: {
        start: async () => {
          starts.count += 1;
          return { ok: true };
        },
      },
      hold,
      busy: () => false,
      autoUpdate: () => true,
      autoUpdateIntervalHours: () => 0,
      lastUpdate: { endedAtMs: () => null },
      starts: {
        lastTag: () => remembered,
        remember: (tag) => {
          remembered = tag;
        },
      },
      onError: () => {},
      log: () => {},
      clock,
      server: { commit: null, startedAtMs: 0 },
      onMayStart: () => {},
      isStopped: () => false,
    });
    const options: Options = {
      hold: {
        get active() {
          return hold.active();
        },
      },
      updateRun,
      running: RUNNING,
    };
    return {
      updateRun,
      starts,
      options,
      world: setUp(options),
      finishRun: () => {
        delete options.running;
      },
      startRun: () => {
        options.running = RUNNING;
      },
      advance: (ms: number) => {
        nowMs += ms;
      },
      now: () => nowMs,
      setRecord: (next: UpdateRecord) => {
        record = next;
      },
    };
  }

  const FAILED = (nowMs: number): UpdateRecord => ({
    phase: "rollback",
    outcome: "rolled-back",
    from: { tag: "v0.21.0", commit: "ab".repeat(20) },
    to: { tag: "v0.22.0", commit: "cd".repeat(20) },
    message: null,
    startedAtMs: nowMs,
    updatedAtMs: nowMs,
  });

  test("does not reserve while a run is running, however long it takes", async () => {
    const w = updating();

    await w.world.startNext();
    w.advance(60 * 60 * 1000);
    await w.world.startNext();

    expect(await w.updateRun.view()).toEqual({
      kind: "available",
      tag: "v0.22.0",
      blocker: null,
      automatic: true,
    });
  });

  test("updates before the next item, even with items waiting", async () => {
    const w = updating();
    w.finishRun();

    const result = await w.world.startNext();
    await w.updateRun.tick();

    expect([result, w.world.added, w.starts.count]).toEqual([
      { idle: "held" },
      [],
      1,
    ]);
  });

  test("starts the next item after the update failed, and does not try the same release again", async () => {
    const w = updating();
    w.finishRun();
    await w.world.startNext();
    await w.updateRun.tick();
    w.setRecord(FAILED(w.now() + 1));
    await w.updateRun.tick();

    const next = await w.world.startNext();
    w.startRun();
    w.finishRun();
    const again = await w.world.startNext();

    expect(["started" in next, "started" in again, w.starts.count]).toEqual([
      true,
      true,
      1,
    ]);
  });
});

describe("running several runs at once", () => {
  const IDS = { "acme/web": "R_web", "acme/api": "R_api" };
  const TWO: Partial<FactorySettings> = { parallelRuns: 2 };

  // 進行中の実装の実行。リポジトリは acme/web か、指定したもの。
  function running(id: string, overrides: Partial<Run> = {}): Run {
    return {
      ...RUNNING,
      id,
      workItemId: `item-${id}`,
      repository: "acme/web",
      repositoryId: "R_web",
      ...overrides,
    };
  }

  const WEB_WRITER = running("w");
  const API_WRITER = running("x", {
    repository: "acme/api",
    repositoryId: "R_api",
  });
  const REVIEW = candidate("item-r", 0, { kind: "review" });
  const WEB_TODO = candidate("item-a", 0);
  const API_TODO = candidate("item-b", 1, { productId: "api" });

  // 同じリポジトリの、PR #7 を作った実行(確認待ちのタスク item-q の)。
  const ORIGIN: InReviewRun = {
    ...RUNNING,
    id: "run-o",
    workItemId: "item-q",
    repository: "acme/web",
    repositoryId: "R_web",
    branch: "feature/afk-9",
    result: "succeeded",
    phase: "publishing",
    startSha: SHA,
    prNumber: 7,
    prUrl: "https://github.com/acme/web/pull/7",
    defaultBranch: "main",
    workItemKind: "feature",
  };
  const REQUEST: ChangeRequest = {
    id: "request-1",
    workItemId: "item-q",
    originRunId: "run-o",
    entries: [
      {
        id: "entry-1",
        kind: "screen",
        github: null,
        body: "Rename the helper.",
        reply: null,
      },
    ],
    requestedAt: NOW,
    runId: null,
    withdrawnAt: null,
  };
  const WITH_REQUEST: Options = {
    requests: [REQUEST],
    origins: [ORIGIN],
    items: { "item-q": { status: "in_review" } },
  };
  // PR #7 を読むレビューのタスク item-r。
  const TARGET_SEVEN: PullRequestTarget = {
    id: "PR_7",
    repository: "acme/web",
    repositoryId: "R_web",
    number: 7,
    url: "https://github.com/acme/web/pull/7",
    headShaAtLabel: null,
    superseded: false,
    rereviewPending: null,
    relabelKept: false,
  };
  const SEVEN: Options["pullRequests"] = { "item-r": TARGET_SEVEN };
  // 人が「再開」を押した、PR #7 の修正の実行(item-q)。
  const PAUSED_FIX: Run = {
    ...ORIGIN,
    id: "run-f",
    result: "paused",
    pauseReason: "user",
    pausedAt: new Date(NOW.getTime() - 5 * 60_000),
    resumeRequestedAt: new Date(NOW.getTime() - 60_000),
    originRunId: "run-o",
    continuesRunId: "run-o",
  };
  // 人が補足を渡した、入力待ちのタスク item-s の止まり。acme/web を使う。
  const STOPPED: Run = {
    ...RUNNING,
    id: "run-s",
    workItemId: "item-s",
    attempt: 2,
    repository: "acme/web",
    repositoryId: "R_web",
    branch: "feature/afk-9",
    startSha: SHA,
    defaultBranch: "main",
    phase: "verifying",
    result: "failed",
    failureKind: "checks_failed",
    finishedAt: NOW,
  };
  const ANSWERED: InputRequest = {
    id: "input-1",
    workItemId: "item-s",
    runId: "run-s",
    failureKind: "checks_failed",
    facts: null,
    factsUnreadable: true,
    brief: null,
    agentMessage: null,
    agentMessageTruncated: false,
    askedAt: NOW,
    note: "Use the second option.",
    answeredAt: NOW,
    answeredEntry: null,
    continuationRunId: null,
    closedAt: null,
  };
  const WITH_ANSWER: Options = {
    answered: [ANSWERED],
    itemRuns: { "item-s": [STOPPED] },
    items: { "item-s": { status: "awaiting_input" } },
    runCount: 2,
  };
  const REQUESTED_PAUSE: Run = {
    ...PAUSED,
    repository: "acme/web",
    repositoryId: "R_web",
  };

  describe("with one run at a time", () => {
    test("does not start a second run", async () => {
      const world = setUp({
        running: WEB_WRITER,
        candidates: [API_TODO],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ idle: "busy" });
    });

    test("does not start a run while a stopped flow is still going", async () => {
      const stopped = running("d", { result: "canceled" });
      const world = setUp({
        draining: [stopped],
        candidates: [API_TODO],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ idle: "busy" });
    });

    test("does not resume while a stopped flow is still going", async () => {
      const world = setUp({
        ...WITH_PAUSED,
        draining: [running("d", { result: "canceled" })],
      });

      expect(await world.startNext()).toEqual({ idle: "busy" });
    });
  });

  describe("with two runs at once", () => {
    test("starts a review while an implementation runs in the same repository", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        candidates: [REVIEW],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });

    test("starts an implementation in another repository", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        candidates: [API_TODO],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-b" });
    });

    test("starts an investigation while an implementation runs in the same repository", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        candidates: [candidate("item-i", 0, { kind: "investigation" })],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-i" });
    });

    test("does not start a third run", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        alsoRunning: [API_WRITER],
        candidates: [REVIEW],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ idle: "busy" });
    });

    test("starts a third run with three runs at once", async () => {
      const world = setUp({
        settings: { parallelRuns: 3 },
        running: WEB_WRITER,
        alsoRunning: [API_WRITER],
        candidates: [REVIEW],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });
  });

  describe("a second run that uses Docker", () => {
    const BOTH = ["acme/web", "acme/api"];

    // 設定をこれから書くので、リポジトリの設定からは、VM を使うか分からない。
    test("waits when it is a setup item that chose Docker", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        candidates: [{ ...API_TODO, kind: "setup", docker: true }],
        dockerRepositories: ["acme/web"],
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-b")).toBe("docker_busy");
    });

    test("waits while a run in another repository uses Docker", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        candidates: [API_TODO],
        dockerRepositories: BOTH,
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-b")).toBe("docker_busy");
    });

    test("lets a task without Docker pass", async () => {
      const world = setUp({
        settings: TWO,
        running: API_WRITER,
        candidates: [WEB_TODO],
        dockerRepositories: ["acme/api"],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-a" });
    });

    test("starts when the setting allows two", async () => {
      const world = setUp({
        settings: { ...TWO, parallelDockerRuns: 2 },
        running: WEB_WRITER,
        candidates: [API_TODO],
        dockerRepositories: BOTH,
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-b" });
    });

    // 既定のブランチに `requires` が入った後の、最初の着手である。前に読んだ設定では、VM を使わないことになっている。
    test.each([
      ["a task", { ...API_TODO }],
      ["an investigation", { ...API_TODO, kind: "investigation" as const }],
    ])(
      "waits when the config that is read last asks for Docker: %s",
      async (_name, todo) => {
        const world = setUp({
          settings: TWO,
          running: WEB_WRITER,
          candidates: [todo],
          dockerRepositories: ["acme/web"],
          dockerAfterSync: ["acme/api"],
          githubIds: IDS,
        });

        const result = await world.startNext();

        expect([result, world.blocks.reasonOf("item-b")]).toEqual([
          { idle: "busy" },
          "docker_busy",
        ]);
      },
    );

    // 準備の確かめは、VM を使う作業があるときだけ流れる。初めて分かった回でも、確かめてから始める。
    test("checks the preparation when the config that is read last asks for Docker", async () => {
      const world = setUp({
        candidates: [API_TODO],
        docker: { problem: "docker_not_ready" },
        dockerAfterSync: ["acme/api"],
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-b")).toBe("docker_not_ready");
    });

    test("checks the preparation of a revision that starts to use Docker", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        docker: { problem: "docker_not_ready" },
        dockerAfterSync: ["acme/web"],
        githubIds: IDS,
      });

      await world.startNext();

      expect([world.blocks.reasonOf("item-q"), world.revisions.length]).toEqual(
        ["docker_not_ready", 0],
      );
    });

    test("makes a revision wait when the config that is read last asks for Docker", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        settings: TWO,
        running: API_WRITER,
        dockerRepositories: ["acme/api"],
        dockerAfterSync: ["acme/web"],
        githubIds: IDS,
      });

      await world.startNext();

      expect([world.blocks.reasonOf("item-q"), world.revisions.length]).toEqual(
        ["docker_busy", 0],
      );
    });

    // 1件のときに作った VM の続きは、ほかの VM が全部なくなるまで始められない。
    test("does not pass a resume that waits for the others to end", async () => {
      const world = setUp({
        settings: { parallelRuns: 3, parallelWrites: 2, parallelDockerRuns: 2 },
        running: API_WRITER,
        paused: [REQUESTED_PAUSE],
        candidates: [PAUSED_ITEM, API_TODO],
        dockerRepositories: BOTH,
        sandboxes: { [REQUESTED_PAUSE.id]: 1 },
        githubIds: IDS,
      });

      await world.startNext();

      expect(
        [REQUESTED_PAUSE.workItemId, "item-b"].map((id) =>
          world.blocks.reasonOf(id),
        ),
      ).toEqual(["docker_busy", "docker_busy"]);
    });

    test("makes a revision wait", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        settings: TWO,
        running: API_WRITER,
        dockerRepositories: BOTH,
        githubIds: IDS,
      });

      await world.startNext();

      expect([world.blocks.reasonOf("item-q"), world.revisions.length]).toEqual(
        ["docker_busy", 0],
      );
    });
  });

  describe("the preparation of Docker", () => {
    const WEB_DOCKER = {
      candidates: [WEB_TODO],
      dockerRepositories: ["acme/web"],
      githubIds: IDS,
    };

    test.each([
      "docker_not_ready",
      "docker_login_missing",
      "docker_github_login",
    ] as const)(
      "keeps a task that uses Docker waiting: %s",
      async (problem) => {
        const world = setUp({ ...WEB_DOCKER, docker: { problem } });

        await world.startNext();

        expect(world.blocks.reasonOf("item-a")).toBe(problem);
      },
    );

    test("starts the task after the preparation is done", async () => {
      const docker: { problem: DockerProblem | null } = {
        problem: "docker_not_ready",
      };
      const world = setUp({ ...WEB_DOCKER, docker });
      await world.startNext();
      docker.problem = null;

      expect(await world.startNext()).toEqual({ started: "item-a" });
    });

    // 枠が全部使われている回は、着手待ちのタスクを確かめる段まで進まない。
    test("stays the reason while the slot is in use", async () => {
      const world = setUp({
        ...WEB_DOCKER,
        running: API_WRITER,
        docker: { problem: "docker_not_ready" },
      });

      const result = await world.startNext();

      expect([result, world.blocks.reasonOf("item-a")]).toEqual([
        { idle: "busy" },
        "docker_not_ready",
      ]);
    });

    test("goes away while the slot is in use, once the preparation is done", async () => {
      const docker: { problem: DockerProblem | null } = {
        problem: "docker_not_ready",
      };
      const world = setUp({ ...WEB_DOCKER, running: API_WRITER, docker });
      await world.startNext();
      docker.problem = null;

      await world.startNext();

      expect(world.blocks.reasonOf("item-a")).toBeUndefined();
    });

    // 設定をこれから書くので、リポジトリの設定からは、VM を使うか分からない。
    test("is the reason of a setup item that chose Docker", async () => {
      const world = setUp({
        candidates: [{ ...WEB_TODO, kind: "setup", docker: true }],
        configs: {},
        running: API_WRITER,
        githubIds: IDS,
        docker: { problem: "docker_not_ready" },
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-a")).toBe("docker_not_ready");
    });

    test("is the reason of a task below the one that starts", async () => {
      const world = setUp({
        candidates: [WEB_TODO, API_TODO],
        dockerRepositories: ["acme/api"],
        githubIds: IDS,
        docker: { problem: "docker_not_ready" },
      });

      const result = await world.startNext();

      expect([result, world.blocks.reasonOf("item-b")]).toEqual([
        { started: "item-a" },
        "docker_not_ready",
      ]);
    });

    test("is the reason of a revision while the slot is in use", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        running: API_WRITER,
        dockerRepositories: ["acme/web"],
        githubIds: IDS,
        docker: { problem: "docker_not_ready" },
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-q")).toBe("docker_not_ready");
    });

    // 道具が答えないと、1度の確かめに約10秒かかる。
    test("is checked once in a round, however many wait for it", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        candidates: [WEB_TODO],
        dockerRepositories: ["acme/web"],
        githubIds: IDS,
        docker: { problem: "docker_not_ready" },
      });

      await world.startNext();

      expect(world.dockerChecks).toEqual(["docker_not_ready"]);
    });

    test("is forgotten once nothing waits for it", async () => {
      const world = setUp({ candidates: [WEB_TODO], githubIds: IDS });
      world.dockerProblem.known = "docker_not_ready";

      await world.startNext();

      expect(world.dockerProblem.known).toBeNull();
    });

    test("does not stop a task that uses no Docker", async () => {
      const world = setUp({
        ...WEB_DOCKER,
        candidates: [WEB_TODO, API_TODO],
        docker: { problem: "docker_not_ready" },
      });

      expect(await world.startNext()).toEqual({ started: "item-b" });
    });

    test("keeps a revision waiting", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        dockerRepositories: ["acme/web"],
        githubIds: IDS,
        docker: { problem: "docker_not_ready" },
      });

      await world.startNext();

      expect([world.blocks.reasonOf("item-q"), world.revisions.length]).toEqual(
        ["docker_not_ready", 0],
      );
    });

    // 準備の不足で待つ作業は、人が頼んだ作業に数えないので、確かめ直さないと、待ち続けてしまう。
    test("starts the resumed run after the preparation is done while auto-run is off", async () => {
      const docker: { problem: DockerProblem | null } = {
        problem: "docker_not_ready",
      };
      const world = setUp({
        settings: { autoRun: false },
        paused: [PAUSED_FIX],
        items: { "item-q": { status: "paused" } },
        dockerRepositories: ["acme/web"],
        githubIds: IDS,
        docker,
      });
      await world.startNext();
      docker.problem = null;

      expect(await world.startNext()).toEqual({ started: "item-q" });
    });

    test.each(["on_hold", "canceled"] as const)(
      "is not checked for a task that is %s",
      async (status) => {
        const world = setUp({
          ...WEB_DOCKER,
          candidates: [{ ...WEB_TODO, status }],
        });

        await world.startNext();

        expect(world.dockerChecks).toEqual([]);
      },
    );

    test("is not checked while no task uses Docker", async () => {
      const world = setUp({ candidates: [WEB_TODO], githubIds: IDS });

      await world.startNext();

      expect(world.dockerChecks).toEqual([]);
    });
  });

  describe("a second writer in the same repository with two writers allowed", () => {
    const TWO_WRITERS: Partial<FactorySettings> = {
      parallelRuns: 2,
      parallelWrites: 2,
    };

    test("starts a work item that has not started", async () => {
      const world = setUp({
        settings: TWO_WRITERS,
        running: WEB_WRITER,
        candidates: [WEB_TODO],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-a" });
    });

    test("resumes a paused run", async () => {
      const world = setUp({
        ...WITH_PAUSED,
        settings: TWO_WRITERS,
        paused: [REQUESTED_PAUSE],
        running: WEB_WRITER,
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-p")).toBeUndefined();
      expect(world.statuses).not.toEqual([]);
    });

    test("starts a continuation", async () => {
      const world = setUp({
        ...WITH_ANSWER,
        settings: TWO_WRITERS,
        running: WEB_WRITER,
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.continuations).toHaveLength(1);
    });

    test("starts a revision", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        settings: TWO_WRITERS,
        running: WEB_WRITER,
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.revisions).toHaveLength(1);
    });

    test("makes a revision wait while another writer works on its pull request", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        settings: TWO_WRITERS,
        running: { ...WEB_WRITER, prNumber: 7 },
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-q")).toBe("pull_request_busy");
      expect(world.revisions).toEqual([]);
    });

    test("makes the review of the pull request wait with its revision", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        settings: TWO_WRITERS,
        running: { ...WEB_WRITER, prNumber: 7 },
        candidates: [REVIEW],
        pullRequests: SEVEN,
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-q")).toBe("pull_request_busy");
      expect(world.blocks.reasonOf("item-r")).toBe("pull_request_busy");
      expect(world.revisions).toEqual([]);
    });
  });

  describe("a second writer in the same repository", () => {
    test("waits when it is a work item that has not started", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        candidates: [WEB_TODO],
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-a")).toBe("repository_busy");
    });

    test("tells a revision that another writer works on its pull request", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        settings: TWO,
        running: { ...WEB_WRITER, prNumber: 7 },
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-q")).toBe("pull_request_busy");
      expect(world.revisions).toEqual([]);
    });

    test("does not start the work item that waits", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        candidates: [WEB_TODO],
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.added).toEqual([]);
    });

    test("does not stop the work items below it", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        candidates: [WEB_TODO, API_TODO],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-b" });
    });

    test("decides before it asks GitHub about anything", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        candidates: [WEB_TODO],
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.checked).toEqual([]);
    });

    test("waits when it is a resume", async () => {
      const world = setUp({
        ...WITH_PAUSED,
        settings: TWO,
        paused: [REQUESTED_PAUSE],
        running: WEB_WRITER,
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-p")).toBe("repository_busy");
    });

    test("does not resume while it waits", async () => {
      const world = setUp({
        settings: TWO,
        paused: [REQUESTED_PAUSE],
        running: WEB_WRITER,
        candidates: [PAUSED_ITEM],
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.statuses).toEqual([]);
    });

    test("resumes the run that was asked for first", async () => {
      const earlier: Run = {
        ...REQUESTED_PAUSE,
        id: "run-p2",
        workItemId: "item-p2",
        resumeRequestedAt: new Date(NOW.getTime() - 120_000),
      };
      const world = setUp({
        paused: [REQUESTED_PAUSE, earlier],
        candidates: [
          PAUSED_ITEM,
          candidate("item-p2", 8, { status: "paused" }),
        ],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-p2" });
    });

    test("resumes the next run when the first one waits", async () => {
      const elsewhere: Run = {
        ...REQUESTED_PAUSE,
        id: "run-p2",
        workItemId: "item-p2",
        repository: "acme/api",
        repositoryId: "R_api",
        resumeRequestedAt: new Date(NOW.getTime() - 30_000),
      };
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        paused: [REQUESTED_PAUSE, elsewhere],
        candidates: [
          PAUSED_ITEM,
          candidate("item-p2", 8, { status: "paused", productId: "api" }),
        ],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-p2" });
    });

    test("lets a work item that has not started go on while a resume waits", async () => {
      const world = setUp({
        ...WITH_PAUSED,
        settings: TWO,
        paused: [REQUESTED_PAUSE],
        running: WEB_WRITER,
        candidates: [PAUSED_ITEM, API_TODO],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-b" });
    });

    test("waits when it is a continuation", async () => {
      const world = setUp({
        ...WITH_ANSWER,
        settings: TWO,
        running: WEB_WRITER,
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-s")).toBe("repository_busy");
    });

    test("does not continue while it waits", async () => {
      const world = setUp({
        ...WITH_ANSWER,
        settings: TWO,
        running: WEB_WRITER,
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.continuations).toEqual([]);
    });

    test("lets a work item that has not started go on while a continuation waits", async () => {
      const world = setUp({
        ...WITH_ANSWER,
        settings: TWO,
        running: WEB_WRITER,
        candidates: [API_TODO],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-b" });
    });

    test("waits when it is a revision", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        settings: TWO,
        running: WEB_WRITER,
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-q")).toBe("repository_busy");
    });

    test("does not revise while it waits", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        settings: TWO,
        running: WEB_WRITER,
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.revisions).toEqual([]);
    });

    test("lets a work item that has not started go on while a revision waits", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        settings: TWO,
        running: WEB_WRITER,
        candidates: [API_TODO],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-b" });
    });

    test("loses the wait once the other writer ended", async () => {
      const options: Options = {
        ...WITH_REQUEST,
        settings: TWO,
        running: WEB_WRITER,
        githubIds: IDS,
      };
      const world = setUp(options);
      await world.startNext();
      delete options.running;

      await world.startNext();

      expect(world.blocks.reasonOf("item-q")).toBeUndefined();
    });

    test("starts the revision once the other writer ended", async () => {
      const options: Options = {
        ...WITH_REQUEST,
        settings: TWO,
        running: WEB_WRITER,
        githubIds: IDS,
      };
      const world = setUp(options);
      await world.startNext();
      delete options.running;

      expect(await world.startNext()).toEqual({ started: "item-q" });
    });

    test("starts the work asked by a person before a work item that has not started", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        settings: TWO,
        candidates: [API_TODO],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-q" });
    });

    test("does not count the work that waits as work asked by a person", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        settings: { ...TWO, autoRun: false },
        running: WEB_WRITER,
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ idle: "busy" });
    });
  });

  describe("a review and the writer of its pull request", () => {
    test("waits while a fix of the pull request runs", async () => {
      const fix = running("f", {
        workItemId: "item-q",
        prNumber: 7,
        originRunId: "run-o",
        continuesRunId: "run-o",
      });
      const world = setUp({
        settings: TWO,
        running: fix,
        candidates: [REVIEW],
        pullRequests: SEVEN,
        items: { "item-r": { kind: "review" } },
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-r")).toBe("pull_request_busy");
    });

    test("starts the work item below the review that waits", async () => {
      const fix = running("f", { workItemId: "item-q", prNumber: 7 });
      const world = setUp({
        settings: TWO,
        running: fix,
        candidates: [REVIEW, API_TODO],
        pullRequests: SEVEN,
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-b" });
    });

    test.each([
      ["the CI while it is running", ["item-r"], "ci_running"],
      ["the fix once the CI has finished", [], "pull_request_busy"],
    ] as const)(
      "asks about the CI even while a fix runs, and says that it waits for %s",
      async (_case, waitsForCi, reason) => {
        const world = setUp({
          settings: TWO,
          running: running("f", { workItemId: "item-q", prNumber: 7 }),
          candidates: [REVIEW],
          pullRequests: SEVEN,
          waitsForCi,
          githubIds: IDS,
        });

        await world.startNext();

        expect(world.ciWaits).toContain("item-r");
        expect(world.blocks.reasonOf("item-r")).toBe(reason);
        expect(world.added).toEqual([]);
      },
    );

    test("waits while its queued fix is held back only by the repository", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        settings: TWO,
        running: WEB_WRITER,
        candidates: [REVIEW],
        pullRequests: SEVEN,
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-r")).toBe("pull_request_busy");
    });

    test("waits while its paused fix may resume but is held back", async () => {
      const world = setUp({
        settings: TWO,
        paused: [PAUSED_FIX],
        items: { "item-q": { status: "paused" } },
        running: WEB_WRITER,
        candidates: [REVIEW],
        pullRequests: SEVEN,
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-r")).toBe("pull_request_busy");
    });

    test("starts when the fix of another pull request is held back", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        settings: TWO,
        running: WEB_WRITER,
        candidates: [REVIEW],
        pullRequests: {
          "item-r": { ...TARGET_SEVEN, number: 8 },
        },
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });

    test("starts when its paused fix cannot resume yet", async () => {
      const world = setUp({
        settings: TWO,
        paused: [{ ...PAUSED_FIX, resumeRequestedAt: null }],
        items: { "item-q": { status: "paused" } },
        running: WEB_WRITER,
        candidates: [REVIEW],
        pullRequests: SEVEN,
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });

    test("holds a fix back while a review of its pull request runs", async () => {
      const reading = running("v", {
        workItemId: "item-r",
        repository: "acme/api",
        repositoryId: "R_api",
      });
      const world = setUp({
        ...WITH_REQUEST,
        settings: TWO,
        running: reading,
        items: {
          "item-q": { status: "in_review" },
          "item-r": { kind: "review" },
        },
        pullRequests: SEVEN,
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-q")).toBe("pull_request_busy");
    });

    test("does not start the fix while a review of its pull request runs", async () => {
      const reading = running("v", {
        workItemId: "item-r",
        repository: "acme/api",
        repositoryId: "R_api",
      });
      const world = setUp({
        ...WITH_REQUEST,
        settings: TWO,
        running: reading,
        items: {
          "item-q": { status: "in_review" },
          "item-r": { kind: "review" },
        },
        pullRequests: SEVEN,
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.revisions).toEqual([]);
    });
  });

  describe("the identity of the repository", () => {
    test("is the GitHub id when the names differ in case", async () => {
      const world = setUp({
        settings: TWO,
        running: running("w", { repository: "Acme/Web" }),
        candidates: [WEB_TODO],
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-a")).toBe("repository_busy");
    });

    test("is the GitHub id after a rename", async () => {
      const world = setUp({
        settings: TWO,
        running: running("w", { repository: "acme/old-web" }),
        candidates: [WEB_TODO],
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-a")).toBe("repository_busy");
    });

    test("tells two repositories with one name apart by the GitHub id", async () => {
      const world = setUp({
        settings: TWO,
        running: running("w", { repositoryId: "R_other" }),
        candidates: [WEB_TODO],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-a" });
    });

    test("is the name without case when no id is known", async () => {
      const world = setUp({
        settings: TWO,
        running: running("w", { repository: "Acme/Web", repositoryId: null }),
        candidates: [WEB_TODO],
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-a")).toBe("repository_busy");
    });

    test("blocks the writers while a writer of an unknown repository goes", async () => {
      const world = setUp({
        settings: TWO,
        active: true,
        candidates: [API_TODO],
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-b")).toBe("repository_busy");
    });

    test("lets a review start while a writer of an unknown repository goes", async () => {
      const world = setUp({
        settings: TWO,
        active: true,
        candidates: [REVIEW],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });
  });

  describe("the worktree of a run that is going", () => {
    test("is not touched by a resume of the same run", async () => {
      const world = setUp({
        settings: TWO,
        paused: [REQUESTED_PAUSE],
        draining: [{ ...REQUESTED_PAUSE, result: "canceled" }],
        candidates: [PAUSED_ITEM, API_TODO],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-b" });
    });

    test("is not touched by a revision on the worktree of a run that is going", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        settings: TWO,
        draining: [
          {
            ...ORIGIN,
            id: "run-d",
            continuesRunId: "run-o",
            result: "canceled",
          },
        ],
        candidates: [API_TODO],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-b" });
    });
  });

  describe("when the setting is lowered below the runs that are going", () => {
    const THREE_RUNS = {
      settings: { parallelRuns: 1 },
      running: WEB_WRITER,
      alsoRunning: [API_WRITER, running("y", { workItemId: "item-y" })],
      candidates: [REVIEW],
      githubIds: IDS,
    } as const satisfies Options;

    test("starts nothing new", async () => {
      const world = setUp(THREE_RUNS);

      expect(await world.startNext()).toEqual({ idle: "busy" });
    });

    test("stops no run", async () => {
      const world = setUp(THREE_RUNS);

      await world.startNext();

      expect(world.updates).toEqual([]);
    });
  });

  describe("when the usage limit stops one of two runs", () => {
    test("starts nothing new", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        paused: [LIMITED],
        rateLimit: REJECTED,
        candidates: [REVIEW],
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.added).toEqual([]);
    });

    test("tells that the factory is busy", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        paused: [LIMITED],
        rateLimit: REJECTED,
        candidates: [REVIEW],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ idle: "busy" });
    });
  });

  describe("while a new release waits for the interval of the automatic update", () => {
    const HOUR = 60 * 60 * 1000;

    // 更新の本物。新しい版があり、前の更新が `endedAgoMs` 前に終わり、3時間空ける。
    function waitingUpdate(endedAgoMs: number) {
      const clock = { now: () => NOW };
      return createUpdateRun({
        updates: {
          status: () => ({ kind: "available", tag: "v0.22.0", blocker: null }),
          recheck: () => {},
        },
        records: { read: async () => undefined },
        starter: { start: async () => ({ ok: true }) },
        hold: createFactoryHold({ clock }),
        busy: () => false,
        autoUpdate: () => true,
        autoUpdateIntervalHours: () => 3,
        lastUpdate: { endedAtMs: () => NOW.getTime() - endedAgoMs },
        starts: { lastTag: () => null, remember: () => {} },
        onError: () => {},
        countError: () => {},
        log: () => {},
        clock,
        server: { commit: null, startedAtMs: 0 },
        onMayStart: () => {},
        isStopped: () => false,
      });
    }

    const WORKS: readonly [string, Options][] = [
      ["a work item", { candidates: [WEB_TODO] }],
      ["a review", { candidates: [REVIEW] }],
      ["a resume", { ...WITH_PAUSED, paused: [REQUESTED_PAUSE] }],
      ["a continuation", WITH_ANSWER],
      ["a revision", WITH_REQUEST],
    ];

    test.each(WORKS)("starts %s beside a running run", async (_name, work) => {
      const world = setUp({
        ...work,
        settings: TWO,
        running: API_WRITER,
        updateRun: waitingUpdate(HOUR),
        githubIds: IDS,
      });

      expect(await world.startNext()).toHaveProperty("started");
    });

    test.each(WORKS)(
      "starts %s when no run is running",
      async (_name, work) => {
        const world = setUp({
          ...work,
          updateRun: waitingUpdate(HOUR),
          githubIds: IDS,
        });

        expect(await world.startNext()).toHaveProperty("started");
      },
    );

    test("says busy, not that the update is pending, when the slots are full", async () => {
      const world = setUp({
        running: API_WRITER,
        candidates: [WEB_TODO],
        updateRun: waitingUpdate(HOUR),
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ idle: "busy" });
    });

    test("holds new work once the interval is over", async () => {
      const world = setUp({
        settings: TWO,
        running: API_WRITER,
        candidates: [WEB_TODO],
        updateRun: waitingUpdate(3 * HOUR),
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ idle: "update_pending" });
    });
  });

  describe("while an automatic update could be reserved", () => {
    test("does not fill the second slot", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        candidates: [API_TODO],
        updatePossible: true,
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ idle: "update_pending" });
    });

    test("does not resume", async () => {
      const world = setUp({
        ...WITH_PAUSED,
        settings: TWO,
        paused: [PAUSED],
        running: API_WRITER,
        updatePossible: true,
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.statuses).toEqual([]);
    });

    test("does not continue", async () => {
      const world = setUp({
        ...WITH_ANSWER,
        settings: TWO,
        running: API_WRITER,
        updatePossible: true,
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.continuations).toEqual([]);
    });

    test("does not revise", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        settings: TWO,
        running: API_WRITER,
        updatePossible: true,
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.revisions).toEqual([]);
    });

    test("does not reserve while a run goes", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        automaticUpdate: true,
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.automaticUpdates.asked).toBe(0);
    });

    test("reserves the update once the last run ended", async () => {
      const world = setUp({
        settings: TWO,
        candidates: [API_TODO],
        automaticUpdate: true,
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ idle: "held" });
    });

    test("fills the second slot when no update could be reserved", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        candidates: [API_TODO],
        updatePossible: false,
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-b" });
    });
  });

  describe("the reason that the factory gives while a run goes", () => {
    test("is busy instead of the reason of the round", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        ghLoggedIn: false,
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ idle: "busy" });
    });

    test("is busy instead of the usage threshold", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        rateLimit: HIGH_USAGE,
        candidates: [API_TODO],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ idle: "busy" });
    });

    test("is busy instead of nothing to start", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        candidates: [],
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ idle: "busy" });
    });

    test("is auto run off when it is off and nobody asked for work", async () => {
      const world = setUp({
        settings: { ...TWO, autoRun: false },
        running: WEB_WRITER,
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ idle: "auto_run_off" });
    });

    test("is auto run off instead of the reason of the round when it is off", async () => {
      const world = setUp({
        settings: { ...TWO, autoRun: false },
        running: WEB_WRITER,
        ghLoggedIn: false,
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ idle: "auto_run_off" });
    });

    test("is busy when it is off and a person asked for work that waits", async () => {
      const world = setUp({
        ...WITH_REQUEST,
        settings: { ...TWO, autoRun: false },
        running: WEB_WRITER,
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ idle: "busy" });
    });

    test("keeps the reason of the round when nothing goes", async () => {
      const world = setUp({
        settings: TWO,
        ghLoggedIn: false,
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ idle: "gh_not_logged_in" });
    });

    test("keeps held when the hold begins during the round", async () => {
      const hold = { active: false };
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        candidates: [API_TODO],
        githubIds: IDS,
        hold,
        onBranchCheck: () => {
          hold.active = true;
        },
      });

      expect(await world.startNext()).toEqual({ idle: "held" });
    });
  });

  describe("a wait for a result together with a run in the way", () => {
    const CHILDREN: readonly SplitChild[] = [
      {
        childId: "item-0",
        parentId: "parent",
        order: 1,
        dependsOn: [],
        criteria: [1],
      },
      {
        childId: "item-a",
        parentId: "parent",
        order: 2,
        dependsOn: [1],
        criteria: [2],
      },
    ];
    const WAITING_CHILD: Options = {
      settings: TWO,
      candidates: [WEB_TODO],
      splitChildren: CHILDREN,
      items: { "item-0": { status: "in_review" } },
      githubIds: IDS,
    };

    test("keeps the same reason while the run in the way comes and goes", async () => {
      const options: Options = { ...WAITING_CHILD };
      const world = setUp(options);
      const reasons: unknown[] = [];

      for (const run of [undefined, WEB_WRITER, undefined]) {
        delete options.running;
        if (run !== undefined) options.running = run;
        await world.startNext();
        reasons.push(world.blocks.reasonOf("item-a"));
      }

      expect(reasons).toEqual([
        "predecessor_unmerged",
        "predecessor_unmerged",
        "predecessor_unmerged",
      ]);
      expect(world.added).toEqual([]);
    });

    test("turns to the run in the way once the earlier child is merged", async () => {
      const options: Options = { ...WAITING_CHILD, running: WEB_WRITER };
      const world = setUp(options);
      await world.startNext();
      options.items = { "item-0": { status: "done" } };

      await world.startNext();

      expect(world.blocks.reasonOf("item-a")).toBe("repository_busy");
      expect(world.added).toEqual([]);
    });

    test("says that another setup is in progress over an old mark of a run in the way, even before the round ends", async () => {
      const during: unknown[] = [];
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        candidates: [
          candidate("item-w", 0, { kind: "setup", status: "running" }),
          candidate("item-a", 1, { kind: "setup" }),
          { ...REVIEW, position: 2 },
        ],
        // 後ろのレビューの CI を読む間に、画面が理由を読む。回の終わりには、重なりの印が別に外れる。
        get waitsForCi() {
          during.push(world.blocks.reasonOf("item-a"));
          return ["item-r"];
        },
        githubIds: IDS,
      });
      world.blocks.setWait("item-a", "repository_busy");

      await world.startNext();

      expect(during[0]).toBe("setup_in_progress");
      expect(world.blocks.reasonOf("item-a")).toBe("setup_in_progress");
      expect(world.added).toEqual([]);
    });
  });

  describe("the marks of a wait for a result while the slots are full", () => {
    const SETUP = candidate("item-s", 2, { kind: "setup" });
    const FULL: Options = {
      running: API_WRITER,
      candidates: [REVIEW, WEB_TODO, SETUP],
      githubIds: IDS,
    };
    const CHILD: SplitChild = {
      childId: "item-a",
      parentId: "parent",
      order: 2,
      dependsOn: [1],
      criteria: [2],
    };
    const EARLIER: SplitChild = {
      childId: "item-0",
      parentId: "parent",
      order: 1,
      dependsOn: [],
      criteria: [1],
    };

    // 3つのタスクに、前の回が付けた、結果を待つ印を付ける。
    function marked(options: Options) {
      const world = setUp(options);
      world.blocks.setWait("item-r", "ci_running");
      world.blocks.setWait("item-a", "predecessor_unmerged");
      world.blocks.set("item-s", {
        reason: "setup_in_progress",
        repository: "acme/web",
      });
      const reasons = () =>
        ["item-r", "item-a", "item-s"].map((id) => world.blocks.reasonOf(id));
      return { ...world, reasons };
    }

    const ALL = [
      "ci_running",
      "predecessor_unmerged",
      "setup_in_progress",
    ] as const;

    test("are taken off once what they wait for is over", async () => {
      const world = marked(FULL);

      expect(await world.startNext()).toEqual({ idle: "busy" });

      expect(world.reasons()).toEqual([undefined, undefined, undefined]);
    });

    test("stay while what they wait for goes on", async () => {
      const world = marked({
        ...FULL,
        candidates: [
          REVIEW,
          WEB_TODO,
          SETUP,
          candidate("item-t", 3, { kind: "setup", status: "in_review" }),
        ],
        waitsForCi: ["item-r"],
        splitChildren: [EARLIER, CHILD],
        items: { "item-0": { status: "in_review" } },
      });

      await world.startNext();

      expect(world.reasons()).toEqual([...ALL]);
    });

    test("leave the other marks as they are", async () => {
      const world = setUp(FULL);
      world.blocks.set("item-a", {
        reason: "missing_config",
        repository: "acme/web",
      });
      world.blocks.setWait("item-a", "predecessor_unmerged");
      world.blocks.set("item-s", {
        reason: "config_present",
        repository: "acme/web",
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-a")).toBe("missing_config");
      expect(world.blocks.reasonOf("item-s")).toBe("config_present");
    });

    // 3つのタスクが、CI、前のサブタスクのマージ、先に進んでいる初期設定を、それぞれ待っている。印は、まだない。
    const WAITING: Options = {
      ...FULL,
      candidates: [
        REVIEW,
        WEB_TODO,
        SETUP,
        candidate("item-t", 3, { kind: "setup", status: "in_review" }),
      ],
      waitsForCi: ["item-r"],
      splitChildren: [EARLIER, CHILD],
      items: { "item-0": { status: "in_review" } },
    };

    const { running: _running, ...FREE } = WAITING;

    test.each<[string, Options, IdleReason]>([
      ["the slots are full", WAITING, "busy"],
      [
        "Claude is not logged in",
        { ...FREE, login: { loggedIn: false, expiresAt: null } },
        "not_logged_in",
      ],
    ])(
      "are added to the items that wait while %s",
      async (_case, options, idle) => {
        const world = setUp(options);

        expect(await world.startNext()).toEqual({ idle });

        expect(
          ["item-r", "item-a", "item-s"].map((id) => world.blocks.reasonOf(id)),
        ).toEqual([...ALL]);
      },
    );

    test.each([
      ["auto-run is off", { settings: { autoRun: false } }],
      ["the factory holds new work", { hold: { active: true } }],
    ])("are not added while %s", async (_case, options) => {
      const world = setUp({ ...WAITING, ...options });

      await world.startNext();

      expect(world.blocks.list()).toEqual([]);
      expect(world.ciWaits).toEqual([]);
    });

    test("are not added to an item whose start time has not come", async () => {
      const world = setUp({
        ...FULL,
        candidates: [
          { ...REVIEW, startAfter: new Date(NOW.getTime() + 60_000) },
        ],
        waitsForCi: ["item-r"],
      });

      await world.startNext();

      expect(world.blocks.reasonOf("item-r")).toBeUndefined();
      expect(world.ciWaits).toEqual([]);
    });

    test("replace the mark of a run in the way", async () => {
      const world = setUp(WAITING);
      for (const id of ["item-r", "item-a", "item-s"]) {
        world.blocks.setWait(id, "repository_busy");
      }

      await world.startNext();

      expect(
        ["item-r", "item-a", "item-s"].map((id) => world.blocks.reasonOf(id)),
      ).toEqual([...ALL]);
    });

    describe("of the limit of reported investigations", () => {
      const INVESTIGATION: Options = {
        ...FULL,
        candidates: [
          candidate("item-a", 0, {
            kind: "investigation",
            repository: "acme/web",
          }),
        ],
      };

      test("stays while the limit is reached", async () => {
        const world = setUp({
          ...INVESTIGATION,
          statusCounts: {
            reported: DEFAULT_FACTORY_SETTINGS.reportedInvestigationLimit,
          },
        });
        world.blocks.setWait("item-a", "investigation_backlog");

        await world.startNext();

        expect(world.blocks.reasonOf("item-a")).toBe("investigation_backlog");
      });

      test("is taken off once a place is free", async () => {
        const world = setUp(INVESTIGATION);
        world.blocks.setWait("item-a", "investigation_backlog");

        await world.startNext();

        expect(world.blocks.reasonOf("item-a")).toBeUndefined();
      });
    });

    test("are added below the item that the round starts, after its run has begun", async () => {
      const begunAtRead: number[] = [];
      let begun = 0;
      const world = setUp({
        candidates: [ITEM_A, candidate("item-r", 1, { kind: "review" })],
        runWorkItem: async () => {
          begun += 1;
        },
        get waitsForCi() {
          begunAtRead.push(begun);
          return ["item-r"];
        },
      });

      expect(await world.startNext()).toEqual({ started: "item-a" });

      expect(world.blocks.reasonOf("item-r")).toBe("ci_running");
      expect(begunAtRead).toEqual([1]);
    });

    test("are not checked while auto-run is off", async () => {
      const world = marked({ ...FULL, settings: { autoRun: false } });

      await world.startNext();

      expect(world.reasons()).toEqual([...ALL]);
      expect(world.ciWaits).toEqual([]);
    });

    test("are not checked while the factory holds new work", async () => {
      const world = marked({ ...FULL, hold: { active: true } });

      expect(await world.startNext()).toEqual({ idle: "held" });

      expect(world.reasons()).toEqual([...ALL]);
      expect(world.ciWaits).toEqual([]);
    });

    test("stay as they are once a hold begins while the CI is read", async () => {
      const hold = { active: false };
      const world = marked({
        ...FULL,
        hold,
        // CI を読んでいる間に、止める頼みが来る。
        get waitsForCi() {
          hold.active = true;
          return [];
        },
      });

      await world.startNext();

      expect(world.reasons()).toEqual([...ALL]);
    });

    test("are not added for an earlier child that is merged while the CI is read", async () => {
      const options: Options = {
        ...WAITING,
        // CI を読んでいる間に、前のサブタスクの PR がマージされる。
        get waitsForCi() {
          options.items = { "item-0": { status: "done" } };
          return ["item-r"];
        },
      };
      const world = setUp(options);

      await world.startNext();

      expect(world.blocks.reasonOf("item-r")).toBe("ci_running");
      expect(world.blocks.reasonOf("item-a")).toBeUndefined();
    });

    test.each(["running", "paused"] as const)(
      "are neither added to nor taken off an item that is %s, and its CI is not read",
      async (status) => {
        const world = setUp({
          ...WAITING,
          candidates: [
            { ...REVIEW, status },
            { ...WEB_TODO, status },
          ],
          waitsForCi: [],
        });
        world.blocks.setWait("item-r", "ci_running");

        await world.startNext();

        expect(world.ciWaits).toEqual([]);
        expect(world.blocks.reasonOf("item-r")).toBe("ci_running");
        expect(world.blocks.reasonOf("item-a")).toBeUndefined();
      },
    );
  });

  describe("the marks of a wait for the runs in the way", () => {
    test("is taken off a paused item whose request to resume went away", async () => {
      const options: Options = {
        settings: TWO,
        paused: [REQUESTED_PAUSE],
        running: WEB_WRITER,
        candidates: [PAUSED_ITEM],
        githubIds: IDS,
      };
      const world = setUp(options);
      await world.startNext();
      delete options.running;
      options.paused = [{ ...REQUESTED_PAUSE, resumeRequestedAt: null }];

      await world.startNext();

      expect(world.blocks.reasonOf("item-p")).toBeUndefined();
    });

    test("is taken off a work item when the round ends at a gate", async () => {
      const options: Options = {
        settings: TWO,
        running: WEB_WRITER,
        candidates: [WEB_TODO],
        githubIds: IDS,
      };
      const world = setUp(options);
      await world.startNext();
      delete options.running;
      options.settings = { ...TWO, autoRun: false };

      await world.startNext();

      expect(world.blocks.reasonOf("item-a")).toBeUndefined();
    });

    test("is taken off a queued request that the finding switch turned off", async () => {
      const automated: ChangeRequest = {
        ...REQUEST,
        entries: [
          {
            id: "entry-f",
            kind: "review_finding",
            github: null,
            finding: {
              reviewRunId: "run-review",
              index: 0,
              reviewedHeadSha: SHA,
              label: "imo",
              depth: null,
              path: "src/a.ts",
              line: 3,
              title: "Reads twice",
            },
            body: "The second read can be stale.",
            reply: null,
          },
        ],
      };
      const options: Options = {
        ...WITH_REQUEST,
        requests: [automated],
        settings: TWO,
        running: WEB_WRITER,
        githubIds: IDS,
      };
      const world = setUp(options);
      await world.startNext();
      options.settings = { ...TWO, reviewFindingFix: false };

      await world.startNext();

      expect(world.blocks.reasonOf("item-q")).toBeUndefined();
    });

    test("is taken off a work item that the full backlog skips", async () => {
      const options: Options = {
        settings: TWO,
        running: WEB_WRITER,
        candidates: [WEB_TODO, candidate("item-v", 1, { kind: "review" })],
        waitsForCi: ["item-v"],
        githubIds: IDS,
      };
      const world = setUp(options);
      await world.startNext();
      options.inReview = 3;

      await world.startNext();

      expect(world.blocks.reasonOf("item-a")).toBeUndefined();
    });

    test("is taken off a work item when the slots are full", async () => {
      const options: Options = {
        settings: TWO,
        running: WEB_WRITER,
        candidates: [WEB_TODO],
        githubIds: IDS,
      };
      const world = setUp(options);
      await world.startNext();
      options.running = API_WRITER;
      options.alsoRunning = [running("y", { repository: "acme/api" })];

      await world.startNext();

      expect(world.blocks.reasonOf("item-a")).toBeUndefined();
    });

    test("is taken off a work item when an update holds the round", async () => {
      const options: Options = {
        settings: TWO,
        running: WEB_WRITER,
        candidates: [WEB_TODO],
        githubIds: IDS,
      };
      const world = setUp(options);
      await world.startNext();
      world.hold.active = true;

      await world.startNext();

      expect(world.blocks.reasonOf("item-a")).toBeUndefined();
    });

    test("stays on a work item that the occupancy still holds back", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        candidates: [WEB_TODO],
        githubIds: IDS,
      });
      await world.startNext();

      await world.startNext();

      expect(world.blocks.reasonOf("item-a")).toBe("repository_busy");
    });
  });

  describe("the check right before the run is added", () => {
    test("holds a review back when a fix of its pull request arrives during the GitHub check", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        candidates: [REVIEW],
        pullRequests: SEVEN,
        origins: [ORIGIN],
        requestsAfterBranchCheck: [REQUEST],
        items: { "item-q": { status: "in_review" } },
        githubIds: IDS,
      });

      await world.startNext();

      expect(world.added).toEqual([]);
    });

    test("starts the review when the fix that arrived is of another pull request", async () => {
      const world = setUp({
        settings: TWO,
        running: WEB_WRITER,
        candidates: [REVIEW],
        pullRequests: { "item-r": { ...TARGET_SEVEN, number: 8 } },
        origins: [ORIGIN],
        requestsAfterBranchCheck: [REQUEST],
        items: { "item-q": { status: "in_review" } },
        githubIds: IDS,
      });

      expect(await world.startNext()).toEqual({ started: "item-r" });
    });
  });

  describe("the reads of the runs that take a slot", () => {
    test("do not grow with the number of work items that wait", async () => {
      const few = setUp({
        settings: TWO,
        running: WEB_WRITER,
        candidates: [WEB_TODO],
        githubIds: IDS,
      });
      const many = setUp({
        settings: TWO,
        running: WEB_WRITER,
        candidates: [
          WEB_TODO,
          candidate("item-a2", 1),
          candidate("item-a3", 2),
          candidate("item-a4", 3),
        ],
        githubIds: IDS,
      });
      await few.startNext();
      await many.startNext();

      expect(many.reads.listRunning).toBe(few.reads.listRunning);
    });
  });
});
