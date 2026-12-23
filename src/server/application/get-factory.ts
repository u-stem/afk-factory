import { type Attention, listAttention } from "@/server/application/attention";
import type { AwayState } from "@/server/application/away-state";
import type { AwayView } from "@/server/application/away-summary";
import { LOGIN_CACHE_MS } from "@/server/application/cached-login-status";
import { commentIntakeOf } from "@/server/application/comment-intake-state";
import type { CleanReviewCompletion } from "@/server/application/complete-clean-review";
import { conflictAwaitsReview } from "@/server/application/conflict-review-wait";
import { createFactoryActivity } from "@/server/application/factory-activity";
import type { FactoryHold } from "@/server/application/factory-hold";
import { createFailureNotes } from "@/server/application/failure-notes";
import type { FindingFixHolds } from "@/server/application/finding-fix-holds";
import type { FindingFixProgress } from "@/server/application/finding-fix-progress";
import type {
  GithubIntakeStatus,
  GithubIntakeView,
} from "@/server/application/github-intake-status";
import type { InFlightWork } from "@/server/application/in-flight-work";
import { inReviewPullRequests } from "@/server/application/in-review-pull-requests";
import {
  countGateReviews,
  createStopResumes,
  livePausedRuns,
  usageLimitEndsMs,
} from "@/server/application/paused-runs";
import { listPendingChangeItems } from "@/server/application/pending-issue-changes";
import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { ChildProcesses } from "@/server/application/ports/child-processes";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type {
  FactoryStatus,
  LoginStatus,
} from "@/server/application/ports/factory-status";
import type { FixRereviewStore } from "@/server/application/ports/fix-rereview-store";
import type { InputRequestRepository } from "@/server/application/ports/input-request-repository";
import type { IssueIntakeStore } from "@/server/application/ports/issue-intake-store";
import type { PostMergeWatchStore } from "@/server/application/ports/post-merge-watch-store";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { ReplyPostStore } from "@/server/application/ports/reply-post-store";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { ServerVersion } from "@/server/application/ports/server-version";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { ProductExtensionChecks } from "@/server/application/product-extension-checks";
import type { PullRequestCi } from "@/server/application/pull-request-ci";
import type { PullRequestConflicts } from "@/server/application/pull-request-conflicts";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import type { ReviewOriginResolver } from "@/server/application/resolve-review-origin";
import type { RunControl } from "@/server/application/run-control";
import { MAX_FIXES } from "@/server/application/run-work-item-verify";
import {
  isAccessBlocked,
  type StartBlocks,
} from "@/server/application/start-blocks";
import {
  automatedWorkIdle,
  queuedRequestWillStart,
} from "@/server/application/start-conditions";
import type {
  StartIdleReason,
  StartState,
} from "@/server/application/start-state";
import {
  asksToResolveConflict,
  everyEntryAnswers,
} from "@/server/domain/change-request";
import type { FactorySettings } from "@/server/domain/factory-settings";
import { postMergeProblemOf } from "@/server/domain/post-merge";
import { judgePullRequestWait } from "@/server/domain/pull-request-wait";
import type { UpdateView } from "@/server/domain/update-run";
import { activeUsageLimitEndMs } from "@/server/domain/usage-limit";
import {
  blockingUsageWindow,
  type UsageWindow,
} from "@/server/domain/usage-window";

