import { CHANGED_BEFORE_START_DETAIL } from "@/server/application/aborted-runs";
import type { CheckRegisteredConfigs } from "@/server/application/check-registered-configs";
import type { CheckRegisteredExtensions } from "@/server/application/check-registered-extensions";
import type {
  CheckRepository,
  RepositoryCheckOutcome,
} from "@/server/application/check-repository";
import type { DockerCheck } from "@/server/application/docker-check";
import type { DockerUse } from "@/server/application/docker-use";
import {
  extensionStartOf,
  refreshExtensionMarks,
} from "@/server/application/extension-marks";
import type { FactoryHold } from "@/server/application/factory-hold";
import {
  factoryStopsOf,
  gateStopOf,
  usageStopOf,
} from "@/server/application/factory-stops";
import { findingSwitchOf } from "@/server/application/finding-fix-hold";
import type { FindingFixHolds } from "@/server/application/finding-fix-holds";
import { firstFreeBranch } from "@/server/application/free-branch";
import { CountedFailure } from "@/server/application/loggable-error";
import {
  applyOccupancyMarks,
  blockedPullRequests,
  dockerIsClaimed,
  dropStaleOccupancyMarks,
  occupancyWaitOf,
  type PlacedWork,
  startableWork,
} from "@/server/application/occupancy-waits";
import {
  describeRun,
  listOccupiedRuns,
  listOccupyingRuns,
  pullRequestOf,
} from "@/server/application/occupied-runs";
import {
  autoResumeReadyAtMs,
  countGateReviews,
  livePausedRuns,
} from "@/server/application/paused-runs";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { Clock } from "@/server/application/ports/clock";
import type { CodexLogin } from "@/server/application/ports/codex-login";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import type { GhLogin } from "@/server/application/ports/gh-login";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { GithubRepositories } from "@/server/application/ports/github-repositories";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { InputRequestRepository } from "@/server/application/ports/input-request-repository";
import type { LeakScanner } from "@/server/application/ports/leak-scanner";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { PullRequestIntakeStore } from "@/server/application/ports/pull-request-intake-store";
import type {
  PausedRun,
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { RunSandboxRecords } from "@/server/application/ports/run-sandbox-records";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { WorkItemSplitRepository } from "@/server/application/ports/work-item-split-repository";
import type {
  ExtensionRound,
  ProductExtensionChecks,
} from "@/server/application/product-extension-checks";
import {
  BLOCKED_RECHECK_MS,
  type ConfigRound,
  type RepositoryConfigs,
} from "@/server/application/repository-configs";
import type { ReviewCiWait } from "@/server/application/review-ci-wait";
import {
  isHeldByReview,
  type QueuedReviewHold,
} from "@/server/application/review-resolution-hold";
import type { RouteWorkItemPatterns } from "@/server/application/route-work-item-patterns";
import type { RunControl } from "@/server/application/run-control";
import {
  checkPushNameRepository,
  productRepositories,
  runRepositoryTarget,
} from "@/server/application/run-repository-target";
import type { RunWorkItem } from "@/server/application/run-work-item";
import {
  type AccessBlock,
  startBlockKind,
  type StartBlocks,
} from "@/server/application/start-blocks";
import {
  automatedWorkIdle,
  automaticStartRoute,
  humanWorkRoute,
  idleWhileRunning,
  loginIdle,
  type usageIdle,
} from "@/server/application/start-conditions";
import {
  ghFailureIdleReason,
  type StartIdleReason,
  type StartNextResult,
  type StartState,
} from "@/server/application/start-state";
import type { UpdateRun } from "@/server/application/update-run";
import {
  type ChangeRequest,
  everyEntryAnswers,
  isFindingOnly,
  someEntryAnswers,
} from "@/server/domain/change-request";
import type { FactorySettings } from "@/server/domain/factory-settings";
import { patternOf } from "@/server/domain/flow-pattern";
import type { GhFailure } from "@/server/domain/gh-failure";
import type { InputRequest } from "@/server/domain/input-request";
import { choosesCodex } from "@/server/domain/launch-purpose";
import {
  nextWorkItem,
  resumeOrder,
  type StartCandidate,
} from "@/server/domain/next-work-item";
import { needsPatternJudgement } from "@/server/domain/pattern-routing";
import type { ProductExtension } from "@/server/domain/product";
import {
  isSameRepository,
  ownerOfRepository,
  type RepositoryOwner,
} from "@/server/domain/repository-identity";
import {
  branchName,
  latestImplementationRun,
  workTreeOwnerId,
} from "@/server/domain/run";
import {
  placementBlock,
  type PlacementCandidate,
} from "@/server/domain/run-occupancy";
import { waitsForStartAfter } from "@/server/domain/start-after";
import {
  flowOf,
  followsPullRequest,
  isSetupKind,
  keepsRecording,
  kindsOfFlow,
  leavesResultText,
  setsUpDocker,
  type WorkItem,
  type WorkItemStatus,
  writesPullRequest,
} from "@/server/domain/work-item";
import { effectiveRepository } from "@/server/domain/work-item-repository-choice";
import { predecessorsMerged } from "@/server/domain/work-item-split";

export type StartNextWorkItem = () => Promise<StartNextResult>;

type StartNextDeps = {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly runs: Pick<
    RunRepository,
    | "listRunning"
    | "findById"
    | "listPaused"
    | "listInReview"
    | "listByWorkItem"
    | "countByWorkItem"
    | "add"
    | "update"
  >;
  /** 分けたサブタスクの親と、兄弟のサブタスクを読む。前のサブタスクのマージを待つかを決める(`predecessorsMerged`)。 */
  readonly splits: Pick<
    WorkItemSplitRepository,
    "findParentOf" | "listChildStates"
  >;
  readonly workItems: Pick<
    WorkItemRepository,
    | "listStartCandidates"
    | "findById"
    | "setStatus"
    | "startRevision"
    | "startContinuation"
    | "countOpenPullRequests"
    | "countByStatus"
  >;
  /** 並んでいる修正依頼。実行を始めていない、取り下げていない依頼を読む。 */
  readonly changeRequests: Pick<ChangeRequestRepository, "listQueued">;
  /** 入力待ちの止まり。答えた後の止まりを読み、答えを待っている止まりを数える。 */
  readonly inputRequests: Pick<
    InputRequestRepository,
    "listAnswered" | "countUnanswered"
  >;
  readonly products: Pick<ProductRepository, "list" | "findById">;
  /** レビューのタスクが読む PR。重なりを決めるときに使う。 */
  readonly pullRequests: Pick<PullRequestIntakeStore, "findByWorkItem">;
  /** 実行を閉じ込める VM を使うかの答え方。重なりを決めるときに使う。 */
  readonly usesDocker: DockerUse;
  /** VM を使う準備の確かめ。VM を使う作業があるときだけ、確かめ直す。 */
  readonly docker: Pick<DockerCheck, "refresh" | "problem" | "dismiss">;
  /** もう作ってある VM の大きさの読み口。重なりを決めるときに使う。 */
  readonly sandboxes: Pick<RunSandboxRecords, "sharedByOf">;
  readonly status: Pick<FactoryStatus, "login" | "lastRateLimit">;
  readonly git: Pick<GitWorkspace, "branchTaken">;
  /** PR の作成と push に使う、利用者の gh のログイン。 */
  readonly ghLogin: GhLogin;
  /** codex のモデルを選んでいるときだけ確かめる、codex のログイン。 */
  readonly codexLogin: Pick<CodexLogin, "check">;
  /** push の前の走査に使う betterleaks。着手と再開の前に、起動できるかを確かめる。 */
  readonly leakScanner: Pick<LeakScanner, "available">;
  /** 使うリポジトリを、GitHub で確かめる。`.afktory/config.json` を読む前と、再開の前に使う。 */
  readonly checkRepository: CheckRepository;
  /** 再開の前に、実行が動き始めたときの名前が、今どのリポジトリを指すかを引く。 */
  readonly github: Pick<GithubRepositories, "findByName">;
  /** 設定のファイルの確かめの記憶。確かめの回ごとに `beginRound` し、同じ回では同じリポジトリを1回だけ取り込む。 */
  readonly configs: Pick<RepositoryConfigs, "beginRound">;
  /** 登録した全リポジトリの設定のファイルの確かめ。`configs` と同じ回を渡す。 */
  readonly checkConfigs: CheckRegisteredConfigs;
  /** 拡張リポジトリの確かめの記憶。確かめの回ごとに `beginRound` し、同じ回では同じ拡張リポジトリを1回だけ取り込む。 */
  readonly extensionChecks: Pick<ProductExtensionChecks, "beginRound">;
  /** 生きているプロダクトが結んだ全拡張リポジトリの確かめ。`extensionChecks` と同じ回を渡す。 */
  readonly checkExtensions: CheckRegisteredExtensions;
  readonly blocks: StartBlocks;
  /** レビューのタスクが、PR の CI の終わりを待つかを決める。待つ間は、着手しない。 */
  readonly reviewCiWait: ReviewCiWait;
  /** パターンの判断の途中のタスクを引く。印を書いた後でも、選びを書くまでは着手しない。 */
  readonly patternJudging: Pick<RouteWorkItemPatterns, "isJudging">;
  /** 並んでいる指摘だけの依頼の、ラベルの確かめの結果。確かめていないか、ラベルがない依頼は、始めない。 */
  readonly findingHolds: Pick<FindingFixHolds, "labelOf">;
  /** ファクトリーが並べた衝突の解消か CI の修正だけの依頼を、PR のレビューのために待たせるか。並べるときの確かめと同じものを渡す。 */
  readonly reviewHold: QueuedReviewHold;
  /**
   * 新しい作業の開始を止めているか。更新の準備のために、短い間だけ止める(`FactoryHold`)。
   * 止めている間は、自動の着手も、再開も、人が頼んだ作業も始めない。進行中の実行には触れない。
   */
  readonly hold: Pick<FactoryHold, "active">;
  /**
   * 自動の更新。実行が動いていない合間に、新しい作業より先に予約する。
   * 予約したら、新しい作業の開始を止めた(`hold`)ので、この回は何も始めない。
   * 実行が動いている間は、予約できる間(`canReserveAutomatic`)、新しい作業を始めない。合間をつくって、予約するため。
   */
  readonly update: Pick<UpdateRun, "reserveAutomatic" | "canReserveAutomatic">;
  /** 確かめの結果の記録先。画面が、着手しない理由を出すために読む。 */
  readonly state: Pick<StartState, "record">;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly runWorkItem: RunWorkItem;
  /** 止めた流れが、まだ動いていないかを見る。止めた流れも枠を使っているとみなし、その worktree を、次の流れが使わないようにするため。 */
  readonly control: Pick<RunControl, "activeRunIds">;
  /** 着手した実行が終わった後に呼ぶ。失敗で終わったときも呼ぶ。続けて次の着手を確かめるため。 */
  readonly onRunSettled: () => void;
  /** 着手を止めない失敗を記録する。待たずに始めた実行が投げた例外と、複製を最新にできなかったリポジトリ。 */
  readonly onError: (error: unknown) => void;
};

/** リポジトリが決まった、着手の候補。プロダクトは、効いている値ではなく生の値。リポジトリが決まるのは、プロダクトがあるときだけである。 */
type ReadyCandidate = StartCandidate & {
  readonly productId: string;
  readonly repository: string;
  /** ファクトリーによるパターンの判断を、まだ待っているか。待っているタスクは、着手しない。 */
  readonly awaitsPatternJudgement: boolean;
};

/**
 * GitHub で確かめるリポジトリと、印を付けるタスク。
 *
 */
type AccessTarget = {
  readonly workItemId: string;
  readonly productId: string | null;
  readonly repository: string;
};

/**
 * リポジトリを確かめた答え。`denied` は、付ける印を持つ。
 *
 * `allowed` と `failed` は、リポジトリの確かめ(`checkRepository`)の答えと同じ形。
 */
type TargetCheck =
  | Exclude<RepositoryCheckOutcome, { readonly kind: "denied" }>
  | { readonly kind: "denied"; readonly block: AccessBlock };

/** 同じ回で使い回す確かめの答えと、問い合わせたときのタスク。使ってはいけない答えなら、そのタスクに印を付けてある。 */
type RoundCheck = {
  readonly checked: TargetCheck;
  readonly workItemId: string;
};

/** 確かめの答えを、着手の流れの言葉にしたもの。`go` の `repository` は今の正式な名前で、`githubId` はその ID。 */
type AccessResult =
  | {
      readonly kind: "go";
      readonly repository: string;
      readonly githubId: string | null;
    }
  | { readonly kind: "blocked" }
  | { readonly kind: "failed"; readonly failure: GhFailure };

const BLOCKED: AccessResult = { kind: "blocked" };

// 確かめの答えと時刻を覚える鍵。プロダクトごとに分ける。
// 2つのプロダクトの行は、同じ名前でも、別の GitHub の ID を持ちうる(片方が古い名前のまま残ったときなど)。
function checkKey(target: AccessTarget): string {
  return `${target.productId ?? ""} ${target.repository}`;
}

// この回にどのみち確かめるリポジトリがないことを表す。再開の確かめで使う。
const NO_REPOSITORIES: ReadonlySet<string> = new Set();

// 着手の確かめをまたいで覚えておく、リポジトリごとの時刻(ミリ秒)と結果。サーバーを起こし直すと消える。
type Memory = {
  readonly ghLoggedIn: () => Promise<boolean>;
  /**
   * 自動進行が切れている回の、設定のファイルの読み出しの前に使う、gh のログインの答え。
   * 通らなかった答えも `GH_LOGIN_CACHE_MS` の間使い回す。着手しない回に、15秒ごとに gh を動かさないため。
   */
  readonly sweepGhLoggedIn: () => Promise<boolean>;
  readonly codexLoggedIn: () => Promise<boolean>;
  readonly leakScannerAvailable: () => Promise<boolean>;
  /** 最後に、リポジトリを GitHub で確かめた時刻。覚えた結果を使ったときも記録する。鍵は `checkKey`。 */
  readonly checkedAt: Map<string, number>;
  /** 最後に、リポジトリを確かめられなかったことを知らせた時刻。確かめられると消す。 */
  readonly checkReportedAt: Map<string, number>;
  /**
   * この回に、枠を使っている実行との重なりだけで始められないと確かめたタスク。回の始めに空にする。
   * 回の終わりに、ここにないタスクの重なりの印を外す(`dropStaleOccupancyMarks`)。
   */
  readonly occupancyMarked: Set<string>;
  /** この回に取り込めなくて、着手しなかったタスクの ID。回の始めに空にする。 */
  readonly unsyncedMarked: Set<string>;
  /**
   * この回に、VM を使う準備を確かめたか。回の始めに偽にする。
   * 道具が答えないと、1度の確かめに約10秒かかるので、1つの回では1度だけ確かめる(`refreshDocker`)。
   */
  readonly docker: { checked: boolean };
};

// gh にログインしている答えを使い回す長さ。15秒ごとの確かめのたびに、gh を動かさないため。
const GH_LOGIN_CACHE_MS = 5 * 60 * 1000;

// codex にログインしている答えを使い回す長さ。15秒ごとの確かめのたびに、codex を動かさないため。
const CODEX_LOGIN_CACHE_MS = 5 * 60 * 1000;

// betterleaks を起動できた答えを使い回す長さ。15秒ごとの確かめのたびに、betterleaks を動かさないため。
const LEAK_SCANNER_CACHE_MS = 5 * 60 * 1000;

/**
 * 次のタスクに着手するユースケースを作る。
 *
 * ファクトリー全体の門(自動進行の設定、進行中の実行、claude のログイン、codex のログイン、gh のログイン、betterleaks の起動)を確かめ、当たれば何もしない。
 * codex のログインは、設定が codex のモデルを選んでいるときだけ確かめる。
 * 門を通ったら、登録した全リポジトリの設定のファイルを確かめる(`checkConfigs`)。ファイルを読むだけなので、確認待ちと利用の上限より前に行う。
 * 自動進行が切れていれば、門で止まる。ただし、枠が空いていて gh にログインしていれば、設定のファイルだけは読む。画面の行が「設定のファイルがありません」と言うために要る。
 * 続けて、再開、入力待ちの続き、並んでいる修正依頼、タスクの着手の順に、1つだけ始める。
 * 修正依頼と入力待ちの続きは、人が頼んだ作業なので、再開と同じ扱いにする。自動進行が切れていても始め、PR の確認待ちの上限と新しく着手しない使用率では控えない。
 * 入力待ちの続きは、人が補足を渡して「続ける」を押した止まり(`listAnswered`)を、答えた順に、止まった実行の作業のフォルダで始める。
 * 止まった実行が、タスクの PR を作る側の最新の実行でなければ、始めない。タスクが入力待ちでなくなったか、答えが消えたときも、始めない。
 * 始める前に、再開と同じく、タスクが使うリポジトリと、実行の名前を、GitHub で確かめる。使ってはいけなければ、印を付けて始めない。印は、続きを待つ間も残す。
 * 枠が全部使われているとき、ログインがないとき、利用の上限に達しているときは、再開と同じく控える。
 * ファクトリーが並べた衝突の解消か CI の修正だけの依頼は、PR のレビューの指摘の扱いが決まるまで始めない(`reviewHold`)。
 * 修正依頼で始めるときも、再開と同じく、タスクが使うリポジトリを GitHub で確かめる。
 * 依頼を出した後に PR が替わった(閉じて、やり直した)依頼と、確認待ちでなくなったタスクの依頼は、始めない。
 * 修正の実行の行を足すことと、依頼が実行を指すことと、タスクを確認待ちから進行中にすることは、1つのトランザクションで行う。
 * タスクの着手は、確認待ちの件数、利用の上限、利用の枠ごとの使用率の順に確かめ、当たれば着手しない。
 * 調査とレビューのタスクは、PR の確認待ちの上限の外にある。PR を作らないので、上限に達していても着手し、上限にも数えない。
 * 調査には、確認待ちの調査の数の上限がある(設定の `reportedInvestigationLimit`)。達していれば、調査には着手せず、印(`investigation_backlog`)を付ける。数えるのは、確認待ちの調査だけである。レビューのタスクは数えず、ほかの種別には効かない。
 * 設計で分けたサブタスクは、ブロック元のサブタスクがすべてマージ後の CI 待ちか完了になるまで着手せず、印(`predecessor_unmerged`)を付ける(`predecessorsMerged`)。ごみ箱の前のサブタスクも、マージされていないとみなす。完全に消した前のサブタスクは、待たない。
 * 調査とレビューは、設定のファイルを求めない。初期設定より前にも着手できる。
 * レビューには、PR の先頭のコミットの CI が終わっていなければ着手しない、待ちがある(`reviewCiWait`)。待つ間は、印(`ci_running`)を付け、次の候補へ進む。チェックがないか、読めないか、待つ上限が過ぎたときは、待たない。
 * gh と codex のログインと betterleaks の起動は、通った答えだけを5分間使い回す。通らなかった答えは、次の回にすぐ確かめ直す。
 * 候補は、並び順の上から、リポジトリが決まった着手待ちのタスクを選ぶ。
 * ファクトリーによるパターンの判断を待つタスク(`needsPatternJudgement`)と、判断の途中のタスク(`patternJudging`)は、選ばない。ほかの候補は、そのまま着手する。
 * 開始日時がまだ来ていないタスクは、候補に入れない(`waitsForStartAfter`)。後ろのタスクは、そのまま着手する。来た後の回から、並び順のとおりに着手する。
 * 判断を試みた印のあるタスクと、パターンを選んだタスクは、今までどおり着手する。判断の失敗で、タスクを止め続けないため。
 * 着手する直前にも、タスクを読み直して同じことを確かめる。この確かめを通るのは、着手待ちのタスクを始めるときだけである。人が頼んだ作業(再開、入力待ちの続き、修正依頼)は、着手待ちのタスクではないので、パターンの判断には止められない。
 * 選んだタスクのリポジトリは、設定のファイルを読む前に、GitHub で確かめる(`checkRepository`)。
 * 同じ回の中では、リポジトリごとに1回だけ確かめる。
 * 使ってはいけなければ、理由の印を付けて次の候補へ進む。名前が変わっていれば、新しい名前で進める。
 * 再開の前も同じく確かめ、使ってはいけなければ、再開せずに印を付ける。
 * gh で問い合わせられなければ、印を付けずに、その回の着手を見送る。
 * 着手できない印のあるタスクのリポジトリは、確かめてから3分の間、確かめ直さない。
 * 再開の前にも、タスクが今使うリポジトリを確かめる。決まらなければ、実行が使うリポジトリを確かめる。使ってはいけなければ、再開せずに印を付ける。
 * 選んだタスクのリポジトリの `.afktory/config.json` は、ない、壊れている(JSON でないか形が合わない)、あるの3つに分ける。
 * ないか壊れていれば、それぞれの印(`missing_config`、`invalid_config`)を付けて次の候補へ進む。壊れている印は、形が合わない場所を持つ。
 * 設定のファイルの確かめと、その間隔は `repository-configs.ts` が受け持つ。
 * 設定のファイルの後に、プロダクトが結んだ拡張リポジトリを確かめる(`hasExtension`)。
 * 拡張リポジトリは、着手のたびに、GitHub の ID で使ってよいかを確かめる。確かめた答えは、使ってよければ10分間使い回す。
 * 使ってはいけなければ `extension_denied`、取り込めなければ `extension_unavailable`、中身が読めないか形に合わなければ `extension_invalid` の印を付けて、次の候補へ進む。確かめている間に外されたか、別のものへ結び直されていたら、印は付けない。
 * GitHub に問い合わせられなければ、印を付けずに、その回の着手を見送る。
 * 名前が変わっていれば、今の名前を保存先に書き戻し、実行には今の名前を写す。
 * 確かめと間隔は `product-extension-checks.ts` が受け持つ。結んだ全拡張リポジトリも、設定のファイルと同じ回に確かめる(`checkExtensions`)。
 * 着手では、確かめた拡張リポジトリを、実行に写す。確かめた後に結び直されていたら、そのタスクには着手しない。
 * 着手では、ブランチを選び、実行を足し、タスクを進行中にして、実行を待たずに始める。実行の終わりは、実行自身が記録する。
 * 実行が終わったら(失敗でも)、`onRunSettled` を呼ぶ。
 * ブランチは、複製のローカルにも origin にもない名前にする。ぶつかる名前は、次の接尾辞へ進む。
 * 選ぶ間に、タスクのリポジトリや種別が変わっていれば、そのタスクには着手しない。
 * 「再開」を押された一時停止の実行を、押した順に、着手待ちのどのタスクよりも先に再開する。
 * 再開は、自動進行が切れていても行い、PR の確認待ちの上限と新しく着手しない使用率では控えない。
 * 再開しても、自動進行は入れない。
 * 利用の上限で一時停止した実行は、自動進行が入っていれば、解除の時刻を過ぎた後に再開する。
 * CI のファイルの変更で止めた実行は、ファクトリーが再開を試さない。push を承認するか、中止するまで待つ。
 * 確かめの途中で「再開」を押されたら、着手待ちのタスクを始めず、その回で再開する。始められるタスクがなかったときも、その回で再開する。
 * 枠を使うのは、進行中の実行と、止めた後も流れが終わっていない実行である。数は設定(`parallelRuns`)で決める。
 * 枠が空いていても、同じリポジトリで PR を書く実行が上限(`parallelWrites`)に達しているときは、PR を書く実行を始めない(`repository_busy`)。
 * 同じ PR を、書く実行が別の実行(書く実行か、レビュー)と取り合うときも、始めない(`pull_request_busy`)。同じ worktree の持ち主の実行が動いているときも、始めない(`placementBlock`)。
 * VM を使う実行が上限(`parallelDockerRuns`)に達しているときは、VM を使う実行を始めない(`docker_busy`)。リポジトリは問わない。
 * VM を使う準備が足りないときも、VM を使う実行を始めない(`docker_not_ready`、`docker_login_missing`、`docker_github_login`)。確かめるのは、VM を使う作業があるときだけである。
 * 重なりで始められない作業は、飛ばして残りから選び、タスクに待ちの印(`repository_busy`、`pull_request_busy`、`docker_busy`)を付ける。重なりは、GitHub に問い合わせる前に決め、設定を読み直した後、始める直前に、もう一度決める。
 * ただし、着手待ちのタスクが、前のサブタスクのマージ、CI、先に進んでいる初期設定のどれかも待つときは、重なりではなく、そちらの印を付ける(`resultWaitOf`)。そのため、レビューの CI は、重なっていても読む。
 * この3つの印と、VM を使う準備の不足の印は、回の終わりに、着手待ちのすべてのタスクで今の待ちに揃える(`syncResultWaits`)。候補を選ばない回と、上のタスクを始めて、下のタスクを確かめなかった回のためである。
 * 人が頼んだ作業が、重なりで始められないときは、人が頼んだ作業に数えない。着手待ちのタスクを止めないため。
 * レビューは、同じ PR を直す作業が、重なりのせいで待っている間も、始めない。
 * 動いている実行がなければ、自動の更新を先に予約する。動いている間は、予約できる間(`canReserveAutomatic`)、何も始めず、合間をつくる。
 * 何かが動いている間は、着手しない理由に、自動進行の理由か、`busy` か、更新を待つ `update_pending` だけを出す(`idleWhileRunning`)。
 * 同時に呼ばれたら、1回の確かめの結果を分け合う。2件を始めず、同じ複製を重ねて fetch しないため。
 * 確かめの結果は、分け合った呼び出しの数によらず、1回だけ記録する。
 *
 * @param deps ports と、着手できない印の置き場、`main.ts` が渡す値。
 * @returns 着手したタスクの ID か、着手しなかった理由を返す関数。
 */
export function createStartNextWorkItem(
  deps: StartNextDeps,
): StartNextWorkItem {
  let inFlight: Promise<StartNextResult> | undefined;
  const ghLoggedIn = cachedPass(
    () => deps.ghLogin.check(),
    deps.clock,
    GH_LOGIN_CACHE_MS,
  );
  const memory: Memory = {
    ghLoggedIn,
    sweepGhLoggedIn: cachedFailure(
      () => ghLoggedIn(),
      deps.clock,
      GH_LOGIN_CACHE_MS,
    ),
    codexLoggedIn: cachedPass(
      async () => (await deps.codexLogin.check()) === "logged_in",
      deps.clock,
      CODEX_LOGIN_CACHE_MS,
    ),
    leakScannerAvailable: cachedPass(
      () => deps.leakScanner.available(),
      deps.clock,
      LEAK_SCANNER_CACHE_MS,
    ),
    checkedAt: new Map(),
    checkReportedAt: new Map(),
    occupancyMarked: new Set(),
    unsyncedMarked: new Set(),
    docker: { checked: false },
  };
  return () => {
    inFlight ??= startNext(deps, memory)
      .then((result) => {
        deps.state.record(result);
        return result;
      })
      .finally(() => {
        inFlight = undefined;
      });
    return inFlight;
  };
}

// 通った答えを `ms` の間だけ覚える。通らなかった答えは覚えず、次の回にすぐ確かめ直す。
function cachedPass(
  check: () => Promise<boolean>,
  clock: Clock,
  ms: number,
): () => Promise<boolean> {
  let passedUntil = 0;
  return async () => {
    if (clock.now().getTime() < passedUntil) return true;
    const passed = await check();
    if (passed) passedUntil = clock.now().getTime() + ms;
    return passed;
  };
}

// 通らなかった答えを `ms` の間だけ覚える。通った答えは、元の確かめが覚えているので、そのまま返す。
function cachedFailure(
  check: () => Promise<boolean>,
  clock: Clock,
  ms: number,
): () => Promise<boolean> {
  let failedUntil = 0;
  return async () => {
    if (clock.now().getTime() < failedUntil) return false;
    const passed = await check();
    if (!passed) failedUntil = clock.now().getTime() + ms;
    return passed;
  };
}

// 1回の着手の確かめ。回が終わるたびに、重なりの待ちの印と、リポジトリを取り込めない印を、この回に確かめたタスクだけにする。
// 門で終わった回(枠が全部使われている、自動進行が切れている、更新で止めている)も、投げた回も、同じである。
// 印は、今、その理由だけで始められないタスクにだけ残す。ほかの理由で待つタスクに、古い理由を出さないため。
// 結果を待つ印は、始めた回でも、始めなかった回でも、今の待ちに揃える(`syncResultWaits`)。止めている回(`held`)では、何も読まないので揃えない。
// 揃えるのは、始めると決めた作業を動かした後である。CI の読み出しで、その開始を遅らせないため。
async function startNext(
  deps: StartNextDeps,
  memory: Memory,
): Promise<StartNextResult> {
  memory.occupancyMarked.clear();
  memory.unsyncedMarked.clear();
  memory.docker.checked = false;
  try {
    const result = await decideNext(deps, memory);
    if (!("idle" in result && result.idle === "held")) {
      await syncResultWaits(deps, memory);
      // 確かめなかった回は、VM を使う作業が待っていない。前に見つけた不足は、もう直っているかもしれないので、言い続けない。
      if (!memory.docker.checked) deps.docker.dismiss();
    }
    return result;
  } finally {
    dropStaleOccupancyMarks(deps.blocks, memory.occupancyMarked);
    dropStaleUnsyncedMarks(deps.blocks, memory.unsyncedMarked);
  }
}

async function decideNext(
  deps: StartNextDeps,
  memory: Memory,
): Promise<StartNextResult> {
  // 止めている間は、何も読まず、何も始めない。複製の取り込みと GitHub への問い合わせも、控える。
  if (deps.hold.active()) return { idle: "held" };
  // 枠を使っている実行がなければ、合間なので、着手より先に、自動の更新を予約する。
  // 着手待ちのタスクが続くと、合間は、実行が終わってから次を始めるまでの間にしかない。見張りは、その間を捉えられない。
  // 動いている実行があるときは、予約しない。予約すると、人の操作で着手を頼んでも、更新が終わるまで断られる。
  // 同時に進める実行が2つ以上でも、枠を埋め続けると合間が来ない。予約できる間は、新しい作業を始めない(`startRound`)。
  // 自動進行が切れていても、予約する。自動の更新は、自動進行とは別の設定である。
  if (listOccupiedRuns(deps).length === 0 && deps.update.reserveAutomatic()) {
    return { idle: "held" };
  }
  // 準備の不足で始められない作業は、人が頼んだ作業に数えない。枠が全部使われているか、自動進行が切れていると、その回は、下の確かめまで進まない。
  // 先に確かめないと、不足が理由に出ず、人が準備を終えても、始まらないままになる。
  if (dockerAsked(deps, memory)) await refreshDocker(deps, memory);
  const settings = deps.settings.get();
  const paused = livePausedRuns(deps);
  const works = readyHumanWork(deps, memory, paused, settings);
  const result = await startRound(deps, memory, { settings, paused, works });
  // 何かが動いている間は、枠が全部使われているときと同じ理由だけを出す。
  // 同時に進める実行が2つ以上だと、枠が空いていて、この回が先まで進む。その回の別の理由(使用率、確認待ちの上限など)が、実行の途中に画面へ出ないようにするため。
  // 止めている理由(`held`)は、動いている実行とは関わらずに出す。
  if (
    "idle" in result &&
    result.idle !== "held" &&
    listOccupiedRuns(deps).length > 0
  ) {
    const updatePending = deps.update.canReserveAutomatic();
    return {
      idle: idleWhileRunning({
        autoRun: settings.autoRun,
        humanWork: works.some((work) => work.humanAsked),
        updatePending,
        // 更新を待たないときは、使わないので読まない。
        workWaiting:
          updatePending &&
          (works.length > 0 || readyCandidates(deps).length > 0),
      }),
    };
  }
  return result;
}

// 枠が空いているときだけ、新しい作業を始める。人が頼んだ作業を先に、続けて着手待ちのタスクを選ぶ。
async function startRound(
  deps: StartNextDeps,
  memory: Memory,
  start: {
    readonly settings: FactorySettings;
    readonly paused: readonly PausedRun[];
    readonly works: readonly HumanWork[];
  },
): Promise<StartNextResult> {
  const { settings, paused, works } = start;
  // 人が頼んだ作業。「再開」を押された実行と、補足を渡して続けると決めた入力待ちの止まりと、画面か CLI で打った中身を持つ、並んでいる修正依頼。
  // 打った中身を持たない依頼(GitHub のコメントだけ)は、人が今頼んだ作業ではないので、含めない。
  // 枠を使っている実行のせいで始められない作業は、人が頼んだ作業として数えない。着手待ちのタスクを止めないため。
  const asked = works.filter((work) => work.humanAsked);
  const human = startableWork(asked, "human_asked").length > 0;
  // ファクトリー全体の理由は、2回読む。ログインの確かめと設定の読み出しに時間がかかり、その間に利用の知らせが変わるため。
  const stops = () =>
    factoryStopsOf(deps, { humanWork: human, settings, paused });
  const gate = gateStopOf(stops()) ?? (await loginAndToolsIdle(deps, memory));
  if (gate !== undefined) {
    // 自動進行が切れていても、設定のファイルは読む。行が「設定のファイルがありません」と言えるのは、読んだ後だけであるため。
    if (gate === "auto_run_off") await readConfigsOnly(deps, memory);
    return { idle: gate };
  }
  // 設定のファイルの確かめは、ファイルを読むだけなので、確認待ちと利用の上限より前に行う。画面と追加のダイアログが、いつも読んだ結果を使えるようにするため。
  // タスクの着手も同じ回を使い、この回で取り込んだリポジトリを取り込み直さない。
  const configRound = deps.configs.beginRound();
  await deps.checkConfigs(configRound);
  // 拡張リポジトリも、同じ間隔で確かめる。設定の画面の行が、使ってはいけないこと、取り込めないこと、中身の誤りを言えるようにするため。
  const extensionRound = deps.extensionChecks.beginRound();
  await deps.checkExtensions(extensionRound);
  // 設定のファイルを読んだ後に確かめる。VM を使うかは、設定で決まるため。
  if (dockerAsked(deps, memory) || dockerToStart(deps)) {
    await refreshDocker(deps, memory);
  }
  const now = deps.clock.now();
  const rateLimit = deps.status.lastRateLimit();
  const usage = usageStopOf(stops());
  // 打った中身を持たない依頼は、自動進行が入っていて、使用率が上限の内のときだけ始める。人の作業と違い、2つとも守る。
  // 決め方は、ファクトリーの状態(人の出番)と同じ1つの関数(`automatedWorkIdle`)に置く。
  const revisions: RevisionScope =
    automatedWorkIdle({ rateLimit, settings, paused, now }) === undefined
      ? "all"
      : "human_asked";
  // PR の確認待ちの上限は、並んでいる依頼を数えない。PR は、すでに確認待ちの1件に数えているため。
  const humanRoute = humanWorkRoute({
    humanWork: human,
    automatedRevisionWaiting:
      !human &&
      revisions === "all" &&
      startableWork(readyHumanWork(deps, memory, paused, settings), "all")
        .length > 0,
    usage,
  });
  const round: StartRound = {
    settings,
    paused,
    usage,
    revisions,
    configRound,
    extensionRound,
  };
  switch (humanRoute.route) {
    case "human_work":
      return humanWorkOrIdle(deps, memory, settings, revisions);
    case "idle":
      return { idle: humanRoute.reason };
    case "automatic":
      return startAutomatic(deps, memory, round);
  }
}

/** 1回の着手の確かめで、門を通った後に、各段が共有する値。 */
type StartRound = {
  readonly settings: FactorySettings;
  readonly paused: readonly PausedRun[];
  readonly usage: ReturnType<typeof usageIdle>;
  readonly revisions: RevisionScope;
  readonly configRound: ConfigRound;
  readonly extensionRound: ExtensionRound;
};

// 人が頼んだ作業がないときに、着手待ちのタスクへ進むか、PR の確認待ちの上限と利用の理由で見送るかを決める。
// 修正の実行が動いている間も、PR は開いたまま、人の確認を待っている。確認待ちと同じく数える。
// 人の答えを待っている入力待ちの止まりも、人の確認を待つものとして、同じ上限に数える。答えた後の止まりは、もう人を待っていないので数えない。
// 調査とレビューは PR を作らないので、上限の外にある。上限に達していても、着手する調査かレビューがあれば、先へ進む。
// 要件か設計の門で、人の承認を待つ実行も、同じ上限に数える。承認されない文書が、際限なく積み上がらないため。
async function startAutomatic(
  deps: StartNextDeps,
  memory: Memory,
  round: StartRound,
): Promise<StartNextResult> {
  const route = automaticStartRoute({
    openPullRequests: deps.workItems.countOpenPullRequests(),
    unansweredInputs: deps.inputRequests.countUnanswered(),
    gateReviews: countGateReviews(round.paused),
    reviewBacklogLimit: round.settings.reviewBacklogLimit,
    resultFlowToStart: () => hasResultFlowToStart(deps),
    usage: round.usage,
  });
  switch (route.route) {
    case "idle":
      return { idle: route.reason };
    case "candidates":
      return startFromCandidates(deps, memory, round, route.backlogFull);
  }
}

// 着手待ちのタスクを、並び順に1つずつ確かめ、始められる最初の1つを始める。
async function startFromCandidates(
  deps: StartNextDeps,
  memory: Memory,
  round: StartRound,
  backlogFull: boolean,
): Promise<StartNextResult> {
  const { settings, paused, revisions, configRound, extensionRound } = round;
  const candidates = readyCandidates(deps);
  // 枠を使っている実行は、回の間に減ることしかない(始めるのは、この回だけである)。そのため、候補ごとに読み直さず、1回だけ読む。
  // 減った分は、次の回が拾う。待ちの印が、1回余計に残るだけである。
  const occupied = listOccupyingRuns(deps);
  // 人が頼んだ作業の待ちの印も、ここで付け外しされる。
  const works = readyHumanWork(deps, memory, paused, settings, occupied);
  // 枠を使っている実行のせいで始められない、直す作業の PR。その PR のレビューは、作業が始まるまで始めない。
  const heldPullRequests = blockedPullRequests(works);
  const dockerClaimed = dockerIsClaimed(works);
  // 候補のリポジトリの GitHub の ID は、プロダクトごとに1回だけ引く。
  const repositoryIds = repositoryIdsOf(deps);
  forgetStaleBlocks(
    deps.blocks,
    candidates,
    paused,
    deps.changeRequests.listQueued(),
    deps.inputRequests.listAnswered(),
  );
  // 間隔を置いて確かめ直す仕組みは、それぞれ、自分の分類の印だけを見る(`startBlockKind`)。
  const unthrottledAccess = syncedAnyway(deps.blocks, candidates, "access");
  const unthrottled = syncedAnyway(deps.blocks, candidates, "config");
  const unthrottledExtensions = extensionsSyncedAnyway(
    deps,
    deps.blocks,
    candidates,
  );
  // PR の確認待ちの上限に達しているときは、調査とレビューだけを着手の候補にする。
  // パターンの判断を待つタスクと、判断の途中のタスクは、この回は着手しない。ほかの候補は、そのまま着手する。
  const skipped = new Set<string>([
    ...(backlogFull
      ? candidates
          .filter((ready) => !leavesResultText(ready.kind))
          .map((ready) => ready.id)
      : []),
    ...candidates
      .filter(
        (ready) =>
          ready.awaitsPatternJudgement ||
          deps.patternJudging.isJudging(ready.id),
      )
      .map((ready) => ready.id),
  ]);
  const checks = new Map<string, RoundCheck>();
  // 着手の候補がなくなったときの結果。PR の確認待ちの上限で候補を調査とレビューに絞っていれば、着手しない理由は、上限のままにする。
  const nothingToStart = async (): Promise<StartNextResult> => {
    const result = await humanWorkOrIdle(deps, memory, settings, revisions);
    return backlogFull && "idle" in result && result.idle === "nothing_to_start"
      ? { idle: "review_backlog" }
      : result;
  };
  for (;;) {
    // 確かめに時間がかかる間に、止める頼みが来たときは、次の候補を確かめずに戻る。
    if (deps.hold.active()) return { idle: "held" };
    const id = nextWorkItem(candidates, skipped);
    const candidate = candidates.find((ready) => ready.id === id);
    // 着手できるタスクがなくても、確かめの途中で「再開」を押されていれば、この回で再開する。
    // 押したときの確かめの催促は、この回の直後に流れるが、もう1回分の確かめを待たせないため。
    if (candidate === undefined) return nothingToStart();
    skipped.add(candidate.id);
    // 初期設定のタスクは、同じリポジトリの別の初期設定が進んでいる間は着手しない。足す PR を2本作らないため。
    // GitHub に問い合わせる前に決められるので、先に確かめる。
    if (setupInProgress(deps, candidates, candidate)) {
      markSetupInProgress(deps.blocks, candidate);
      continue;
    }
    if (deps.blocks.get(candidate.id)?.reason === "setup_in_progress") {
      deps.blocks.delete(candidate.id);
    }
    // 枠を使っている実行と重なるタスクは、その実行が終わるまで着手しない。待つ間は、次の候補へ進む。
    // 同じリポジトリを書く実行と、同じ PR を取り合う実行が、重なるものである。
    // 待ちの印は、確かめの印とは別に付ける。待ちが解けたときに、間隔を置いていた確かめを、待たずにやり直さないため。
    const occupancyWait = occupancyWaitOf({
      candidate: candidatePlacement(deps, candidate, repositoryIds),
      occupied,
      writeLimit: settings.parallelWrites,
      dockerLimit: settings.parallelDockerRuns,
      dockerProblem: deps.docker.problem(),
      blockedPullRequests: heldPullRequests,
      dockerClaimed,
    });
    // 確認待ちの調査が上限に達していれば、調査には着手しない。結果を確認すると、次の回で外れる。
    // 上限の印は、確かめの印とは別に付ける。上限が空いたときに、間隔を置いていた確かめを、待たずにやり直さないため。
    if (
      occupancyWait === undefined &&
      investigationBacklogFull(deps, candidate)
    ) {
      deps.blocks.setWait(candidate.id, "investigation_backlog");
      continue;
    }
    // 前のサブタスクのマージか CI を待つ間は、重なりがあっても、そちらを理由にする。
    // 重なりは、枠の空きと一緒に短い間隔で変わる。重なりを先に言うと、一覧の行の理由が、短い間隔で出たり消えたりするため。
    const resultWait = await resultWaitOf(deps, candidate);
    if (resultWait !== undefined) {
      deps.blocks.setWait(candidate.id, resultWait);
      continue;
    }
    if (occupancyWait !== undefined) {
      deps.blocks.setWait(candidate.id, occupancyWait);
      memory.occupancyMarked.add(candidate.id);
      continue;
    }
    clearSettledWait(deps.blocks, candidate.id);
    const access = await checkAccess(
      deps,
      memory,
      {
        workItemId: candidate.id,
        productId: candidate.productId,
        repository: candidate.repository,
      },
      checks,
      unthrottledAccess,
      "start",
    );
    if (access.kind === "failed") {
      return { idle: ghFailureIdleReason(access.failure) };
    }
    if (access.kind === "blocked") continue;
    // 改名していれば、新しい名前で複製し、実行を足す。保存先は、確かめと同じトランザクションで名前を書き戻している。
    const ready = { ...candidate, repository: access.repository };
    // 書き戻したとは決めつけず、保存先から読み直した名前と突き合わせる。
    // 新しい名前を同じプロダクトの別のリポジトリの行が持つと、保存先は書き戻さず、タスクは古い名前のまま残る。
    // 2つの名前は別のリポジトリを指しうるので、その回は複製も印もせずに次の候補へ進む。
    if (snapshot(deps, ready) === undefined) continue;
    if (!(await passesConfig(deps, memory, configRound, ready, unthrottled))) {
      continue;
    }
    // 拡張リポジトリは、設定のファイルより後に確かめる。ネットワークの不通は、作業するリポジトリが先に見つける。
    const extension = await hasExtension(
      deps,
      extensionRound,
      ready,
      unthrottledExtensions,
    );
    // 確かめられないときは、印を付けずに、この回の着手を見送る。使ってよいと確かめられない拡張を、実行に渡さないため。
    if (extension.kind === "failed") {
      return { idle: ghFailureIdleReason(extension.failure) };
    }
    if (extension.kind === "blocked") continue;
    const outcome = await start(
      deps,
      memory,
      ready,
      extension.extension,
      settings,
    );
    if (outcome === "started") {
      deps.reviewCiWait.settle(candidate.id);
      return { started: candidate.id };
    }
    if (outcome === "resume") return nothingToStart();
  }
}

// PR の確認待ちの上限に達していても始められる、着手待ちの調査かレビューがあるかを答える。
function hasResultFlowToStart(deps: StartNextDeps): boolean {
  const now = deps.clock.now();
  return deps.workItems
    .listStartCandidates()
    .some(
      (candidate) =>
        candidate.status === "todo" &&
        !waitsForStartAfter(candidate.startAfter, now) &&
        leavesResultText(candidate.kind),
    );
}

// もう待っていない印を外す。リポジトリを取り込めない印だけは、取り込み直すまで残し、回の終わりに、その結果に揃える(`dropStaleUnsyncedMarks`)。
// この後の確かめの間に、一覧の行の理由が、消えたり出たりしないため。
function clearSettledWait(blocks: StartBlocks, workItemId: string): void {
  if (blocks.reasonOf(workItemId) !== "repository_unsynced") {
    blocks.clearWait(workItemId);
  }
}

// 着手待ちのタスクが、ほかの作業の結果か CI の終わりを待つ理由を答える。待たなければ undefined。
// 分けたサブタスクは、ブロック元のサブタスクの PR がすべてマージされる(マージ後の CI 待ちか完了になる)まで着手しない。自動進行でも同じである。
// レビューは、PR の先頭のコミットの CI が終わるまで着手しない。
async function resultWaitOf(
  deps: StartNextDeps,
  candidate: ReadyCandidate,
): Promise<"predecessor_unmerged" | "ci_running" | undefined> {
  if (!predecessorsMergedOf(deps, candidate.id)) return "predecessor_unmerged";
  return flowOf(candidate.kind) === "review" &&
    (await deps.reviewCiWait.waits(candidate.id))
    ? "ci_running"
    : undefined;
}

// 前のサブタスクのマージ、CI、先に進んでいる初期設定を待つ印と、VM を使う準備の不足の印を、着手待ちのすべてのタスクで、今の待ちに揃える。待っていれば付け、片づいていれば外す。
// 候補を選ぶ段(`startFromCandidates`)は、枠が埋まっている間は流れず、流れても、始めたタスクより下を確かめない。それだけに任せると、待つタスクが、着手の順を待っているように見えるため。
// 自動進行が切れている間は、待っているものが片づいても始まらないので、揃えない。
async function syncResultWaits(
  deps: StartNextDeps,
  memory: Pick<Memory, "docker" | "occupancyMarked">,
): Promise<void> {
  const inactive = () => deps.hold.active() || !deps.settings.get().autoRun;
  if (inactive()) return;
  const before = readyCandidates(deps);
  deps.reviewCiWait.keepOnly(new Set(before.map((ready) => ready.id)));
  // この回が終わるまで、次の着手の確かめは始まらない。長引かせないため、まとめて読む。
  // タスクごとの間隔は、`reviewCiWait` が守る。
  const waitingForCi = new Set<string>();
  await Promise.all([
    ...before
      .filter(
        (ready) => ready.status === "todo" && flowOf(ready.kind) === "review",
      )
      .map(async ({ id }) => {
        if (await deps.reviewCiWait.waits(id)) waitingForCi.add(id);
      }),
    // 枠が全部使われている回でも、人が準備を終えたことに気づくため。
    dockerToStart(deps) ? refreshDocker(deps, memory) : undefined,
  ]);
  // 読んでいる間に、止める頼みが来たか、自動進行が切られたら、印に触れない。
  if (inactive()) return;
  // 読んでいる間に、タスクや前のサブタスクの状態が変わりうるので、候補を読み直してから決める。
  const candidates = readyCandidates(deps);
  for (const candidate of candidates) {
    if (
      candidate.status === "todo" &&
      !syncResultWait(deps, candidates, candidate, waitingForCi)
    ) {
      markDockerProblem(deps, memory, candidate);
    }
  }
}

// 1つのタスクの、結果を待つ印を、今の待ちに揃える。ほかの理由の印は、待つものがなければ変えない。待っていれば true を返す。
function syncResultWait(
  deps: StartNextDeps,
  candidates: readonly ReadyCandidate[],
  candidate: ReadyCandidate,
  waitingForCi: ReadonlySet<string>,
): boolean {
  const { blocks } = deps;
  // 結果を確認するまで始まらない調査は、候補を選ぶ段と同じく、上限を理由にしたままにする。
  if (blocks.reasonOf(candidate.id) === "investigation_backlog") {
    if (investigationBacklogFull(deps, candidate)) return true;
    blocks.clearWait(candidate.id);
  }
  const reason = blocks.reasonOf(candidate.id);
  if (setupInProgress(deps, candidates, candidate)) {
    markSetupInProgress(blocks, candidate);
    return true;
  }
  if (!predecessorsMergedOf(deps, candidate.id)) {
    blocks.setWait(candidate.id, "predecessor_unmerged");
    return true;
  }
  if (waitingForCi.has(candidate.id)) {
    blocks.setWait(candidate.id, "ci_running");
    return true;
  }
  if (reason === "setup_in_progress") {
    // 初期設定の待ちは確かめの印、下の2つは待ちの印である。待ちの印を外すときは、間隔を置いた確かめの印を残す。
    blocks.delete(candidate.id);
  } else if (reason === "predecessor_unmerged" || reason === "ci_running") {
    blocks.clearWait(candidate.id);
  }
  return false;
}

// 着手待ちのタスクが VM を使い、準備が足りなければ、その印を付ける。
// 準備の不足は人が直すまで解けないので、枠の順番を待っているように見せない。足りれば、回の終わりに外れる(`dropStaleOccupancyMarks`)。
function markDockerProblem(
  deps: StartNextDeps,
  memory: Pick<Memory, "occupancyMarked">,
  candidate: ReadyCandidate,
): void {
  const problem = deps.docker.problem();
  if (problem === null || !candidateUsesDocker(deps, candidate)) return;
  deps.blocks.setWait(candidate.id, problem);
  memory.occupancyMarked.add(candidate.id);
}

// 先に進んでいる初期設定を待つ印を付ける。
// 前の回の待ちの印は外す。画面に出す理由は、待ちの印を先にするので、残すと、初期設定の待ちが隠れるため。
function markSetupInProgress(
  blocks: StartBlocks,
  candidate: ReadyCandidate,
): void {
  blocks.clearWait(candidate.id);
  blocks.set(candidate.id, {
    reason: "setup_in_progress",
    repository: candidate.repository,
  });
}

// 設計で分けたサブタスクの候補が、ブロック元のサブタスクの PR のマージを済ませたかを答える。分けたサブタスクでない候補は、待たない。
function predecessorsMergedOf(deps: StartNextDeps, id: string): boolean {
  const parentId = deps.splits.findParentOf(id);
  if (parentId === undefined) return true;
  // ごみ箱の兄弟も読む。ごみ箱の前のサブタスクは、マージされていないサブタスクとして、後ろのサブタスクを待たせる。
  const siblings = deps.splits.listChildStates(parentId);
  const child = siblings.find((sibling) => sibling.childId === id);
  if (child === undefined) return true;
  return predecessorsMerged(child, siblings);
}

// 調査の候補が、確認待ちの調査の上限に当たっているかを答える。ほかの種別の候補は当たらない。
// 数えるのは、確認待ちの調査だけである。確認待ちのレビューは数えない。人が読む結果は、調査の上限とは別に積まれる。
function investigationBacklogFull(
  deps: StartNextDeps,
  candidate: ReadyCandidate,
): boolean {
  return (
    flowOf(candidate.kind) === "investigation" &&
    deps.workItems.countByStatus("reported", kindsOfFlow("investigation")) >=
      deps.settings.get().reportedInvestigationLimit
  );
}

// 初期設定の着手待ちのタスクが、同じリポジトリの別の初期設定に、先を越されているかを答える。
// 先を越すのは、進行中、一時停止、確認待ちの初期設定のタスクである。完了、中止、失敗のタスクは、設定のファイルがまだなければ、足し直せるので数えない。
// 着手待ちのタスクどうしは、並び順の先のものが先に始まるので、後の着手待ちのタスクは、先のタスクを止めない。
// 同じリポジトリかは、GitHub の ID、なければ大文字と小文字を区別しない名前で見分ける(`isSameRepository`)。
function setupInProgress(
  deps: StartNextDeps,
  candidates: readonly ReadyCandidate[],
  candidate: ReadyCandidate,
): boolean {
  if (!isSetupKind(candidate.kind)) return false;
  const others = candidates.filter(
    (other) =>
      other.id !== candidate.id &&
      isSetupKind(other.kind) &&
      SETUP_IN_PROGRESS_STATUSES.has(other.status),
  );
  if (others.length === 0) return false;
  const owner = ownerOf(deps, candidate);
  return others.some((other) => isSameRepository(owner, ownerOf(deps, other)));
}

// 初期設定のタスクが先を越される状態。
const SETUP_IN_PROGRESS_STATUSES: ReadonlySet<WorkItemStatus> = new Set([
  "running",
  "paused",
  "in_review",
]);

// 候補が使うリポジトリの、GitHub の ID と名前。ID は、プロダクトに登録した行から引く。持たない行では null。
function ownerOf(
  deps: StartNextDeps,
  candidate: ReadyCandidate,
): RepositoryOwner {
  return ownerOfRepository(
    deps.products.findById(candidate.productId)?.repositories,
    candidate.repository,
  );
}

// 自動進行が切れている回に、登録した全リポジトリの設定のファイルと、全拡張リポジトリの中身を読む。何も始めない。
// 枠を使っている間と、gh にログインしていない間は読まない。複製の取り込みは、進行中の実行と同じ複製に触れ、gh の認証を使うため。
async function readConfigsOnly(
  deps: StartNextDeps,
  memory: Pick<Memory, "sweepGhLoggedIn">,
): Promise<void> {
  if (listOccupiedRuns(deps).length > 0 || !(await memory.sweepGhLoggedIn())) {
    return;
  }
  await deps.checkConfigs(deps.configs.beginRound());
  await deps.checkExtensions(deps.extensionChecks.beginRound());
}

// push と PR に使う道具の理由。
async function pushToolsIdle(
  memory: Pick<Memory, "ghLoggedIn" | "leakScannerAvailable">,
): Promise<"gh_not_logged_in" | "leak_scanner_missing" | undefined> {
  if (!(await memory.ghLoggedIn())) return "gh_not_logged_in";
  // push の前の走査ができないと、実装と検証をさせた後で、必ず失敗するため。再開した実行も push するので、再開の前にも確かめる。
  if (!(await memory.leakScannerAvailable())) return "leak_scanner_missing";
  return undefined;
}

// タスクを始めない、ファクトリー全体の理由のうち、読むものを読んで決める。
// 自動進行と枠の理由は、読まずに決まるので、先に `factoryStopsOf` が決めている。
async function loginAndToolsIdle(
  deps: StartNextDeps,
  memory: Pick<Memory, "ghLoggedIn" | "codexLoggedIn" | "leakScannerAvailable">,
): Promise<StartIdleReason | undefined> {
  const login = await deps.status.login();
  const loginReason = loginIdle({ login, now: deps.clock.now() });
  if (loginReason !== undefined) return loginReason;
  if (choosesCodex(deps.settings.get()) && !(await memory.codexLoggedIn())) {
    return "codex_not_logged_in";
  }
  return pushToolsIdle(memory);
}

// 再開する実行を、再開する順に選ぶ。
// 再開の前の確かめで使ってはいけないと分かった実行は、確かめ直しの間隔の間、選ばない。着手待ちのタスクを止めないため。
// 枠を使っている実行との重なりは、ここでは見ない(`readyHumanWork`)。
function resumeCandidates(
  deps: StartNextDeps,
  memory: Memory,
  paused: readonly PausedRun[],
  settings: StartSettings,
): readonly Run[] {
  const eligible = paused.filter((run) => {
    const target = resumeTarget(deps, run);
    return !recentlyBlocked(deps, memory, target, NO_REPOSITORIES);
  });
  // 1回の決めは、1つの時刻で行う。
  const now = deps.clock.now();
  const order = resumeOrder(
    eligible.map((run) => ({
      runId: run.id,
      requestedAtMs: run.resumeRequestedAt?.getTime() ?? null,
      autoResumeAtMs: autoResumeReadyAtMs(run, now),
    })),
    settings.autoRun,
    now.getTime(),
  );
  return eligible
    .filter((run) => order.includes(run.id))
    .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
}

/**
 * 並んでいる修正依頼の、どこまでを選ぶか。
 *
 * - `human_asked`: 画面か CLI で人が打った中身を持つ依頼だけ
 * - `all`: 打った中身を持たない依頼も含める
 */
type RevisionScope = "human_asked" | "all";

/** 人が頼んだ作業を読む関数が、受け取る設定。自動進行と、同じリポジトリで同時に書く実行の数と、同時に VM を使う実行の数である。 */
type StartSettings = Pick<
  FactorySettings,
  "autoRun" | "parallelWrites" | "parallelDockerRuns"
>;

/** 始められる修正依頼と、その依頼が指す、PR を作った実行。`humanAsked` は、人が今頼んだ中身を持つか。 */
type RevisionCandidate = {
  readonly request: ChangeRequest;
  readonly origin: Run;
  readonly humanAsked: boolean;
};

// 今始められる修正依頼を、依頼の古い順に選ぶ。
// 人が今頼んだ中身(`startsWithoutAutoRun`)を持たない依頼(GitHub のコメントだけの依頼と、ファクトリーが並べた依頼と、レビューの指摘の依頼)も選び、`humanAsked` で見分ける。人が今頼んだ作業ではないため。
// 指摘だけの依頼は、「指摘の自動修正」と「PR のレビュー」の設定が入っていて、ラベルを確かめて付いているときだけ選ぶ(`FindingFixHolds`)。
// ファクトリーが並べた衝突の解消か CI の修正だけの依頼は、PR のレビューの実行中と、その指摘を渡すかが決まるまでの間は選ばない(`reviewHold`)。並べた後にレビューが再開したときのため。人が頼んだ解消は、ここでは飛ばさず、レビューとの重なり(`pull_request_busy`)で待つ。
// タスクが確認待ちで、依頼が、そのタスクの今の PR を作った実行を指すときだけ選ぶ。
// 確認待ちでなくなったタスク(PR がマージされたか閉じられた)と、閉じてやり直す前の PR への依頼は、始めない。
// 再開の前の確かめで使ってはいけないと分かったタスクは、確かめ直しの間隔の間、選ばない。ほかの作業を止めないため。
function revisionCandidates(
  deps: StartNextDeps,
  memory: Memory,
): readonly RevisionCandidate[] {
  const queued = deps.changeRequests.listQueued();
  if (queued.length === 0) return [];
  const switches = {
    settings: deps.settings.get(),
    findingHolds: deps.findingHolds,
  };
  // 新しい順に並ぶので、タスクごとに最初の実行が、今の PR を作った実行である。
  const inReview = deps.runs.listInReview();
  const found: RevisionCandidate[] = [];
  for (const request of queued) {
    // レビューの指摘だけの依頼は、「指摘の自動修正」と「PR のレビュー」の設定が入っていて、ラベルを確かめて付いている間だけ始める。
    // 人が今頼んだ中身や、GitHub のコメントと並んだ依頼は、指摘だけではないので、人の規則に従う。指摘は、始めた後の指示で、直さず見送らせる。
    if (
      isFindingOnly(request.entries) &&
      findingSwitchOf(request, switches) !== undefined
    ) {
      continue;
    }
    const item = deps.workItems.findById(request.workItemId);
    if (item?.status !== "in_review" || !followsPullRequest(item.kind))
      continue;
    const origin = inReview.find((run) => run.workItemId === item.id);
    if (origin?.id !== request.originRunId) continue;
    if (isHeldByReview(request, origin, deps.reviewHold)) continue;
    if (
      !recentlyBlocked(
        deps,
        memory,
        resumeTarget(deps, origin),
        NO_REPOSITORIES,
      )
    ) {
      found.push({
        request,
        origin,
        humanAsked: someEntryAnswers("startsWithoutAutoRun", request.entries),
      });
    }
  }
  return found;
}

/** 始められる再開、入力待ちの続き、修正依頼。枠を使っている実行との重なりを添える。 */
type HumanWork =
  | (PlacedWork & { readonly kind: "resume"; readonly run: Run })
  | (PlacedWork & {
      readonly kind: "continuation";
      readonly candidate: ContinuationCandidate;
    })
  | (PlacedWork & {
      readonly kind: "revision";
      readonly candidate: RevisionCandidate;
    });

type ResumeWork = Extract<HumanWork, { readonly kind: "resume" }>;
type ContinuationWork = Extract<HumanWork, { readonly kind: "continuation" }>;
type RevisionWork = Extract<HumanWork, { readonly kind: "revision" }>;

// 実行が使う worktree とリポジトリと PR を、重なりの材料にして、今の枠との重なりを添える。
// 続きと修正の実行は、元の実行の worktree と PR を使うので、元の実行から決める。
function placeWork(
  deps: StartNextDeps,
  occupied: ReturnType<typeof listOccupyingRuns>,
  settings: StartSettings,
  run: Run,
): Pick<PlacedWork, "placement" | "block"> {
  const placement = describeRun(deps, run);
  return {
    placement,
    block: placementBlock({
      candidate: placement,
      occupied,
      writeLimit: settings.parallelWrites,
      dockerLimit: settings.parallelDockerRuns,
      dockerProblem: deps.docker.problem(),
    }),
  };
}

/**
 * 人が頼んだ作業を、再開、入力待ちの続き、修正依頼の順に、すべて読む。
 *
 * 人が頼んでいない修正依頼(`humanAsked` が偽)も含める。始められるかは、`startableWork` で絞る。
 * 枠を使っている実行のせいで始められない作業には、理由を添え、タスクに待ちの印を付ける。始められる作業からは、その印を外す。
 * 待つかどうかは、GitHub に問い合わせる前に決まる。
 *
 * @param paused 生きている一時停止の実行。
 * @param occupied 枠を使っている実行。省くと、今読む。
 */
function readyHumanWork(
  deps: StartNextDeps,
  memory: Memory,
  paused: readonly PausedRun[],
  settings: StartSettings,
  occupied: ReturnType<typeof listOccupyingRuns> = listOccupyingRuns(deps),
): readonly HumanWork[] {
  const works: HumanWork[] = [
    ...resumeCandidates(deps, memory, paused, settings).map(
      (run): HumanWork => ({
        kind: "resume",
        run,
        workItemId: run.workItemId,
        humanAsked: true,
        ...placeWork(deps, occupied, settings, run),
      }),
    ),
    ...continuationCandidates(deps, memory).map((candidate): HumanWork => ({
      kind: "continuation",
      candidate,
      workItemId: candidate.stopped.workItemId,
      humanAsked: true,
      ...placeWork(deps, occupied, settings, candidate.stopped),
    })),
    ...revisionCandidates(deps, memory).map((candidate): HumanWork => ({
      kind: "revision",
      candidate,
      workItemId: candidate.origin.workItemId,
      humanAsked: candidate.humanAsked,
      ...placeWork(deps, occupied, settings, candidate.origin),
    })),
  ];
  applyOccupancyMarks(deps.blocks, works, memory.occupancyMarked);
  return works;
}

// VM を使う準備を、この回でまだ確かめていなければ、確かめ直す。
async function refreshDocker(
  deps: StartNextDeps,
  memory: Pick<Memory, "docker">,
): Promise<void> {
  if (memory.docker.checked) return;
  memory.docker.checked = true;
  await deps.docker.refresh();
}

// 再開、入力待ちの続き、修正依頼のどれかが、VM を使うか。
function dockerAsked(deps: StartNextDeps, memory: Memory): boolean {
  const paused = livePausedRuns(deps);
  return readyHumanWork(deps, memory, paused, deps.settings.get()).some(
    (work) => work.placement.usesDocker,
  );
}

// 着手待ちのタスクのどれかが、VM を使うか。
function dockerToStart(deps: StartNextDeps): boolean {
  return readyCandidates(deps).some(
    (ready) => ready.status === "todo" && candidateUsesDocker(deps, ready),
  );
}

// 今始められる再開、入力待ちの続き、修正依頼を、書く直前に読み直す。
function startableHumanWork(
  deps: StartNextDeps,
  memory: Memory,
  settings: StartSettings,
  scope: RevisionScope,
): readonly HumanWork[] {
  return startableWork(
    readyHumanWork(deps, memory, livePausedRuns(deps), settings),
    scope,
  );
}

function isResume(work: HumanWork): work is ResumeWork {
  return work.kind === "resume";
}

function isContinuation(work: HumanWork): work is ContinuationWork {
  return work.kind === "continuation";
}

function isRevision(work: HumanWork): work is RevisionWork {
  return work.kind === "revision";
}

// 今始められる再開の実行。
function startableResume(
  deps: StartNextDeps,
  memory: Memory,
  settings: StartSettings,
): Run | undefined {
  return startableHumanWork(deps, memory, settings, "all").find(isResume)?.run;
}

// 今始められる入力待ちの続き。
function startableContinuation(
  deps: StartNextDeps,
  memory: Memory,
  settings: StartSettings,
): ContinuationCandidate | undefined {
  return startableHumanWork(deps, memory, settings, "all").find(isContinuation)
    ?.candidate;
}

// 今始められる修正依頼。`scope` が `human_asked` なら、人が今頼んだ中身を持つ依頼だけ。
function startableRevision(
  deps: StartNextDeps,
  memory: Memory,
  settings: StartSettings,
  scope: RevisionScope,
): RevisionCandidate | undefined {
  return startableHumanWork(deps, memory, settings, scope).find(isRevision)
    ?.candidate;
}

// 着手待ちのタスクが、VM を使うか。初期設定は、設定がまだないので、タスクの選びで決める。
function candidateUsesDocker(
  deps: StartNextDeps,
  candidate: ReadyCandidate,
): boolean {
  return setsUpDocker(candidate) || deps.usesDocker(candidate.repository, null);
}

// 着手待ちのタスクの、重なりを決める材料。新しい worktree を作るので、持ち主の実行は持たない。
function candidatePlacement(
  deps: StartNextDeps,
  candidate: ReadyCandidate,
  repositoryIds: RepositoryIds,
): PlacementCandidate {
  return {
    writes: writesPullRequest(candidate.kind),
    repository: {
      githubId: repositoryIds(candidate.productId, candidate.repository),
      fullName: candidate.repository,
    },
    workTreeOwnerId: null,
    pullRequest:
      flowOf(candidate.kind) === "review"
        ? pullRequestOf(deps, candidate.id)
        : null,
    usesDocker: candidateUsesDocker(deps, candidate),
    sandboxSharedBy: null,
  };
}

// 人が頼んだ作業を始める。再開を先にし、再開するものがなければ、入力待ちの続きを、続けて、並んでいる修正依頼を始める。
// 先の作業が、ほかの理由(gh で確かめられないなど)で始めなかったときは、その理由を返す。
// 枠を使っている実行のせいで始められない作業は、選ばない。ほかの作業を、そのまま始める。
// `revisions` が `human_asked` なら、打った中身を持たない依頼(GitHub のコメントだけ)は始めない。
async function humanWorkOrIdle(
  deps: StartNextDeps,
  memory: Memory,
  settings: StartSettings,
  revisions: RevisionScope,
): Promise<StartNextResult> {
  const resumed = await resumeOrIdle(deps, memory, settings);
  if ("started" in resumed || resumed.idle !== "nothing_to_start") {
    return resumed;
  }
  const continued = await continueOrIdle(deps, memory, settings);
  if ("started" in continued || continued.idle !== "nothing_to_start") {
    return continued;
  }
  return reviseOrIdle(deps, memory, settings, revisions);
}

/** 続きを始められる、答えた止まりと、止まった実行と、その実行の着手のコミット。 */
type ContinuationCandidate = {
  readonly request: InputRequest;
  readonly stopped: Run;
  readonly startSha: string;
};

// 今始められる入力待ちの続きを、答えた順にすべて選ぶ。
// タスクが入力待ちで、止まりが、そのタスクの PR を作る側の最新の実行の止まりであるときだけ選ぶ。
// 止まった実行が、着手のコミットを持たなければ(準備を終えていない)、続けられないので選ばない。
// 再開の前の確かめで使ってはいけないと分かったタスクは、確かめ直しの間隔の間、選ばない。ほかの作業を止めないため。
function continuationCandidates(
  deps: StartNextDeps,
  memory: Memory,
): readonly ContinuationCandidate[] {
  const found: ContinuationCandidate[] = [];
  for (const request of deps.inputRequests.listAnswered()) {
    const item = deps.workItems.findById(request.workItemId);
    if (item?.status !== "awaiting_input") continue;
    const stopped = latestImplementationRun(deps.runs.listByWorkItem(item.id));
    if (stopped?.id !== request.runId) continue;
    const { startSha } = stopped;
    if (startSha === null) continue;
    if (
      !recentlyBlocked(
        deps,
        memory,
        resumeTarget(deps, stopped),
        NO_REPOSITORIES,
      )
    ) {
      found.push({ request, stopped, startSha });
    }
  }
  return found;
}

// 答えた止まりで、続きの実行を始める。
// 始める前に、再開と同じく、タスクが今使うリポジトリと、実行の名前を、GitHub で確かめる。
// 確かめる間に、中止かやり直しで答えが消えたか、タスクが入力待ちでなくなったときは、始めない。
async function continueOrIdle(
  deps: StartNextDeps,
  memory: Memory,
  settings: StartSettings,
): Promise<StartNextResult> {
  const candidate = startableContinuation(deps, memory, settings);
  if (candidate === undefined) return { idle: "nothing_to_start" };
  const { stopped } = candidate;
  const access = await checkAccess(
    deps,
    memory,
    resumeTarget(deps, stopped),
    new Map(),
    NO_REPOSITORIES,
    "resume",
  );
  if (access.kind === "failed") {
    return { idle: ghFailureIdleReason(access.failure) };
  }
  if (access.kind === "blocked") return { idle: "nothing_to_start" };
  const runName = await checkRunName(deps, memory, stopped, access);
  if (runName.kind === "failed") {
    return { idle: ghFailureIdleReason(runName.failure) };
  }
  if (runName.kind === "blocked") return { idle: "nothing_to_start" };
  // 書く直前にも確かめる。GitHub の確かめの間に、止める頼みが来たかもしれない。
  // 印を外す前に確かめて、止めて戻るときに印を落とさない。確かめから書くまで、await を挟まない。
  if (deps.hold.active()) return { idle: "held" };
  clearAccessBlock(deps, stopped.workItemId);
  const again = startableContinuation(deps, memory, settings);
  return again?.request.id === candidate.request.id && continueRun(deps, again)
    ? { started: stopped.workItemId }
    : { idle: "nothing_to_start" };
}

// 続きの実行を足して始める。止まった実行から、リポジトリ、ブランチ、着手のコミット、PR の向き先、拡張リポジトリとそのコミットを写す。
// 作業のフォルダは、連なりの最初の実行のものを使う(`continuesRunId`)。セッションは写さない。回数は、タスクの実行の数に続ける。
// 実行の行と、止まりが実行を指すことと、タスクの進行中は、1つのトランザクションで書く。書けなければ(読み直す間に状態が変わったなど)、何も書かない。
function continueRun(
  deps: StartNextDeps,
  candidate: ContinuationCandidate,
): boolean {
  const { request, stopped, startSha } = candidate;
  const runId = deps.ids.generate();
  const startedAt = deps.clock.now();
  const started = deps.workItems.startContinuation({
    requestId: request.id,
    run: {
      id: runId,
      workItemId: stopped.workItemId,
      attempt: deps.runs.countByWorkItem(stopped.workItemId) + 1,
      repository: stopped.repository,
      repositoryId: stopped.repositoryId ?? null,
      branch: stopped.branch,
      startedAt,
      continuesRunId: workTreeOwnerId(stopped),
      startSha,
      defaultBranch: stopped.defaultBranch,
      extensionRepository: stopped.extensionRepository,
      extensionSha: stopped.extensionSha,
      // 連なりの最初の実行のパターンを引き継ぐ。止まった実行が続きの実行でも、最初の実行の値を写してあるので同じである。
      pattern: stopped.pattern ?? null,
      // 署名は、止まった実行から写さず、今の設定の値にする。止まった実行の署名のコミットは、検証が通す。
      commitSignature: deps.settings.get().commitSignature,
      // 録画の入切は、着手したときの値を、終わるまで使う。
      recording: keepsRecording(stopped),
    },
    change: {
      at: startedAt,
      actor: "human",
      reason: "input_given",
      runId,
    },
  });
  if (started) launch(deps, runId);
  return started;
}

// 並んでいる修正依頼で、修正の実行を始める。
// 始める前に、再開と同じく、タスクが今使うリポジトリと、実行の名前を、GitHub で確かめる。
// 確かめる間に、依頼が取り下げられたか、タスクが確認待ちでなくなったときは、始めない。
async function reviseOrIdle(
  deps: StartNextDeps,
  memory: Memory,
  settings: StartSettings,
  revisions: RevisionScope,
): Promise<StartNextResult> {
  const candidate = startableRevision(deps, memory, settings, revisions);
  if (candidate === undefined) return { idle: "nothing_to_start" };
  const { origin } = candidate;
  const access = await checkAccess(
    deps,
    memory,
    resumeTarget(deps, origin),
    new Map(),
    NO_REPOSITORIES,
    "resume",
  );
  if (access.kind === "failed") {
    return { idle: ghFailureIdleReason(access.failure) };
  }
  if (access.kind === "blocked") return { idle: "nothing_to_start" };
  const runName = await checkRunName(deps, memory, origin, access);
  if (runName.kind === "failed") {
    return { idle: ghFailureIdleReason(runName.failure) };
  }
  if (runName.kind === "blocked") return { idle: "nothing_to_start" };
  // 既定のブランチを取り込む修正は、PR を作った後に入った設定で動く。VM を使うかを、下で今の設定から決め直すために読む。
  // 読めなくても、前に読んだ結果で進む。
  await deps.configs.beginRound().check(origin.repository, { throttle: false });
  if (describeRun(deps, origin).usesDocker) await refreshDocker(deps, memory);
  // 書く直前にも確かめる。GitHub の確かめの間に、止める頼みが来たかもしれない。
  // 印を外す前に確かめて、止めて戻るときに印を落とさない。確かめから書くまで、await を挟まない。
  if (deps.hold.active()) return { idle: "held" };
  clearAccessBlock(deps, origin.workItemId);
  const again = startableRevision(deps, memory, settings, revisions);
  return again?.request.id === candidate.request.id && reviseRun(deps, again)
    ? { started: origin.workItemId }
    : { idle: "nothing_to_start" };
}

// 修正の実行を足して始める。PR を作った実行から、リポジトリ、ブランチ、着手のコミット、PR、PR の向き先を写す。
// セッションは写さない。回数は、タスクの実行の数に続ける。
// 実行の行と、依頼が実行を指すことと、タスクの進行中は、1つのトランザクションで書く。書けなければ(読み直す間に状態が変わったなど)、何も書かない。
function reviseRun(deps: StartNextDeps, candidate: RevisionCandidate): boolean {
  const { request, origin } = candidate;
  const { startSha, prNumber, prUrl } = origin;
  // PR を作った実行は、準備を終えて、PR を作ってある。持たない行は、直す先がないので、始めない。
  if (startSha === null || prNumber === null || prUrl === null) return false;
  const runId = deps.ids.generate();
  const startedAt = deps.clock.now();
  const started = deps.workItems.startRevision({
    requestId: request.id,
    run: {
      id: runId,
      workItemId: origin.workItemId,
      attempt: deps.runs.countByWorkItem(origin.workItemId) + 1,
      repository: origin.repository,
      repositoryId: origin.repositoryId ?? null,
      branch: origin.branch,
      startedAt,
      originRunId: origin.id,
      // 作業のフォルダを持つ実行を引けるよう、PR を作った実行が持つ値を写す。
      continuesRunId: origin.continuesRunId,
      startSha,
      prNumber,
      prUrl,
      defaultBranch: origin.defaultBranch,
      // 拡張リポジトリとそのコミットも写す。修正の実行は、PR を作った実行と同じ拡張を使う。
      extensionRepository: origin.extensionRepository,
      extensionSha: origin.extensionSha,
      // PR を作った実行のパターンを写す。修正の実行は、その実行と同じ工程の続きである。
      pattern: origin.pattern ?? null,
      // 署名は、PR を作った実行から写さず、今の設定の値にする。
      commitSignature: deps.settings.get().commitSignature,
      // 録画の入切は、着手したときの値を、終わるまで使う。
      recording: keepsRecording(origin),
    },
    change: {
      at: startedAt,
      // ファクトリーが自分で並べた依頼(衝突の解消とレビューの指摘)だけのときは、ファクトリーが始めた。ほかは、人の依頼として記録する。
      actor: everyEntryAnswers("isQueuedByFactory", request.entries)
        ? "factory"
        : "human",
      reason: "change_requested",
      runId,
    },
  });
  if (started) launch(deps, runId);
  return started;
}

// 再開する実行を、書く直前に読み直して選び直す。確かめの await の間に中止して元に戻されると、
// 「再開」を押した時刻と利用の上限の解除の時刻が消え、前に読んだ実行のままでは、頼まれていない再開をするため。
// 再開の前に、実行が使うリポジトリを確かめる(`resumeTarget`)。実行は、動き始めたときの名前のまま続ける。
async function resumeOrIdle(
  deps: StartNextDeps,
  memory: Memory,
  settings: StartSettings,
): Promise<StartNextResult> {
  const run = startableResume(deps, memory, settings);
  if (run === undefined) return { idle: "nothing_to_start" };
  const access = await checkAccess(
    deps,
    memory,
    resumeTarget(deps, run),
    new Map(),
    NO_REPOSITORIES,
    "resume",
  );
  if (access.kind === "failed") {
    return { idle: ghFailureIdleReason(access.failure) };
  }
  if (access.kind === "blocked") return { idle: "nothing_to_start" };
  const runName = await checkRunName(deps, memory, run, access);
  if (runName.kind === "failed") {
    return { idle: ghFailureIdleReason(runName.failure) };
  }
  if (runName.kind === "blocked") return { idle: "nothing_to_start" };
  // 書く直前にも確かめる。GitHub の確かめの間に、止める頼みが来たかもしれない。
  // 印を外す前に確かめて、止めて戻るときに印を落とさない。確かめから書くまで、await を挟まない。
  if (deps.hold.active()) return { idle: "held" };
  // 印は、実行の名前まで確かめてから外す。途中で外すと、同じ印を付け直すまでの間、画面から印が消えるため。
  clearAccessBlock(deps, run.workItemId);
  const again = startableResume(deps, memory, settings);
  return again?.id === run.id && resumeRun(deps, again)
    ? { started: run.workItemId }
    : { idle: "nothing_to_start" };
}

// 再開の前に確かめるリポジトリを決める(`runRepositoryTarget`。push の直前の確かめと同じ決め方)。
// 今の名前なら保存した行に当たり、GitHub の ID で引けるので、GitHub が古い名前から転送するかに頼らない。
// 呼ぶのは `livePausedRuns` が返した実行だけで、タスクは必ずある。
function resumeTarget(deps: StartNextDeps, run: Run): AccessTarget {
  return { workItemId: run.workItemId, ...runRepositoryTarget(deps, run) };
}

// 実行は、動き始めたときの名前(`run.repository`)のまま push と PR の作成をする。
// 確かめた今の名前と違えば、その名前を GitHub で引き、確かめたリポジトリと同じ ID かを見る。
// 改名の後に、古い名前で別のリポジトリが作られると、GitHub は転送せず、push と PR の作成がその別のリポジトリに向かうため。
// 別のリポジトリか、何も指さなければ、`not_found` の印を付けて再開しない。gh で引けなければ、確かめと同じく失敗にする。
async function checkRunName(
  deps: StartNextDeps,
  memory: Memory,
  run: Run,
  access: Extract<AccessResult, { kind: "go" }>,
): Promise<AccessResult> {
  if (access.repository === run.repository) return access;
  const named = await checkPushNameRepository(
    deps.github,
    run.repository,
    access.githubId,
  );
  if (named.kind === "failed") {
    recordCheck(
      deps,
      memory,
      {
        workItemId: run.workItemId,
        productId: null,
        repository: run.repository,
      },
      named,
    );
    return named;
  }
  if (named.kind === "different") {
    deps.blocks.set(run.workItemId, {
      reason: "not_found",
      repository: run.repository,
    });
    return BLOCKED;
  }
  return access;
}

// 一時停止の実行を、進行中に戻して始める。一時停止していた時間を足す。
// タスクと実行は、1つのトランザクションで移す。移せなければ(読み直す間に状態が変わったなど)、どちらも一時停止のまま残す。
function resumeRun(deps: StartNextDeps, run: Run): boolean {
  const now = deps.clock.now();
  // 「再開」を押された実行は人の、ファクトリーが自分で再開した実行はファクトリーの移り変わりとして残す。
  // 自分で再開するのは、利用の上限の解除と、ファクトリーが止まったことによる一時停止である。後者の回数は、この行から数える(`MAX_AUTO_RESUMES_AFTER_STOP`)。
  const requested = run.resumeRequestedAt !== null;
  const reason = requested
    ? "resume"
    : run.pauseReason === "factory_stopped"
      ? "factory_stopped_resume"
      : "usage_limit_reset";
  const resumed = deps.workItems.setStatus(
    run.workItemId,
    "paused",
    "running",
    {
      at: now,
      actor: requested ? "human" : "factory",
      reason,
      runId: run.id,
      run: {
        result: "running",
        pauseReason: null,
        pausedAt: null,
        resumeAt: null,
        resumeRequestedAt: null,
        pausedMs:
          run.pausedMs +
          (run.pausedAt === null ? 0 : now.getTime() - run.pausedAt.getTime()),
      },
    },
  );
  if (resumed) launch(deps, run.id);
  return resumed;
}

// 実行を待たずに始める。実行は失敗を自分で記録する。ここで受けるのは、その記録さえできなかった例外だけ。
function launch(deps: StartNextDeps, runId: string): void {
  void deps
    .runWorkItem(runId)
    .catch(deps.onError)
    .then(() => {
      deps.onRunSettled();
    });
}

// 実際に使うリポジトリを当て、決まらないタスクを除く。
// 開始日時がまだ来ていない着手待ちのタスクも除く。確かめをしないので、ほかのタスクの確かめの間隔(`syncedAnyway`)にも効かせないため。
function readyCandidates(deps: StartNextDeps): readonly ReadyCandidate[] {
  const repositories = new Map(
    deps.products
      .list()
      .map((product) => [product.id, product.repositories] as const),
  );
  const now = deps.clock.now();
  return deps.workItems.listStartCandidates().flatMap((candidate) => {
    const { productId } = candidate;
    if (
      candidate.status === "todo" &&
      waitsForStartAfter(candidate.startAfter, now)
    ) {
      return [];
    }
    if (productId === null) return [];
    const repository = effectiveRepository(
      candidate.repository,
      repositories.get(productId),
    );
    return repository === null ? [] : [{ ...candidate, productId, repository }];
  });
}

// 消えたタスクや、リポジトリが決まらなくなったタスクや、開始日時を待つタスクの印を外す。画面に古い理由を出さないため。
// 一時停止のタスクの印は残す。再開の前の確かめが付けた印で、再開できない理由を画面に出すため。
// 修正依頼が並んでいるタスクの印も残す。依頼を始める前の確かめが付けた印で、同じ理由による。
// 人が答えて、続きの実行を待つ入力待ちのタスクの印も残す。続きを始める前の確かめが付けた印で、同じ理由による。
function forgetStaleBlocks(
  blocks: StartBlocks,
  candidates: readonly ReadyCandidate[],
  paused: readonly Run[],
  queued: readonly ChangeRequest[],
  answered: readonly InputRequest[],
): void {
  const kept = new Set([
    ...candidates
      .filter((candidate) => candidate.status === "todo")
      .map((candidate) => candidate.id),
    ...paused.map((run) => run.workItemId),
    ...queued.map((request) => request.workItemId),
    ...answered.map((request) => request.workItemId),
  ]);
  for (const { workItemId } of blocks.list()) {
    if (!kept.has(workItemId)) blocks.delete(workItemId);
  }
}

// 確かめた時刻を覚え、確かめられなかったことを知らせる。同じリポジトリの失敗は、`BLOCKED_RECHECK_MS` に1回だけ知らせる。
function recordCheck(
  deps: StartNextDeps,
  memory: Memory,
  target: AccessTarget,
  checked: TargetCheck,
): void {
  const { repository } = target;
  const now = deps.clock.now().getTime();
  memory.checkedAt.set(checkKey(target), now);
  if (checked.kind !== "failed") {
    memory.checkReportedAt.delete(repository);
    return;
  }
  const reported = memory.checkReportedAt.get(repository);
  if (reported === undefined || now - reported >= BLOCKED_RECHECK_MS) {
    memory.checkReportedAt.set(repository, now);
    deps.onError(
      new CountedFailure(
        `could not check ${repository} on GitHub: ${checked.failure}`,
      ),
    );
  }
}

// リポジトリを使ってはいけない印のあるタスクは、使うリポジトリを確かめてから `BLOCKED_RECHECK_MS` の間、確かめ直さない。
// 設定のファイルと拡張リポジトリの印は、別の確かめが間隔を持つので、ここでは見ない。
// ただし、この回にどのみち確かめるリポジトリ(`unthrottled`)は待たない。
function recentlyBlocked(
  deps: StartNextDeps,
  memory: Memory,
  target: AccessTarget,
  unthrottled: ReadonlySet<string>,
): boolean {
  const block = deps.blocks.get(target.workItemId);
  if (block === undefined || startBlockKind(block) !== "access") return false;
  if (unthrottled.has(target.repository)) return false;
  const checkedAt = memory.checkedAt.get(checkKey(target));
  return (
    checkedAt !== undefined &&
    deps.clock.now().getTime() - checkedAt < BLOCKED_RECHECK_MS
  );
}

// 使うリポジトリを確かめ、印を付け外しする。同じ回の答えは、プロダクトとリポジトリごとに `checks` で使い回す。
// 問い合わせたタスクの印は、答えを受け取ったのと同じ続きで付ける(`checkTarget`)。
// ここで付けると、`checkTarget` から戻るのを待つ間に確かめ直しが外した印を、古い答えで付け直してしまうため。
// 同じ回で使い回した答えでは、ここで付ける。使い回せるかは、`roundAnswer` が決める。
// 着手(`start`)では、使ってよければ、リポジトリの印を外す。設定のファイルの印は、`hasConfig` が受け持つ。
// 再開(`resume`)では、覚えた結果を使わずに問い合わせる。再開は少なく、確かめた答えで実行の名前も確かめるため(`checkRunName`)。
// 再開では、使ってよくても印を外さない。外すのは、実行の名前まで確かめた後である(`resumeOrIdle`)。
async function checkAccess(
  deps: StartNextDeps,
  memory: Memory,
  target: AccessTarget,
  checks: Map<string, RoundCheck>,
  unthrottled: ReadonlySet<string>,
  mode: "start" | "resume",
): Promise<AccessResult> {
  const key = checkKey(target);
  let checked = roundAnswer(deps, checks.get(key));
  if (checked === undefined) {
    if (recentlyBlocked(deps, memory, target, unthrottled)) return BLOCKED;
    checked = await checkTarget(deps, target, mode);
    checks.set(key, { checked, workItemId: target.workItemId });
    recordCheck(deps, memory, target, checked);
  } else if (checked.kind === "denied") {
    deps.blocks.set(target.workItemId, checked.block);
  }
  if (checked.kind === "failed") return checked;
  if (checked.kind === "denied") return BLOCKED;
  if (mode === "start") clearAccessBlock(deps, target.workItemId);
  return {
    kind: "go",
    repository: checked.fullName,
    githubId: checked.githubId,
  };
}

// 同じ回の答えを、使い回せるときだけ返す。
// 使ってはいけない答えは、問い合わせたタスクの印が、そのとき付けたままの間だけ使い回す。
// 印が変わっていれば、待つ間に人が確かめ直したので、問い合わせ直して、その結果を映す。
function roundAnswer(
  deps: StartNextDeps,
  round: RoundCheck | undefined,
): TargetCheck | undefined {
  if (round === undefined) return undefined;
  const { checked, workItemId } = round;
  if (
    checked.kind === "denied" &&
    deps.blocks.get(workItemId) !== checked.block
  ) {
    return undefined;
  }
  return checked;
}

// 使うリポジトリを GitHub で確かめる。使ってはいけなければ、タスクに印を付ける。
// 再開(`resume`)では、覚えた結果を使わない。
async function checkTarget(
  deps: StartNextDeps,
  target: AccessTarget,
  mode: "start" | "resume",
): Promise<TargetCheck> {
  const checked = await deps.checkRepository(
    target.productId,
    target.repository,
    { reuse: mode === "start" },
  );
  if (checked.kind === "denied") {
    return deny(deps, target, {
      reason: checked.reason,
      repository: target.repository,
    });
  }
  return checked;
}

// タスクに印を付け、使ってはいけない答えにする。答えを受け取った続きの中で、await を挟まずに呼ぶ。
function deny(
  deps: StartNextDeps,
  target: AccessTarget,
  block: AccessBlock,
): TargetCheck {
  deps.blocks.set(target.workItemId, block);
  return { kind: "denied", block };
}

// リポジトリの印を外す。設定のファイルの印は、`hasConfig` が、拡張リポジトリの印は、`hasExtension` が受け持つので残す。
function clearAccessBlock(deps: StartNextDeps, workItemId: string): void {
  if (hasBlockOf(deps.blocks, workItemId, "access")) {
    deps.blocks.delete(workItemId);
  }
}

// タスクに、`kind` の印があるか。
function hasBlockOf(
  blocks: StartBlocks,
  workItemId: string,
  kind: "access" | "config" | "extension",
): boolean {
  const block = blocks.get(workItemId);
  return block !== undefined && startBlockKind(block) === kind;
}

// 設定のファイルの印を外す。拡張リポジトリの印は、`hasExtension` が受け持つので残す。
function clearConfigBlock(deps: StartNextDeps, workItemId: string): void {
  if (!hasBlockOf(deps.blocks, workItemId, "extension")) {
    deps.blocks.delete(workItemId);
  }
}

// 拡張リポジトリの印を外す。
function clearExtensionBlock(deps: StartNextDeps, workItemId: string): void {
  if (hasBlockOf(deps.blocks, workItemId, "extension")) {
    deps.blocks.delete(workItemId);
  }
}

// `kind` の印のない着手待ちのタスクが使うリポジトリ。この回に、どのみちその確かめをする。
function syncedAnyway(
  blocks: StartBlocks,
  candidates: readonly ReadyCandidate[],
  kind: "access" | "config",
): ReadonlySet<string> {
  return new Set(
    candidates
      .filter(
        (candidate) =>
          candidate.status === "todo" &&
          !hasBlockOf(blocks, candidate.id, kind),
      )
      .map((candidate) => candidate.repository),
  );
}

// 設定のファイルを確かめ(`hasConfig`)、その設定で VM を使うなら、VM を使う準備も確かめ直す。
// 読み直した設定で、VM を使うと初めて分かったときは、準備をまだ確かめていないため。足りないかは、始める直前に、重なりと一緒に決める。
async function passesConfig(
  deps: StartNextDeps,
  memory: Pick<Memory, "docker" | "unsyncedMarked">,
  round: ConfigRound,
  candidate: ReadyCandidate,
  unthrottled: ReadonlySet<string>,
): Promise<boolean> {
  if (!(await hasConfig(deps, memory, round, candidate, unthrottled))) {
    return false;
  }
  if (candidateUsesDocker(deps, candidate)) await refreshDocker(deps, memory);
  return true;
}

// リポジトリの既定のブランチの先頭に、読める設定のファイルがあるかを答える。ないか壊れていれば、それぞれの印を付ける。
// 印のあるタスクのリポジトリは、最近取り込んだなら、取り込まずに、着手できないものとして答える。
// ただし、この回にどのみち最新にするリポジトリ(`unthrottled`)は待たない。
// 待つと、下にある印のないタスクだけが新しい設定を見て、上にある印のあるタスクより先に着手してしまうため。
async function hasConfig(
  deps: StartNextDeps,
  memory: Pick<Memory, "unsyncedMarked">,
  round: ConfigRound,
  candidate: ReadyCandidate,
  unthrottled: ReadonlySet<string>,
): Promise<boolean> {
  const { id, repository } = candidate;
  const flow = flowOf(candidate.kind);
  // 調査とレビューは、設定のファイルを求めない。あってもなくても、壊れていても着手する(`run-work-item-investigation.ts`、`run-work-item-review.ts`)。
  // 設定のファイルの印は、ほかの理由のものが残らないよう外す。拡張リポジトリの印は、`hasExtension` が受け持つので残す。
  // それでも読むのは、VM を使うかを、始める直前に、今の設定から決め直すためである。読めなくても、前に読んだ結果で進む。
  if (flow === "investigation" || flow === "review") {
    clearConfigBlock(deps, id);
    await round.check(repository, {
      throttle: hasBlockOf(deps.blocks, id, "extension"),
    });
    return true;
  }
  const outcome = await round.check(repository, {
    throttle:
      hasBlockOf(deps.blocks, id, "config") && !unthrottled.has(repository),
  });
  // 取り込めないのは、ネットワークなどの一時的な理由が多い。次の回にまた調べる。
  if (outcome.kind === "unsynced") markUnsynced(deps, memory, id);
  if (outcome.kind !== "checked") return false;
  const { read } = outcome;
  // 初期設定のタスクは、設定のファイルがないときだけ着手できる。あれば、足す必要がないので、着手しない。
  // 1本目の PR がマージされるまでは、設定のファイルは既定のブランチにない。その間の2本目は、ここでは止まらず、`setupInProgress` が止める。
  if (flow === "setup") {
    if (read.kind === "present") {
      deps.blocks.set(id, { reason: "config_present", repository });
      return false;
    }
    if (read.kind === "missing") {
      clearConfigBlock(deps, id);
      return true;
    }
  }
  if (read.kind === "missing") {
    deps.blocks.set(id, { reason: "missing_config", repository });
    return false;
  }
  if (read.kind === "invalid") {
    deps.blocks.set(id, {
      reason: "invalid_config",
      repository,
      issues: read.issues,
    });
    return false;
  }
  clearConfigBlock(deps, id);
  return true;
}

// リポジトリを取り込めないタスクに、その印を付ける。付けないと、取り込めない間ずっと、着手の順を待っているように見えるため。
// 確かめの印と違い、付けても、次の回に待たずに取り込み直す。前に読んだ設定の誤りなど、もう確かめの印があるタスクでは、そちらを出す。
function markUnsynced(
  deps: StartNextDeps,
  memory: Pick<Memory, "unsyncedMarked">,
  workItemId: string,
): void {
  if (deps.blocks.get(workItemId) !== undefined) return;
  deps.blocks.setWait(workItemId, "repository_unsynced");
  memory.unsyncedMarked.add(workItemId);
}

// リポジトリを取り込めない印を、`kept` のタスクだけに残す。
// 取り込まずに終わった回(枠が全部使われている、自動進行が切れているなど)では、止めているのは取り込みではないので、前の回の印を残さない。
function dropStaleUnsyncedMarks(
  blocks: StartBlocks,
  kept: ReadonlySet<string>,
): void {
  for (const { workItemId, reason } of blocks.list()) {
    if (reason === "repository_unsynced" && !kept.has(workItemId)) {
      blocks.clearWait(workItemId);
    }
  }
}

// 拡張リポジトリの印のない着手待ちのタスクのプロダクトが結んだ拡張リポジトリ(GitHub の ID)。この回に、どのみち取り込む。
function extensionsSyncedAnyway(
  deps: StartNextDeps,
  blocks: StartBlocks,
  candidates: readonly ReadyCandidate[],
): ReadonlySet<string> {
  return new Set(
    candidates
      .filter(
        (candidate) =>
          candidate.status === "todo" &&
          !hasBlockOf(blocks, candidate.id, "extension"),
      )
      .flatMap((candidate) => extensionOf(deps, candidate.productId) ?? [])
      .map((link) => link.githubId),
  );
}

/**
 * 拡張リポジトリの確かめの答え。
 *
 * - `go`: 着手してよい。`extension` は、確かめた拡張リポジトリの今の名前と ID と、判定したコミット。結んでいなければ null
 * - `blocked`: 着手できない。印を付けてある。確かめている間に外されたか、別のものへ結び直されていたときだけは、付けない
 * - `failed`: GitHub に問い合わせられず、使ってよいか確かめられなかった。印は付けない
 */
type CheckedExtension = ProductExtension & { readonly sha: string };

type ExtensionGate =
  | { readonly kind: "go"; readonly extension: CheckedExtension | null }
  | { readonly kind: "blocked" }
  | { readonly kind: "failed"; readonly failure: GhFailure };

// プロダクトの拡張リポジトリが、使ってよく、読めて、中身が正しいかを答える。
// 使ってはいけなければ `extension_denied`、取り込めなければ `extension_unavailable`、正しくなければ `extension_invalid` の印を付ける。
// 確かめている間に外されたか、別のものへ結び直されていたら、印は付けない。
// 結んでいなければ、拡張リポジトリの印を外して、着手してよいと答える。
// 印のあるタスクの拡張リポジトリは、最近確かめたなら、確かめずに、最後の答えを使う。
// ただし、この回にどのみち確かめる拡張リポジトリ(`unthrottled`)は待たない。印のないタスクだけが新しい中身を見て、上にある印のあるタスクより先に着手しないため。
async function hasExtension(
  deps: StartNextDeps,
  round: ExtensionRound,
  candidate: ReadyCandidate,
  unthrottled: ReadonlySet<string>,
): Promise<ExtensionGate> {
  const { id } = candidate;
  const link = extensionOf(deps, candidate.productId);
  if (link === null) {
    clearExtensionBlock(deps, id);
    return { kind: "go", extension: null };
  }
  const outcome = await round.check(link, {
    throttle:
      hasBlockOf(deps.blocks, id, "extension") &&
      !unthrottled.has(link.githubId),
  });
  if (outcome.kind === "unverified") {
    return { kind: "failed", failure: outcome.failure };
  }
  // 待ちのために、この確かめが届かないタスクの印も、同じ答えに揃える。
  refreshExtensionMarks(deps.blocks, link.githubId, outcome);
  const checked = extensionStartOf(outcome, link.githubId);
  if (checked.ok) {
    clearExtensionBlock(deps, id);
    return {
      kind: "go",
      extension: {
        fullName: checked.fullName,
        githubId: link.githubId,
        sha: checked.sha,
      },
    };
  }
  // 確かめている間に外されたか、別の拡張リポジトリへ結び直されていたら、答えは前のもので、このタスクには当たらない。
  // 付けると、後で結んだ拡張リポジトリの答えでは揃わない印が残る。印を付けずに、次の確かめに任せる。
  if (sameExtension(link, extensionOf(deps, candidate.productId))) {
    deps.blocks.set(id, checked.block);
  }
  return { kind: "blocked" };
}

// 着手の材料を、タスクを読み直して集める。
// タスクが消えているか、実際に使うリポジトリが調べた候補と変わっていれば、undefined を返す。
// 設定を調べたのは候補のリポジトリなので、変わったリポジトリでは着手しない。
// 拡張リポジトリは、着手のときにプロダクトに結んであるものを、実行に写す。
function snapshot(
  deps: StartNextDeps,
  candidate: ReadyCandidate,
):
  | {
      readonly item: WorkItem;
      readonly attempt: number;
      readonly extension: ProductExtension | null;
    }
  | undefined {
  const item = deps.workItems.findById(candidate.id);
  if (item === undefined) return undefined;
  if (
    effectiveRepository(
      item.repository,
      productRepositories(deps.products, item.productId),
    ) !== candidate.repository
  ) {
    return undefined;
  }
  return {
    item,
    attempt: deps.runs.countByWorkItem(item.id) + 1,
    extension: extensionOf(deps, candidate.productId),
  };
}

/** プロダクトに登録したリポジトリの、GitHub の ID を引く関数。 */
type RepositoryIds = (productId: string, repository: string) => string | null;

// 回の間、プロダクトを1回ずつだけ読む `RepositoryIds`。登録の名前の書き戻しは、回の途中で起きても、この回の重なりの判断には使わない。
function repositoryIdsOf(deps: StartNextDeps): RepositoryIds {
  const products = new Map<
    string,
    ReturnType<StartNextDeps["products"]["findById"]>
  >();
  return (productId, repository) => {
    if (!products.has(productId)) {
      products.set(productId, deps.products.findById(productId));
    }
    return idOfRepository(products.get(productId), repository);
  };
}

// プロダクトに登録した、リポジトリの GitHub の ID。実行に写す。登録に ID がないか、プロダクトがなければ null。
// 名前は、大文字と小文字を区別しない(GitHub の表記と同じ)。
function repositoryIdOf(
  deps: StartNextDeps,
  productId: string,
  repository: string,
): string | null {
  return idOfRepository(deps.products.findById(productId), repository);
}

// 読んだプロダクトに登録した、リポジトリの GitHub の ID。登録に ID がないか、プロダクトがなければ null。
function idOfRepository(
  product: ReturnType<StartNextDeps["products"]["findById"]>,
  repository: string,
): string | null {
  const registered = product?.repositories.find(
    (candidate) =>
      candidate.fullName.toLowerCase() === repository.toLowerCase(),
  );
  return registered?.githubId ?? null;
}

// プロダクトに結んである拡張リポジトリ。結んでいないか、プロダクトがなければ null。
function extensionOf(
  deps: StartNextDeps,
  productId: string,
): ProductExtension | null {
  return deps.products.findById(productId)?.extension ?? null;
}

// 確かめた拡張リポジトリと、今結んであるものが、同じリポジトリか。GitHub の ID で比べる。
function sameExtension(
  checked: ProductExtension | null,
  current: ProductExtension | null,
): boolean {
  return checked?.githubId === current?.githubId;
}

// 調べている間に、タスクが消されるか、リポジトリや状態が変わっていれば、着手しない。
// ブランチを選ぶ間も待つので、その間に変わっていないかを、読み直して確かめる。
// 実行を先に足してから、タスクを進行中にする。足せずに投げても、タスクを進行中のまま残さないため。
async function start(
  deps: StartNextDeps,
  memory: Memory,
  candidate: ReadyCandidate,
  checked: CheckedExtension | null,
  settings: StartSettings,
): Promise<"started" | "skipped" | "resume"> {
  // `startNext` が読んだ後に、`hasConfig` の await(複製の同期と設定のファイルの読み出し)が挟まるので、ここで読み直す。
  // その間に、タスクが消されたか、使うリポジトリが変わったかに気づくため。種別の変化は、ブランチを選んだ後の読み直しと比べて気づく。
  const first = snapshot(deps, candidate);
  if (first === undefined) return "skipped";
  // 回数以上の接尾辞だけを試す。残っている origin のブランチと同じ名前では、push が断られ、エージェントの作業を払った後に失敗するため。
  // 同じ DB の番号の振り直しや、別の DB が同じリポジトリを使うときに、名前がぶつかる。
  const branch = await firstFreeBranch(
    deps.git,
    candidate.repository,
    (suffix) => branchName(first.item.kind, first.item.number, suffix),
    first.attempt,
  );
  const now = snapshot(deps, candidate);
  if (now?.item.kind !== first.item.kind || now.attempt !== first.attempt) {
    return "skipped";
  }
  // 確かめの途中で「再開」を押されたら、着手待ちのタスクより先に、この回で再開する。
  // 押したときの確かめの催促は、この回の直後に流れるので、それを待つと、着手待ちのタスクに枠を取られるため。
  // 修正依頼と入力待ちの続きも同じ。人が頼んだ作業は、着手待ちのタスクより先に始める。
  // 枠を使っている実行のせいで始められない作業は、着手待ちのタスクを止めない。
  const works = readyHumanWork(deps, memory, livePausedRuns(deps), settings);
  if (startableWork(works, "all").length > 0) return "resume";
  // 重なりを、実行を足す直前に、もう一度確かめる。候補を選んだ後に、次のことが変わりうるため。
  // - GitHub の確かめの間に、同じ PR を直す作業が並んだ
  // - 読み直した設定が、Docker を使うものに変わっていた。VM を使う準備も、足りないかもしれない
  const wait = occupancyWaitOf({
    candidate: candidatePlacement(deps, candidate, repositoryIdsOf(deps)),
    occupied: listOccupyingRuns(deps),
    writeLimit: settings.parallelWrites,
    dockerLimit: settings.parallelDockerRuns,
    dockerProblem: deps.docker.problem(),
    blockedPullRequests: blockedPullRequests(works),
    dockerClaimed: dockerIsClaimed(works),
  });
  if (wait !== undefined) {
    deps.blocks.setWait(candidate.id, wait);
    memory.occupancyMarked.add(candidate.id);
    return "skipped";
  }
  const { item, attempt } = now;
  // 確かめる間に、文が直されて判断を待つ状態に戻ったか、判断が始まったタスクは、着手しない。
  // タスクを読み直してから実行を足すまでに await はないので、この答えは、実行を足すときにも変わらない。
  if (needsPatternJudgement(item) || deps.patternJudging.isJudging(item.id)) {
    return "skipped";
  }
  // 確かめる間に、先の開始日時が付いたタスクも、着手しない。
  if (waitsForStartAfter(item.startAfter, deps.clock.now())) return "skipped";
  // 確かめた拡張リポジトリと、今結んであるものが違えば、確かめ直すまで着手しない。結び直しは、確かめの途中でもありうる。
  if (!sameExtension(checked, now.extension)) return "skipped";
  // 実行を足す直前にも確かめる。ここまでの await の間に、止める頼みが来たかもしれない。足した後では、止められない。
  if (deps.hold.active()) return "skipped";
  const runId = deps.ids.generate();
  const startedAt = deps.clock.now();
  deps.runs.add({
    id: runId,
    workItemId: item.id,
    attempt,
    repository: candidate.repository,
    repositoryId: repositoryIdOf(
      deps,
      candidate.productId,
      candidate.repository,
    ),
    branch,
    startedAt,
    // 確かめたときの今の名前と、判定したコミットを、実行に写す。以後、この実行は、そのコミットだけを複製から読む。
    // 監査(追加元が `audit`)には写さない。監査は、作る側のプロダクトの拡張から独立に、PR を見直すため。
    extensionRepository:
      item.source === "audit" ? null : (checked?.fullName ?? null),
    extensionSha: item.source === "audit" ? null : (checked?.sha ?? null),
    // タスクのパターンは、実行の間に選び直せるので、始めるときの値を実行に写す。実行の工程は、実行のパターンで決まる。
    pattern: patternOf(item),
    // 署名の設定は、実行の間に変えられるので、始めるときの値を実行に写す。
    commitSignature: deps.settings.get().commitSignature,
    // 確かめる間に変わっていても、着手するときのタスクの値を写す。
    recording: keepsRecording(item),
  });
  if (
    !deps.workItems.setStatus(item.id, "todo", "running", {
      at: startedAt,
      actor: "factory",
      reason: "start",
      runId,
    })
  ) {
    // 足した実行を進行中のまま残すと、次の着手が進行中の実行を待ち続けるため、失敗で閉じる。
    deps.runs.update(runId, {
      result: "failed",
      failureKind: "agent_error",
      failureDetail: CHANGED_BEFORE_START_DETAIL,
      finishedAt: deps.clock.now(),
    });
    return "skipped";
  }
  launch(deps, runId);
  return "started";
}
