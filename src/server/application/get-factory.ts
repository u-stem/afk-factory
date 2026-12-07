import { type Attention, listAttention } from "@/server/application/attention";
import { LOGIN_CACHE_MS } from "@/server/application/cached-login-status";
import {
  livePausedRuns,
  usageLimitEndsMs,
} from "@/server/application/paused-runs";
import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type {
  FactoryStatus,
  LoginStatus,
} from "@/server/application/ports/factory-status";
import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import {
  glanceOf,
  type PreparationEntry,
  readPreparationEntries,
} from "@/server/application/preparation-entries";
import { listPreparationSignals } from "@/server/application/preparation-signals";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import type { RunControl } from "@/server/application/run-control";
import { MAX_FIXES } from "@/server/application/run-work-item-verify";
import type { StartBlocks } from "@/server/application/start-blocks";
import type {
  StartIdleReason,
  StartState,
} from "@/server/application/start-state";
import type { FactorySettings } from "@/server/domain/factory-settings";
import { activeUsageLimitEndMs } from "@/server/domain/usage-limit";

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
   * 実行が進行中か、実行か案作りの流れが動いているか、人が頼んだ案作りが始まるのを待っているか。項目が消えていれば、実行はないものとする。
   * 画面が、読み直しを続けるかを決めるのに使う。
   * 頼んだ案作りを含めるのは、自動進行が切れていても、「作り直す」の後に読み直しを続け、案作りの結果を出すため。
   */
  readonly running: boolean;
  /**
   * 枠を使っている、リポジトリの準備の流れ。案を作っているなら `drafting`、承認した設定を確かめているなら `verifying`。
   * 作業項目の実行が枠を使っているときと、枠が空いているときは null。待機中の見出しの横の文が、着手を待つ理由を言うのに使う。
   */
  readonly preparing: "drafting" | "verifying" | null;
  /** 最後の着手の確かめが着手しなかった理由。まだ確かめていないか、最後に着手したなら null。 */
  readonly idleReason: StartIdleReason | null;
  /** 確認待ちの作業項目の数。 */
  readonly inReviewCount: number;
  /**
   * 最新の試みが PR の確認を待っている、登録したリポジトリの数。画面が、読み直しを続けるかを決めるのに使う。
   * 作業項目の確認待ちとは分けて数える。確認待ちの上限(`reviewBacklogLimit`)は、作業項目だけを数えるため。
   */
  readonly preparationsInReview: number;
  /** 一時停止の作業項目の数。画面が、読み直しを続けるかを決めるのに使う。 */
  readonly pausedCount: number;
  /**
   * 登録したリポジトリの設定のファイルを、まだ読んでいないか。画面が、読み直しを続けるかを決めるのに使う。
   * 読むまで、行は「設定のファイルがありません」と言えないので、自動進行が切れていても、読み終えた結果を出すために続ける。
   * 読めない理由(gh にログインしていない、枠が埋まっている、取り込めない)では、いつまでも続けない。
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
};

export type GetFactory = () => Promise<Factory>;

// 設定のファイルを読んでいないリポジトリを、画面が読み直しを続ける理由にする長さ(ミリ秒)。
// 登録の直後の着手の確かめが、取り込みを終えるのに十分で、読めない理由の間は、いつまでも続けない長さにする。
const UNREAD_CONFIG_POLLING_MS = 60 * 1000;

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
 * @param deps 設定と実行と作業項目の保存先、動いている流れ、直近に終わった実行、ファクトリーの外の状態、着手と同じ印と結果の置き場、時刻、ログインを読む時間の上限。
 *   プロダクトの保存先と、リポジトリの準備の試みの保存先は、リポジトリの準備の流れの状態(`glanceOf`)と、人の出番になっているリポジトリの準備(`listPreparationSignals`)を、1度の読みから導くのに使う。設定のファイルの確かめの記憶は、人の出番になっているリポジトリの準備を決めるのに使う。
 * @returns 設定、ログイン、利用の上限とその解除の時刻、進行中の実行か流れか頼んだ案作りがあるか、枠を使っているリポジトリの準備の流れ、着手しない理由、確認待ちと一時停止の数、PR の確認を待つリポジトリの準備の数、直す回数の上限、着手できない印、人の出番(`listAttention`)を返す関数。
 */