/** ファクトリー全体の今の状態。 */
type Factory = {
  readonly settings: FactorySettings;
  readonly login: LoginStatus & {
    /** ログインするために、端末で流すコマンド。 */
    readonly command: string;
  };
  /** 最後に知らされた利用の上限の状態。起動してからまだなければ null。 */
  readonly usage: RateLimitInfo | null;
  /**
   * 着手しなかった理由が新しく着手しない使用率(`usage_threshold`)のとき、ファクトリーが解けるのを待っている枠。
   * 使用率が閾値に達した枠のうち、解ける時刻が一番遅いもの。
   * 理由がほかのとき、枠が閾値に達していないとき、利用の状態を知らないときは null。
   * 人が頼んだ作業は閾値で控えないので、理由のないときは、閾値に達した枠があっても null にする。
   * 画面と CLI が、どの枠をいつまで待つのかを書くのに使う。
   */
  readonly usageBlockingWindow: UsageWindow | null;
  /**
   * 実行が進行中か、実行の流れが動いているか。項目が消えていれば、実行はないものとする。
   * 画面が、読み直しを続けるかを決めるのに使う。
   */
  readonly running: boolean;
  /**
   * サーバーが始めたものが、何か動いているか。更新の前に、何も止めずに済むかを決めるのに使う。
   *
   * 次のどれかが動いていれば真になる。
   * - 実行か、実行の流れ(`running`と同じ。止められない push から PR の作成までの区間も、流れが終わるまで含む)
   * - 子のプロセス(`ChildProcesses`)。claude、git、gh、betterleaks、setup と checks と mutation のコマンドが当たる。ログインを読む claude も含む
   * - 始めた仕事(`InFlightWork`)。見張りの1回と、判断と、状態を変える API の要求が、始まりから終わりまで当たる
   * 流れの集まり(`RunControl`)と子のプロセスの登録(`ProcessRegistry`)と仕事の数は別の仕組みなので、3つを見る。
   * 仕事の数は、子のプロセスの間の隙間を埋める。見張りの1回の中で、gh の呼び出しの間に子がいない間も、真のままにする。
   * 短い git と gh の呼び出しも数えるので、何もしていないように見えても、一瞬だけ真になることがある。
   * スリープの防止(`caffeinate`)は、動き続けるだけの子なので数えない。
   */
  readonly inFlight: boolean;
  /** 新しい作業の開始を止めている期限(UTC のミリ秒)。止めていなければ null。 */
  readonly holdUntilMs: number | null;
  /** 最後の着手の確かめが着手しなかった理由。まだ確かめていないか、最後に着手したなら null。 */
  readonly idleReason: StartIdleReason | null;
  /** 開いた PR が人の確認を待っている作業項目の数。確認待ちと、修正の実行が動いている項目を数える。 */
  readonly inReviewCount: number;
  /** 一時停止の作業項目の数。画面が、読み直しを続けるかを決めるのに使う。 */
  readonly pausedCount: number;
  /** 人の答えを待っている入力待ちの止まりの数。PR の確認待ちと一緒に、着手の上限に数える。 */
  readonly awaitingInputCount: number;
  /** 要件か設計の門で、人の承認を待っている実行の数。PR の確認待ちと入力待ちと一緒に、着手の上限に数える。 */
  readonly gateReviewCount: number;
  /**
   * 人が答えて、続きの実行を始める枠を待っている止まりの数。
   * 画面が、読み直しを続けるかを決めるのに使う。MCP の入口には出さない。
   */
  readonly inputQueuedCount: number;
  /**
   * 登録したリポジトリの設定のファイルを、まだ読んでいないか。画面が、読み直しを続けるかを決めるのに使う。
   * 読むまで、行は「設定のファイルがありません」と言えないので、自動進行が切れていても、読み終えた結果を出すために続ける。
   * 読めない理由(gh にログインしていない、枠が埋まっている、取り込めない)では、いつまでも続けない。
   * 結んだ拡張リポジトリの中身を、まだ読んでいないときも、同じに真にする。
   * 読んでいないリポジトリの、登録した時刻とサーバーを起こした時刻の遅い方から、`UNREAD_CONFIG_POLLING_MS` の間だけ、真にする。
   */
  readonly configsUnread: boolean;
  /** まだ解けていない利用の上限の、一番遅い解除の時刻(UTC のミリ秒)。上限に達していなければ null。 */
  readonly usageLimitEndsAtMs: number | null;
  /** エージェントに検証の失敗を直させる回数の上限。 */
  readonly fixLimit: number;
  /** 着手できない印のある作業項目。 */
  readonly blocked: ReturnType<StartBlocks["list"]>;
  /** 今、人の出番になっているもの。通知を出す元になる。 */
  readonly attention: readonly Attention[];
  /**
   * 確認待ちの項目の PR のうち、人が確かめられるようになったもの。`afkctl wait` が、項目を指さずに待つときと、`--for checkable` で待つときに読む。画面と MCP の入口には出さない。
   * 確かめられるのは、PR の先頭のコミットの CI が終わり(`PullRequestCi`)、PR 後のレビューが動いておらず並んでもおらず、修正依頼が並んでいないときである。
   * 修正の実行が動いている項目は、確認待ちでないので含まれない。
   */
  readonly checkablePullRequests: readonly CheckablePullRequest[];
  /** 動いているサーバーの版。起動のときに決めた値で、動いている間は変わらない。 */
  readonly version: ServerVersion;
  /**
   * 新しいリリースがあるかの状態と、画面から始めた更新の進み具合。画面だけが読む。MCP の入口には出さない。
   * 見張りが確かめた最後の結果で、確かめ終えていないときは `checking`、サービスとして動いていないときは `not-service` である。
   * 更新を予約しているときは `waiting`、更新が始まっているときは `updating`、最後の更新が失敗したときは `failed` である。
   */
  readonly update: UpdateView;
  /** ラベルを付けた Issue と PR の読み込みの様子。画面が、読んでいるか、最後に読んだ時刻、読めなかったかを示すために読む。 */
  readonly githubIntake: GithubIntakeView;
  /** 続いている離席の様子。離席中でなければ null。画面だけが読む。MCP の入口には出さない。 */
  readonly away: AwayView | null;
  /** 終えた離席があるか。最後の要約を開き直せるかを、画面が決めるのに使う。MCP の入口には出さない。 */
  readonly hasLastAway: boolean;
};

/**
 * 人が確かめられるようになった、確認待ちの項目の PR。
 *
 * `key` は、PR を作った実行と、PR の先頭のコミットで決める。修正で先頭が動けば、別の鍵になる。
 */
type CheckablePullRequest = {
  readonly key: string;
  readonly workItemId: string;
  /** 項目の番号。`afkctl` が項目を指す番号である。 */
  readonly workItemNumber: number;
  readonly title: string;
  readonly prNumber: number;
  /** PR のあるリポジトリの表記(`owner/name`)。 */
  readonly repository: string;
  /** PR の URL。PR を作った実行に記録がなければ null。 */
  readonly prUrl: string | null;
};

export type GetFactory = () => Promise<Factory>;

// 設定のファイルを読んでいないリポジトリを、画面が読み直しを続ける理由にする長さ(ミリ秒)。
// 登録の直後の着手の確かめが、取り込みを終えるのに十分で、読めない理由の間は、いつまでも続けない長さにする。
const UNREAD_CONFIG_POLLING_MS = 60 * 1000;

// マージのコミットの CI を待つ項目から、人に知らせる問題を持つものを選ぶ。
function mergeProblems(
  checks: ReturnType<PostMergeWatchStore["listChecking"]>,
  now: Date,
) {
  return checks.flatMap((check) => {
    const problem = postMergeProblemOf(
      { status: "merge_checking", ci: check.ci, mergedAt: check.mergedAt },
      now,
    );
    return problem === null
      ? []
      : [{ runId: check.runId, workItemId: check.workItemId, problem }];
  });
}

// まだ一度もログインを読めていないときの答え。
const UNREAD_LOGIN: LoginStatus = { loggedIn: false, expiresAt: null };

/**
 * ファクトリー全体の今の状態を返すユースケースを作る。
 *
 * ログインの答えは、最後に読んでから30秒の間は読み直さずに使い回す。
 * 30秒を過ぎたら読み直すが、読み終えるのを待たずに、前の答えを返す。
 * 画面の読み直しのたびに、claude の答えを待たせないため。
 * 待つのは、まだ一度もログインを読めていないときだけにする。
 * 重なった呼び出しは、1回の読み出しを分け合う。
 * 読めなかったとき(時間切れや、読み出しが投げたとき)は、前の答えを残す。一度も読めていなければ、ログインしていないと答える。
 * 読み出しの元(`status.login`)は、着手の確かめと分け合う使い回しの層(`createCachedLoginStatus`)を渡す。画面の状態の古さの上限は、docs/factory/limits.md にある。
 *
 * @param deps 動いているサーバーの版、新しいリリースの見張り、Issue と PR の読み込みの様子、設定と実行と作業項目と修正依頼の保存先、元の Issue の変化、PR の衝突の印、動いている流れ、直近に終わった実行、ファクトリーの外の状態、着手と同じ印と結果の置き場、PR の取り込みの次の時刻、時刻、ログインを読む時間の上限。
 *   プロダクトの保存先と設定のファイルの確かめの記憶は、設定のファイルをまだ読んでいないリポジトリがあるかを決めるのに使う。
 * @returns 設定、ログイン、利用の上限とその解除の時刻、進行中の実行か流れがあるか、着手しない理由、確認待ちと一時停止の数、直す回数の上限、着手できない印、人の出番(`listAttention`)、サーバーの版、新しいリリースの状態、Issue と PR の読み込みの様子を返す関数。
 */