export function createGetFactory(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly status: Pick<
    FactoryStatus,
    "login" | "loginCommand" | "lastRateLimit"
  >;
  readonly runs: Pick<RunRepository, "findRunning" | "listPaused">;
  readonly control: Pick<RunControl, "hasActive">;
  /** 直近に終わった実行。実行が終わるまで読み直さないもの(`createRecentFinishedRuns`)を渡す。 */
  readonly finishedRuns: { readonly recent: () => readonly Run[] };
  readonly workItems: Pick<WorkItemRepository, "findById" | "countByStatus">;
  readonly products: Pick<
    ProductRepository,
    "list" | "listRegisteredRepositories" | "listRepositoryRegistrations"
  >;
  readonly preparations: Pick<PreparationRecords, "latest">;
  readonly configs: Pick<RepositoryConfigs, "last">;
  readonly blocks: StartBlocks;
  readonly state: Pick<StartState, "lastIdleReason">;
  readonly clock: Clock;
  /** ログインを読むのを諦めるミリ秒。画面の応答が間に合う長さにする。 */
  readonly loginTimeoutMs: number;
}): GetFactory {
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
          if (answer !== undefined) login.known = answer;
        },
        () => undefined,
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
  function configsUnread(entries: readonly PreparationEntry[]): boolean {
    const unread = entries.filter(
      ({ row }) => deps.configs.last(row.fullName) === undefined,
    );
    if (unread.length === 0) return false;
    const now = deps.clock.now().getTime();
    const registrations = deps.products.listRepositoryRegistrations();
    return unread.some(({ row }) => {
      const since = Math.max(
        startedAtMs,
        registrations.get(row.id)?.getTime() ?? startedAtMs,
      );
      return now - since < UNREAD_CONFIG_POLLING_MS;
    });
  }

  function hasRunning(): boolean {
    const run = deps.runs.findRunning();
    return (
      run !== undefined && deps.workItems.findById(run.workItemId) !== undefined
    );
  }

  return async () => {
    const paused = livePausedRuns({
      runs: deps.runs,
      workItems: deps.workItems,
    });
    // リポジトリの準備の見方は、すべて同じ読みから導く。5秒ごとに読まれるので、保存先を何度も引かない。
    const entries = readPreparationEntries(deps);
    const preparation = glanceOf(entries);
    const idleReason = deps.state.lastIdleReason();
    const inReviewCount = deps.workItems.countByStatus("in_review");
    return {
      settings: deps.settings.get(),
      login: { ...(await readLogin()), command: deps.status.loginCommand() },
      usage: deps.status.lastRateLimit()?.info ?? null,
      running:
        hasRunning() ||
        deps.control.hasActive() ||
        preparation.requestedDraft ||
        preparation.queuedVerification,
      preparing: preparation.holdingSlot,
      idleReason,
      inReviewCount,
      preparationsInReview: preparation.inReviewCount,
      pausedCount: deps.workItems.countByStatus("paused"),
      configsUnread: configsUnread(entries),
      usageLimitEndsAtMs: activeUsageLimitEndMs(
        usageLimitEndsMs(deps.status.lastRateLimit(), paused),
        deps.clock.now().getTime(),
      ),
      fixLimit: MAX_FIXES,
      blocked: deps.blocks.list(),
      attention: listAttention({
        idleReason,
        inReviewCount,
        preparations: listPreparationSignals(entries, deps.configs),
        pausedRuns: paused,
        recentlyFinished: deps.finishedRuns.recent(),
        workItems: deps.workItems,
      }),
    };
  };
}