export function createGetFactory(deps: {
  /** 動いているサーバーの版。起動のときに1度だけ読んだものを渡す。 */
  readonly version: ServerVersion;
  /** 新しいリリースと、画面から始めた更新の状態。今の状態を読むだけで、確かめには行かない。更新の記録を読む。 */
  readonly updates: { readonly view: () => Promise<UpdateView> };
  /** Issue と PR の読み込みの様子。メモリの置き場を読むだけで、GitHub には問い合わせない。 */
  readonly githubIntake: Pick<GithubIntakeStatus, "view">;
  /** 離席の今の状態。続いている離席の様子と、終えた離席の有無を読む。 */
  readonly away: Pick<AwayState, "current" | "hasLast">;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly status: Pick<
    FactoryStatus,
    "login" | "loginCommand" | "lastRateLimit"
  >;
  readonly runs: Pick<
    RunRepository,
    | "listRunning"
    | "listPaused"
    | "listFailedRevisionsInReview"
    | "listAnsweredRevisionsInReview"
    | "listInReview"
    | "listReported"
    | "listByWorkItem"
  >;
  readonly changeRequests: Pick<
    ChangeRequestRepository,
    "listMarksByPullRequest" | "findQueued" | "findByRunId"
  >;
  /** GitHub への返信の投稿の記録。止めた返信を、人の出番にするために読む。 */
  readonly posts: Pick<ReplyPostStore, "listHeld">;
  /** PR が既定のブランチと衝突している、PR を作った実行の印。PR の取り込みが付け外しするもの(`createPullRequestConflicts`)を渡す。 */
  readonly conflicts: Pick<PullRequestConflicts, "has" | "awaitsReview">;
  /** 並んでいる指摘だけの依頼の、ラベルの確かめの結果。衝突が、指摘の修正を待つだけかを決めるのに使う。 */
  readonly findingHolds: Pick<FindingFixHolds, "labelOf">;
  /** 確認待ちの PR の先頭のコミットの CI の進み具合。PR の取り込みが書くもの(`createPullRequestCi`)を渡す。 */
  readonly ci: Pick<PullRequestCi, "finishedHead">;
  /** 元の項目の PR の、PR 後のレビューの項目を引く。 */
  readonly reviewLinks: Pick<ReviewOriginResolver, "reviewOf">;
  /** 修正の実行が push した後の、再レビューの判断の記録。判断の前の間は、PR を確かめられるとしない。 */
  readonly fixRereviews: Pick<FixRereviewStore, "listByWorkItem">;
  readonly control: Pick<RunControl, "hasActive">;
  /** 直近に終わった実行。実行が終わるまで読み直さないもの(`createRecentFinishedRuns`)を渡す。 */
  readonly finishedRuns: { readonly recent: () => readonly Run[] };
  readonly workItems: Pick<
    WorkItemRepository,
    "findById" | "lastStatusChange" | "countByStatus" | "countOpenPullRequests"
  >;
  /** 入力待ちの止まり。答えを待っているものと、その数と、答えた後で枠を待っている数と、実行が止まった止まりを読む。 */
  readonly inputRequests: Pick<
    InputRequestRepository,
    "countUnanswered" | "countAnswered" | "listUnanswered" | "findByRunId"
  >;
  readonly products: Pick<
    ProductRepository,
    | "listRegisteredRepositories"
    | "listRepositoryRegistrations"
    | "listLiveExtensions"
  >;
  readonly configs: Pick<RepositoryConfigs, "last">;
  /** 拡張リポジトリの確かめの記憶。まだ読んでいない拡張リポジトリがあるかを決めるのに使う。 */
  readonly extensionChecks: Pick<
    ProductExtensionChecks,
    "last" | "requestedAt"
  >;
  /**
   * 確認待ちのレビューの項目が、指摘の修正を待っているかを決める読み。待っている間は、人の出番にしない。
   * 指摘を渡すかの判断がまだ書かれていないかも読む。書かれるまでは、PR を確かめられるとしない。
   */
  readonly findingFixes: Pick<
    FindingFixProgress,
    "waitOf" | "handoffUndecided"
  >;
  /** 確認待ちのレビューの項目が、指摘がなく、GitHub への投稿が片づくのを待っているかを決める読み。待っている間は、人の出番にしない。 */
  readonly cleanReviews: Pick<CleanReviewCompletion, "awaitsPost">;
  /** 元の Issue の変化。知らせる変化を持つ項目を、人の出番にするために、1回でまとめて読む。 */
  readonly issues: Pick<IssueIntakeStore, "listChanges">;
  /** マージのコミットの CI を待つ項目。CI の失敗と、終わらないまま長さが過ぎたものを、人の出番にするために読む。 */
  readonly postMerge: Pick<PostMergeWatchStore, "listChecking">;
  readonly blocks: StartBlocks;
  readonly state: Pick<StartState, "lastIdleReason">;
  /** 新しい作業の開始を止めている期限を読む。 */
  readonly hold: Pick<FactoryHold, "untilMs">;
  /** 動いている子のプロセスを数える。 */
  readonly processes: ChildProcesses;
  /** 始めた仕事(見張りの回、判断、状態を変える API の要求)を数える。子のプロセスがない間も、動いているとみなすため。 */
  readonly work: Pick<InFlightWork, "count">;
  readonly clock: Clock;
  /** ログインを読むのを諦めるミリ秒。画面の応答が間に合う長さにする。 */
  readonly loginTimeoutMs: number;
  readonly log: (message: string) => void;
}): GetFactory {
  // ログインの読み出しが投げたことの記録。
  const failures = createFailureNotes(deps.log);
  const login: {
    /** 最後に読めた答え。まだ読めていなければ null。 */
    known: LoginStatus | null;
    /** 最後に読み終えた時刻(ミリ秒)。読めなかったときも記録する。まだ読み終えていなければ null。 */
    readAt: number | null;
    /** 読んでいる途中の読み出し。 */
    reading: Promise<void> | null;
  } = { known: null, readAt: null, reading: null };

  // 読み出しが投げても、前の答えを残し、次の読み出しができるようにする。投げた答えは、読めなかった答えと同じに扱う。
  // 投げたまま返すと、待たずに読み直した呼び出し(`readLogin`)で、誰も受けない拒否になるため。
  function readAgain(): Promise<void> {
    login.reading ??= deps.status
      .login(deps.loginTimeoutMs)
      .then(
        (answer) => {
          failures.succeeded("login");
          if (answer !== undefined) login.known = answer;
        },
        (error: unknown) => {
          failures.failed(
            "login",
            "Failed to read the Claude Code login",
            error,
          );
        },
      )
      .finally(() => {
        login.readAt = deps.clock.now().getTime();
        login.reading = null;
      });
    return login.reading;
  }

  async function readLogin(): Promise<LoginStatus> {
    const stale =
      login.readAt === null ||
      deps.clock.now().getTime() - login.readAt >= LOGIN_CACHE_MS;
    const reading = stale ? readAgain() : undefined;
    if (login.known === null) await reading;
    return login.known ?? UNREAD_LOGIN;
  }

  // サーバーを起こした時刻。起こし直すと設定のファイルの記憶が消えるので、読み直すまでの間も、画面が読み直しを続ける起点にする。
  const startedAtMs = deps.clock.now().getTime();

  // 読んでいないリポジトリがあり、登録した時刻とサーバーを起こした時刻の遅い方から、`UNREAD_CONFIG_POLLING_MS` が経っていなければ真。
  // 時刻は、行と起動の事実から決める。この関数は何も覚えない。
  function configsUnread(): boolean {
    const unread = deps.products
      .listRegisteredRepositories()
      .filter((row) => deps.configs.last(row.fullName) === undefined);
    const now = deps.clock.now().getTime();
    const registrations = deps.products.listRepositoryRegistrations();
    return (
      unread.some((row) => {
        const since = Math.max(
          startedAtMs,
          registrations.get(row.id)?.getTime() ?? startedAtMs,
        );
        return now - since < UNREAD_CONFIG_POLLING_MS;
      }) || extensionsUnread(now)
    );
  }

  // 結んだ拡張リポジトリで、まだ読んでいないものがあり、確かめを頼まれた時刻(なければサーバーを起こした時刻)から、`UNREAD_CONFIG_POLLING_MS` が経っていなければ真。
  // 結んだ直後の画面が、確かめの結果を読み直せるようにするため。
  function extensionsUnread(now: number): boolean {
    return deps.products
      .listLiveExtensions()
      .some(
        ({ githubId }) =>
          deps.extensionChecks.last(githubId) === undefined &&
          now -
            Math.max(
              startedAtMs,
              deps.extensionChecks.requestedAt(githubId) ?? 0,
            ) <
            UNREAD_CONFIG_POLLING_MS,
      );
  }

  // GitHub のコメントの受け取りを、上限のために止めている、確認待ちの項目の PR。
  // 先頭が違うための止めは、ここに含めない。ほかの人が push したことは、人の出番ではないため。
  function pausedIntakes() {
    return inReviewPullRequests(deps.runs.listInReview())
      .filter(
        ({ run }) =>
          commentIntakeOf(deps, run.workItemId, run.id, null) ===
          "paused_limit",
      )
      .map(({ run }) => ({ originRunId: run.id, workItemId: run.workItemId }));
  }

  // 衝突の解消の依頼が、この PR に並んでいて、始まるか。始まる依頼は、解消を待てばよいので、人の出番にしない。
  // 始まるかは、詳細の衝突の知らせと同じ関数(`queuedRequestWillStart`)で決める。詳細は、レビューの指摘の扱いを待つ間も始まらないと言うが、ここでは始まるものとして数える。扱いが決まれば、ひとりでに始まるか、指摘に差し替わるため。
  // 自動進行が切れているか、使用率が高いか、利用の上限か、リポジトリを使えない印があれば、人が頼んでいない依頼は、いつ始まるか分からない。
  function resolutionWillStart(
    workItemId: string,
    originRunId: string,
    automatedIdle: ReturnType<typeof automatedWorkIdle>,
  ): boolean {
    const queued = deps.changeRequests.findQueued(workItemId);
    if (
      queued?.originRunId !== originRunId ||
      !asksToResolveConflict(queued.entries)
    ) {
      return false;
    }
    return queuedRequestWillStart({
      entries: queued.entries,
      automatedIdle,
      accessBlocked: isAccessBlocked(deps.blocks.get(workItemId)),
    });
  }

  // 答えだけで終えた修正の実行のうち、人の出番にするもの。
  // ファクトリーが並べた衝突の解消の依頼だけの実行が、衝突がもうなく、何もせずに終えたときは、知らせない。人が頼んでいないので、読む答えがないため。
  // 直さないと決めた終わり(`request_declined`)は、頼んだ人がいないときでも、知らせる。
  function answeredRevisions() {
    return deps.runs
      .listAnsweredRevisionsInReview()
      .filter(({ run, reason }) => {
        if (reason !== "request_answered") return true;
        const entries = deps.changeRequests.findByRunId(run.id)?.entries ?? [];
        return !(
          entries.length > 0 && everyEntryAnswers("isQueuedByFactory", entries)
        );
      });
  }

  // 既定のブランチと衝突している、確認待ちの項目の PR。
  // 衝突の解消の依頼が並んでいて、始まるときは含めない。始まらないとき(自動進行が切れて待っているときなど)は、含める。
  // レビューの指摘の扱いが決まれば自動の解消が始まる衝突と、渡した指摘の修正が始まるのを待つ衝突も、含めない(`conflictAwaitsReview`)。
  // 初期設定の項目も含める。初期設定の PR も衝突しうるので、`inReviewPullRequests` は使わない。
  // `listInReview` は確認待ちの項目だけを返す。印は取り込みの間隔(`PULL_REQUEST_INTERVAL_MS`)ごとにしか外れないので、確認待ちを離れた項目を、ここで外す。
  function conflictingPullRequests(
    automatedIdle: ReturnType<typeof automatedWorkIdle>,
  ) {
    const seen = new Set<string>();
    return deps.runs.listInReview().flatMap((run) => {
      // 新しい順に並ぶので、項目ごとに最新の実行を、今の PR を作った実行とする。
      if (seen.has(run.workItemId)) return [];
      seen.add(run.workItemId);
      return deps.conflicts.has(run.id) &&
        !resolutionWillStart(run.workItemId, run.id, automatedIdle) &&
        !conflictAwaitsReview(
          { ...deps, automatedIdle: () => automatedIdle },
          run.workItemId,
          run.id,
        )
        ? [{ originRunId: run.id, workItemId: run.workItemId }]
        : [];
    });
  }

  // 確認待ちの項目の PR のうち、人が確かめられるようになったもの(`Factory["checkablePullRequests"]`)。
  // CI の終わりを先に確かめ、終わっていない PR では、項目とレビューを引かない。
  function checkablePullRequests(
    findById: (id: string) => ReturnType<typeof deps.workItems.findById>,
    settings: FactorySettings,
  ): CheckablePullRequest[] {
    return inReviewPullRequests(deps.runs.listInReview()).flatMap(
      ({ run, number }) => {
        if (deps.ci.finishedHead(run.id) === undefined) return [];
        const item = findById(run.workItemId);
        if (item?.status !== "in_review") return [];
        const runs = deps.runs.listByWorkItem(item.id);
        // 最新の実行(修正の実行など)が、CI を最後に読んだ後に始まっていれば、その記録は使わない。
        // 取り込みを控える間か、取り込みの間隔の間に、修正が push して終わると、記録が前の先頭のまま残るため。
        const headSha = deps.ci.finishedHead(
          run.id,
          runs[0]?.startedAt.getTime(),
        );
        if (headSha === undefined) return [];
        const review = deps.reviewLinks.reviewOf(item, runs);
        // レビューか修正依頼を待つ間は、理由と、動くのが誰かによらず、確かめられるとしない。
        // 渡さないと決まるか、人が解かないと進まない指摘のときは、待たない。
        // 修正依頼が並ぶ PR でも、レビューの記録を読む。依頼だけを先に見て外すと、何を待つかの決まりが、関数の外にも残るため。
        const wait = judgePullRequestWait({
          review: review === null ? null : reviewWaitFacts(review, settings),
          changeRequest:
            deps.changeRequests.findQueued(item.id) === undefined
              ? null
              : // 待つものがあるかだけを見るので、始まるかは読まない。
                { startsByItself: null },
        });
        if (wait !== null) return [];
        return [
          {
            key: `checkable:${run.id}:${headSha}`,
            workItemId: item.id,
            workItemNumber: item.number,
            title: item.title,
            prNumber: number,
            repository: run.repository,
            prUrl: run.prUrl,
          },
        ];
      },
    );
  }

  // 確かめられる PR の判定に渡す、レビューの項目の材料。
  function reviewWaitFacts(
    review: NonNullable<ReturnType<typeof deps.reviewLinks.reviewOf>>,
    settings: FactorySettings,
  ): NonNullable<Parameters<typeof judgePullRequestWait>[0]["review"]> {
    // 最初に要るときに1回だけ読み、2つの材料で使い回す。何も待たない `reported` のレビューでは、どちらの材料も呼ばれるため。
    let latest: { readonly id: string | undefined } | undefined;
    const latestRunId = () => {
      latest ??= { id: deps.runs.listByWorkItem(review.id)[0]?.id };
      return latest.id;
    };
    return {
      status: review.status,
      // 待つものがあるかだけを見るので、始まるかは読まない。
      queue: null,
      // 待ちは、人の出番から外す判断と同じ関数(`waitOf`)で決める。
      findingFixWait: () => {
        const runId = latestRunId();
        return runId === undefined
          ? null
          : deps.findingFixes.waitOf({
              id: review.id,
              status: review.status,
              runId,
            });
      },
      undecided: {
        rereview: () => awaitsFixRereview(review.id, settings),
        handoff: () => {
          const runId = latestRunId();
          return (
            runId !== undefined && deps.findingFixes.handoffUndecided(runId)
          );
        },
      },
    };
  }

  // 修正の実行が push した後、再レビューを始めるかの判断を待っているか。
  // 判断の前は、レビューの項目が確認待ちのまま残るが、この後にレビューが並ぶかもしれない。
  // 2つの設定のどちらかが切れている間は、再レビューは始まらないので、待たない(`finding-fix-progress.ts` と同じ)。
  function awaitsFixRereview(
    reviewItemId: string,
    settings: FactorySettings,
  ): boolean {
    if (!settings.reviewFindingFix || !settings.pullRequestReview) return false;
    return [...deps.fixRereviews.listByWorkItem(reviewItemId).values()].some(
      (state) => state.kind === "pending",
    );
  }

  const activity = createFactoryActivity(deps);
  // 画面の行と同じ決まりで、自分では再開しなかった実行を知らせる。
  const stopResumes = createStopResumes(deps);

  return async () => {
    const paused = livePausedRuns({
      runs: deps.runs,
      workItems: deps.workItems,
    });
    // 人の出番を集める間に、同じ項目を2度は引かない。元の Issue の変化は、状態と名前の両方に、同じ項目を使う。
    const found = new Map<string, ReturnType<typeof deps.workItems.findById>>();
    const findById = (id: string) => {
      if (!found.has(id)) found.set(id, deps.workItems.findById(id));
      return found.get(id);
    };
    const idleReason = deps.state.lastIdleReason();
    // 修正の実行が動いている項目も、開いた PR を持つので数える(PR の確認待ちの上限と同じ数え方)。
    const inReviewCount = deps.workItems.countOpenPullRequests();
    const awaitingInputCount = deps.inputRequests.countUnanswered();
    const gateReviewCount = countGateReviews(paused);
    const settings = deps.settings.get();
    const usage = deps.status.lastRateLimit()?.info ?? null;
    // ログインの読み出しは、数秒かかることがある。実行と子のプロセスと止めを見るのは、読んだ後に、await を挟まずにまとめて行う。
    // 前に見ると、読む間に始まったものを、偽の「動いていない」として返してしまう。
    const login = {
      ...(await readLogin()),
      command: deps.status.loginCommand(),
    };
    // 更新の記録の読み出しも、await を挟むので、ここで済ませる。
    const update = await deps.updates.view();
    const running = activity.running();
    const inFlight = activity.inFlight();
    const holdUntilMs = deps.hold.untilMs();
    return {
      settings,
      login,
      usage,
      usageBlockingWindow:
        usage === null || idleReason !== "usage_threshold"
          ? null
          : (blockingUsageWindow(usage.windows, settings, deps.clock.now()) ??
            null),
      running,
      inFlight,
      holdUntilMs,
      idleReason,
      inReviewCount,
      pausedCount: deps.workItems.countByStatus("paused"),
      awaitingInputCount,
      gateReviewCount,
      inputQueuedCount: deps.inputRequests.countAnswered(),
      configsUnread: configsUnread(),
      usageLimitEndsAtMs: activeUsageLimitEndMs(
        usageLimitEndsMs(deps.status.lastRateLimit(), paused),
        deps.clock.now().getTime(),
      ),
      fixLimit: MAX_FIXES,
      blocked: deps.blocks.list(),
      attention: listAttention({
        idleReason,
        inReviewCount,
        awaitingInputCount,
        gateReviewCount,
        inputRequests: deps.inputRequests.listUnanswered(),
        pausedRuns: paused,
        stopResumes: stopResumes(),
        recentlyFinished: deps.finishedRuns.recent(),
        failedRevisions: deps.runs.listFailedRevisionsInReview(),
        answeredRevisions: answeredRevisions(),
        pausedIntakes: pausedIntakes(),
        heldReplies: deps.posts.listHeld(),
        // 指摘の修正かその後の再レビューを待っているレビューの項目は、人の出番ではない。
        // 指摘がなく、GitHub への投稿が片づくのを待っているレビューの項目も、片づけばファクトリーが完了にするので、人の出番ではない。
        // 投稿を待つ読みを先に流す。その読みは、軽い確かめ(レビューの項目か、報告に指摘がないか)から行い、指摘の修正の待ちは、最後に1回だけ読む。
        reportedRuns: deps.runs.listReported().filter(
          (run) =>
            !deps.cleanReviews.awaitsPost(run.workItemId) &&
            deps.findingFixes.waitOf({
              id: run.workItemId,
              status: "reported",
              runId: run.id,
            }) === null,
        ),
        conflictingPullRequests: conflictingPullRequests(
          automatedWorkIdle({
            rateLimit: deps.status.lastRateLimit(),
            settings,
            paused,
            now: deps.clock.now(),
          }),
        ),
        // 知らせるかの決めは、詳細と一覧と同じ関数にある。終わった項目は含まれない。
        issueChanges: listPendingChangeItems(
          deps.issues,
          (id) => findById(id)?.status,
        ),
        mergeProblems: mergeProblems(
          deps.postMerge.listChecking(),
          deps.clock.now(),
        ),
        stops: deps.inputRequests,
        workItems: { ...deps.workItems, findById },
      }),
      checkablePullRequests: checkablePullRequests(findById, settings),
      version: deps.version,
      update,
      githubIntake: deps.githubIntake.view(),
      away: deps.away.current(),
      hasLastAway: deps.away.hasLast(),
    };
  };
}
