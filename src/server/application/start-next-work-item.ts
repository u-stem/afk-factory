import { CHANGED_BEFORE_START_DETAIL } from "@/server/application/aborted-runs";
import type { CheckBeforePush } from "@/server/application/check-before-push";
import type { CheckCiExposure } from "@/server/application/check-ci-exposure";
import type {
  CheckRepository,
  RepositoryCheckOutcome,
} from "@/server/application/check-repository";
import { firstFreeBranch } from "@/server/application/free-branch";
import {
  autoResumeAtMs,
  livePausedRuns,
  usageLimitEndsMs,
} from "@/server/application/paused-runs";
import type { CiExposureRecords } from "@/server/application/ports/ci-exposure-records";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import type { GhLogin } from "@/server/application/ports/gh-login";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { GithubRepositories } from "@/server/application/ports/github-repositories";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { LeakScanner } from "@/server/application/ports/leak-scanner";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { PrepareRepositories } from "@/server/application/prepare-repositories";
import {
  BLOCKED_RECHECK_MS,
  type ConfigRound,
  type RepositoryConfigs,
} from "@/server/application/repository-configs";
import type { RunControl } from "@/server/application/run-control";
import {
  checkPushNameRepository,
  productRepositories,
  runRepositoryTarget,
} from "@/server/application/run-repository-target";
import type { RunWorkItem } from "@/server/application/run-work-item";
import type {
  AccessBlock,
  StartBlocks,
} from "@/server/application/start-blocks";
import {
  ghFailureIdleReason,
  type StartIdleReason,
  type StartNextResult,
  type StartState,
} from "@/server/application/start-state";
import { holdsCiFiles } from "@/server/domain/ci-exposure";
import type { FactorySettings } from "@/server/domain/factory-settings";
import type { GhFailure } from "@/server/domain/gh-failure";
import {
  nextResume,
  nextWorkItem,
  type StartCandidate,
} from "@/server/domain/next-work-item";
import {
  isSameRepository,
  type RepositoryOwner,
} from "@/server/domain/repository-identity";
import { branchName, isCiPause } from "@/server/domain/run";
import { activeUsageLimitEndMs } from "@/server/domain/usage-limit";
import {
  isSetupKind,
  type WorkItem,
  type WorkItemStatus,
} from "@/server/domain/work-item";
import { effectiveRepository } from "@/server/domain/work-item-repository-choice";

export type StartNextWorkItem = () => Promise<StartNextResult>;

type StartNextDeps = {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly runs: Pick<
    RunRepository,
    "findRunning" | "listPaused" | "countByWorkItem" | "add" | "update"
  >;
  readonly workItems: Pick<
    WorkItemRepository,
    "listStartCandidates" | "findById" | "setStatus" | "countByStatus"
  >;
  readonly products: Pick<ProductRepository, "list" | "findById">;
  readonly status: Pick<FactoryStatus, "login" | "lastRateLimit">;
  readonly git: Pick<GitWorkspace, "branchTaken">;
  /** PR の作成と push に使う、利用者の gh のログイン。 */
  readonly ghLogin: GhLogin;
  /** push の前の走査に使う gitleaks。着手と再開の前に、起動できるかを確かめる。 */
  readonly leakScanner: Pick<LeakScanner, "available">;
  /** 使うリポジトリを、GitHub で確かめる。`.afk-factory/config.json` を読む前と、再開の前に使う。 */
  readonly checkRepository: CheckRepository;
  /** 使うリポジトリの CI を確かめる。リポジトリの確かめが通った後に、確かめた今の名前で使う。 */
  readonly checkCiExposure: CheckCiExposure;
  /** CI の確かめで止めた実行を、再開を試してよいか決めるために、リポジトリの CI の記録を読む。gh に問い合わせない。 */
  readonly ciRecords: Pick<CiExposureRecords, "findByName">;
  /**
   * push の直前の CI の確かめ。実行の流れと同じものを渡す。
   *
   * CI の確かめで止めた実行は、これが通るときだけ再開する。通らなければ、publish でまた止まるだけであるため。
   */
  readonly checkBeforePush: CheckBeforePush;
  /** 再開の前に、実行が動き始めたときの名前が、今どのリポジトリを指すかを引く。 */
  readonly github: Pick<GithubRepositories, "findByName">;
  /** 設定のファイルの確かめの記憶。確かめの回ごとに `beginRound` し、同じ回では同じリポジトリを1回だけ取り込む。 */
  readonly configs: Pick<RepositoryConfigs, "beginRound">;
  /** リポジトリの準備。確かめの始め、全リポジトリの設定のファイルの確かめ、案作りの選び出し。`configs` と同じ回を渡す。 */
  readonly preparation: Pick<
    PrepareRepositories,
    | "hasRequestedDraft"
    | "hasQueuedVerification"
    | "requeueCiBlocked"
    | "startVerification"
    | "checkConfigs"
    | "startDraft"
  >;
  readonly blocks: StartBlocks;
  /** 確かめの結果の記録先。画面が、着手しない理由を出すために読む。 */
  readonly state: Pick<StartState, "record">;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly runWorkItem: RunWorkItem;
  /** 止めた流れが、まだ動いていないかを見る。止めた流れが git の手順を終えるまで、次の流れを始めないため。 */
  readonly control: Pick<RunControl, "hasActive">;
  /** 着手した実行が終わった後に呼ぶ。失敗で終わったときも呼ぶ。続けて次の着手を確かめるため。 */
  readonly onRunSettled: () => void;
  /** 着手を止めない失敗を記録する。待たずに始めた実行が投げた例外と、複製を最新にできなかったリポジトリ。 */
  readonly onError: (error: unknown) => void;
};

/** リポジトリが決まった、着手の候補。プロダクトは、効いている値ではなく生の値。リポジトリが決まるのは、プロダクトがあるときだけである。 */
type ReadyCandidate = StartCandidate & {
  readonly productId: string;
  readonly repository: string;
};

/**
 * GitHub で確かめるリポジトリと、印を付ける作業項目。
 *
 * `skipCi` は、CI の確かめを通さないこと。初期設定の項目は、見つかったものを承認の画面で初めて人に見せるので、着手では CI を確かめない。
 * リポジトリを使ってよいかの確かめは、初期設定の項目も通す。
 */
type AccessTarget = {
  readonly workItemId: string;
  readonly productId: string | null;
  readonly repository: string;
  readonly skipCi: boolean;
};

/**
 * リポジトリと CI を確かめた答え。`denied` は、付ける印を持つ。
 *
 * `allowed` と `failed` は、リポジトリの確かめ(`checkRepository`)の答えと同じ形。CI を確かめられなかったときも `failed` にする。
 */
type TargetCheck =
  | Exclude<RepositoryCheckOutcome, { readonly kind: "denied" }>
  | { readonly kind: "denied"; readonly block: AccessBlock };

/** 同じ回で使い回す確かめの答えと、問い合わせたときの作業項目。使ってはいけない答えなら、その項目に印を付けてある。 */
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
// CI を確かめない確かめは、別の答えなので、鍵を分ける。同じ回に、CI を確かめる項目へ、CI を確かめない答えを使い回さないため。
function checkKey(target: AccessTarget): string {
  return `${target.productId ?? ""} ${target.repository} ${target.skipCi ? "skip-ci" : "ci"}`;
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
  readonly leakScannerAvailable: () => Promise<boolean>;
  /** 最後に、リポジトリを GitHub で確かめた時刻。覚えた結果を使ったときも記録する。鍵は `checkKey`。 */
  readonly checkedAt: Map<string, number>;
  /** 最後に、リポジトリを確かめられなかったことを知らせた時刻。確かめられると消す。 */
  readonly checkReportedAt: Map<string, number>;
  /**
   * CI の確かめで止めた実行の再開を試して、gh で確かめられなかった時刻。鍵は実行の ID。
   *
   * 確かめられないときは印を付けないので、印の確かめ直しの間隔(`recentlyBlocked`)では待てないため、別に覚える。
   * 確かめられた回と、一時停止でなくなった実行の分は消す。
   */
  readonly ciRetryFailedAt: Map<string, number>;
};

type RecordedRateLimit = ReturnType<FactoryStatus["lastRateLimit"]>;

// gh にログインしている答えを使い回す長さ。15秒ごとの確かめのたびに、gh を動かさないため。
const GH_LOGIN_CACHE_MS = 5 * 60 * 1000;

// gitleaks を起動できた答えを使い回す長さ。15秒ごとの確かめのたびに、gitleaks を動かさないため。
const LEAK_SCANNER_CACHE_MS = 5 * 60 * 1000;

/**
 * 次の作業項目に着手するユースケースを作る。
 *
 * 人が承認した確かめの順番待ちがあれば、何よりも先に、自動進行によらず始める(`preparation.startVerification`)。
 * 探す前に、CI の確かめで止めたリポジトリの準備のうち、CI の判断が済んだものを、確かめの順番待ちへ戻す(`preparation.requeueCiBlocked`)。
 * 確かめは、枠が空いていること、gh のログイン、gitleaks の起動だけを確かめる。エージェントを動かさないので、claude のログイン、利用の上限、新しく着手しない使用率、確認待ちの件数では控えない。
 * 確かめを始めなければ、ファクトリー全体の門(自動進行の設定、進行中の実行、claude のログイン、gh のログイン、gitleaks の起動)を確かめ、当たれば何もしない。
 * 門を通ったら、登録した全リポジトリの設定のファイルを確かめる(`preparation.checkConfigs`)。ファイルを読むだけなので、確認待ちと利用の上限より前に行う。
 * 自動進行が切れていて、頼まれた案作りもなければ、門で止まる。ただし、枠が空いていて gh にログインしていれば、設定のファイルだけは読む。画面の行が「設定のファイルがありません」と言うために要る。
 * 続けて、再開、案作り(`preparation.startDraft`)、作業項目の着手の順に、1つだけ始める。
 * 案作りは、利用の上限と5時間の枠の使用率では控え、確認待ちの件数では控えない。設定の PR は、作業項目の PR ではないため。
 * 人が「作り直す」で頼んだ案作りは、再開と同じく、自動進行が切れていても進める。
 * 作業項目の着手は、確認待ちの件数、利用の上限、5時間の枠の使用率の順に確かめ、当たれば着手しない。
 * gh のログインと gitleaks の起動は、通った答えだけを5分間使い回す。通らなかった答えは、次の回にすぐ確かめ直す。
 * 候補は、並び順の上から、リポジトリが決まった待機中の項目を選ぶ。
 * 選んだ項目のリポジトリは、設定のファイルを読む前に、GitHub で確かめる(`checkRepository`)。
 * 同じ回の中では、リポジトリごとに1回だけ確かめる。
 * 使ってはいけなければ、理由の印を付けて次の候補へ進む。名前が変わっていれば、新しい名前で進める。
 * 使ってよければ、続けて、確かめた今の名前で CI を確かめる(`checkCiExposure`)。判断が要れば、`ci_exposure` の印を付けて次の候補へ進む。
 * 再開の前も同じく確かめ、判断が要れば、再開せずに印を付ける。
 * gh で問い合わせられなければ、印を付けずに、その回の着手を見送る。
 * 着手できない印のある項目のリポジトリは、確かめてから3分の間、確かめ直さない。
 * 再開の前にも、作業項目が今使うリポジトリを確かめる。決まらなければ、実行が使うリポジトリを確かめる。使ってはいけなければ、再開せずに印を付ける。
 * 選んだ項目のリポジトリの `.afk-factory/config.json` は、ない、壊れている(JSON でないか形が合わない)、あるの3つに分ける。
 * ないか壊れていれば、それぞれの印(`missing_config`、`invalid_config`)を付けて次の候補へ進む。壊れている印は、形が合わない場所を持つ。
 * 設定のファイルの確かめと、その間隔は `repository-configs.ts` が受け持つ。
 * 着手では、ブランチを選び、実行を足し、作業項目を進行中にして、実行を待たずに始める。実行の終わりは、実行自身が記録する。
 * 実行が終わったら(失敗でも)、`onRunSettled` を呼ぶ。
 * ブランチは、複製のローカルにも origin にもない名前にする。ぶつかる名前は、次の接尾辞へ進む。
 * 選ぶ間に、項目のリポジトリや種別が変わっていれば、その項目には着手しない。
 * 「再開」を押された一時停止の実行を、押した順に、待機中のどの項目よりも先に再開する。
 * 再開は、自動進行が切れていても行い、確認待ちの上限と新しく着手しない使用率では控えない。
 * 再開しても、自動進行は入れない。
 * 利用の上限で一時停止した実行は、自動進行が入っていれば、解除の時刻を過ぎた後に再開する。
 * CI の確かめで止めた実行は、CI の印が外れたか、進め方が「止めずに進める」に変わったら、自動進行によらず再開を試す(`nextResume`)。
 * 試すときは、push の直前の確かめ(`checkBeforePush`)が通るときだけ再開する。CI の記録がなければ試さない。
 * 確かめの途中で「再開」を押されたら、待機中の項目に着手せず、その回で再開する。着手できる項目がなかったときも、その回で再開する。
 * 止めた流れが動いている間は、何も始めない。
 * 同時に呼ばれたら、1回の確かめの結果を分け合う。2件を始めず、同じ複製を重ねて fetch しないため。
 * 確かめの結果は、分け合った呼び出しの数によらず、1回だけ記録する。
 *
 * @param deps ports と、着手できない印の置き場、`main.ts` が渡す値。
 * @returns 着手した作業項目の ID か、案作りか確かめを始めたリポジトリの準備の試みの ID か、着手しなかった理由を返す関数。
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
    leakScannerAvailable: cachedPass(
      () => deps.leakScanner.available(),
      deps.clock,
      LEAK_SCANNER_CACHE_MS,
    ),
    checkedAt: new Map(),
    checkReportedAt: new Map(),
    ciRetryFailedAt: new Map(),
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

async function startNext(
  deps: StartNextDeps,
  memory: Memory,
): Promise<StartNextResult> {
  const paused = livePausedRuns(deps);
  // 記憶と印の片付けは、確かめを始める回でも行う。確かめが続く間に、古い記憶と印を残さないため。
  forgetUnpausedFailures(memory, paused);
  forgetHeldRunMarks(deps, paused);
  // CI の判断が済んだリポジトリの準備を、確かめの順番待ちへ戻してから、順番待ちを探す。人が「確かめて PR にする」を押し直さずに済むため。
  deps.preparation.requeueCiBlocked();
  if (deps.preparation.hasQueuedVerification()) {
    const verification = await startVerification(deps, memory);
    if (verification !== undefined) return verification;
  }
  const settings = deps.settings.get();
  const resume = resumeCandidate(deps, memory, paused, settings.autoRun);
  const resumable = resume !== undefined;
  // 人が「作り直す」で頼んだ案作りは、再開と同じく、自動進行が切れていても進める。
  // 自動進行が入っていれば、どのみち進むので、頼まれた案作りを探さない。
  const proceed =
    resumable || (!settings.autoRun && deps.preparation.hasRequestedDraft());
  const gate = await factoryGate(deps, memory, settings, proceed);
  if (gate !== undefined) {
    // 自動進行が切れていても、設定のファイルは読む。行が「設定のファイルがありません」と言えるのは、読んだ後だけであるため。
    if (gate === "auto_run_off") await readConfigsOnly(deps, memory);
    return { idle: gate };
  }
  // 設定のファイルの確かめは、ファイルを読むだけなので、確認待ちと利用の上限より前に行う。案作りの判断の材料を先に揃えるため。
  // 案作りと作業項目の着手も同じ回を使い、この回で取り込んだリポジトリを取り込み直さない。
  const round = deps.configs.beginRound();
  await deps.preparation.checkConfigs(round);
  const usage = usageIdle(deps, settings, paused, resumable);
  if (resumable) {
    return usage === undefined
      ? resumeOrIdle(deps, memory, settings.autoRun)
      : { idle: usage };
  }
  // 案作りは、確認待ちの上限では控えない。設定の PR は、作業項目の PR ではないため。
  if (usage === undefined) {
    const drafting = await deps.preparation.startDraft(round, settings.autoRun);
    if (drafting !== undefined) return { drafting };
  }
  // ここで自動進行が切れているのは、人が頼んだ案作りがあるときだけである。それを控えた利用の理由があれば、そちらを出す。
  if (!settings.autoRun) return { idle: usage ?? "auto_run_off" };
  if (
    deps.workItems.countByStatus("in_review") >= settings.reviewBacklogLimit
  ) {
    return { idle: "review_backlog" };
  }
  if (usage !== undefined) return { idle: usage };
  const candidates = readyCandidates(deps);
  forgetStaleBlocks(deps.blocks, candidates, paused);
  const unthrottled = syncedAnyway(deps.blocks, candidates);
  const skipped = new Set<string>();
  const checks = new Map<string, RoundCheck>();
  for (;;) {
    const id = nextWorkItem(candidates, skipped);
    const candidate = candidates.find((ready) => ready.id === id);
    // 着手できる項目がなくても、確かめの途中で「再開」を押されていれば、この回で再開する。
    // 押したときの確かめの催促は、この回に重なって飛ばされるので、次の回まで待たせないため。
    if (candidate === undefined) {
      return resumeOrIdle(deps, memory, settings.autoRun);
    }
    skipped.add(candidate.id);
    // 初期設定の項目は、同じリポジトリの別の初期設定が進んでいる間は着手しない。足す PR を2本作らないため。
    // GitHub に問い合わせる前に決められるので、先に確かめる。
    if (setupInProgress(deps, candidates, candidate)) {
      deps.blocks.set(candidate.id, {
        reason: "setup_in_progress",
        repository: candidate.repository,
      });
      continue;
    }
    if (deps.blocks.get(candidate.id)?.reason === "setup_in_progress") {
      deps.blocks.delete(candidate.id);
    }
    const access = await checkAccess(
      deps,
      memory,
      {
        workItemId: candidate.id,
        productId: candidate.productId,
        repository: candidate.repository,
        skipCi: isSetupKind(candidate.kind),
      },
      checks,
      unthrottled,
      "start",
    );
    if (access.kind === "failed") {
      return { idle: ghFailureIdleReason(access.failure) };
    }
    if (access.kind === "blocked") continue;
    // 改名していれば、新しい名前で複製し、実行を足す。保存先は、確かめと同じトランザクションで名前を書き戻している。
    const ready = { ...candidate, repository: access.repository };
    // 書き戻したとは決めつけず、保存先から読み直した名前と突き合わせる。
    // 新しい名前を同じプロダクトの別のリポジトリの行が持つと、保存先は書き戻さず、項目は古い名前のまま残る。
    // 2つの名前は別のリポジトリを指しうるので、その回は複製も印もせずに次の候補へ進む。
    if (snapshot(deps, ready) === undefined) continue;
    if (!(await hasConfig(deps, round, ready, unthrottled))) continue;
    const outcome = await start(deps, memory, ready, settings.autoRun);
    if (outcome === "started") return { started: candidate.id };
    if (outcome === "resume") {
      return resumeOrIdle(deps, memory, settings.autoRun);
    }
  }
}

// 初期設定の待機中の項目が、同じリポジトリの別の初期設定に、先を越されているかを答える。
// 先を越すのは、進行中、一時停止、確認待ちの初期設定の項目である。完了、中止、失敗の項目は、設定のファイルがまだなければ、足し直せるので数えない。
// 待機中の項目どうしは、並び順の先のものが先に着手するので、後の待機中の項目は、先の項目を止めない。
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

// 初期設定の項目が先を越される状態。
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
  const name = candidate.repository.toLowerCase();
  const row = deps.products
    .findById(candidate.productId)
    ?.repositories.find(
      (registered) => registered.fullName.toLowerCase() === name,
    );
  return { githubId: row?.githubId ?? null, fullName: candidate.repository };
}

// 自動進行が切れている回に、登録した全リポジトリの設定のファイルを読む。何も始めない。
// 枠を使っている間と、gh にログインしていない間は読まない。複製の取り込みは、進行中の実行と同じ複製に触れ、gh の認証を使うため。
async function readConfigsOnly(
  deps: StartNextDeps,
  memory: Pick<Memory, "sweepGhLoggedIn">,
): Promise<void> {
  if (slotTaken(deps) || !(await memory.sweepGhLoggedIn())) return;
  await deps.preparation.checkConfigs(deps.configs.beginRound());
}

// 確かめの順番待ちを始める。始めなければ(門を通った後に、中止された) undefined を返し、今の流れに任せる。
// 確かめは push と PR に gh と gitleaks を使い、エージェントは動かさない。
async function startVerification(
  deps: StartNextDeps,
  memory: Pick<Memory, "ghLoggedIn" | "leakScannerAvailable">,
): Promise<StartNextResult | undefined> {
  if (slotTaken(deps)) return { idle: "busy" };
  const tools = await pushToolsIdle(memory);
  if (tools !== undefined) return { idle: tools };
  const verifying = deps.preparation.startVerification();
  return verifying === undefined ? undefined : { verifying };
}

// 一時停止で止めた流れは、git の clone や worktree の手順を終えるまで動き続ける。その間は、枠を使っているとみなす。
// 案作りと確かめも、`RunControl` に登録して動くので、ここで枠を使っているとみなす。
function slotTaken(deps: StartNextDeps): boolean {
  return deps.runs.findRunning() !== undefined || deps.control.hasActive();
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

// 案作りも作業項目も始めない、ファクトリー全体の理由。
// `proceed` は、自動進行が切れていても進めるか(「再開」を押された実行か、人が頼んだ案作りがある)。
async function factoryGate(
  deps: StartNextDeps,
  memory: Pick<Memory, "ghLoggedIn" | "leakScannerAvailable">,
  settings: FactorySettings,
  proceed: boolean,
): Promise<StartIdleReason | undefined> {
  // 人が頼んだものは、利用者が続けると決めたので、自動進行が切れていても進める。
  if (!settings.autoRun && !proceed) return "auto_run_off";
  if (slotTaken(deps)) return "busy";
  const login = await deps.status.login();
  // 読めないログインでは着手できないので、ログインしていないときと同じに扱う。
  if (login === undefined || !login.loggedIn) return "not_logged_in";
  if (
    login.expiresAt !== null &&
    login.expiresAt.getTime() <= deps.clock.now().getTime()
  ) {
    return "login_expired";
  }
  return pushToolsIdle(memory);
}

// エージェントを動かすことを控える、利用の理由。
// 再開は、新しい作業ではなく、進めていた作業の続きなので、使用率では控えない。
function usageIdle(
  deps: StartNextDeps,
  settings: FactorySettings,
  paused: readonly Run[],
  resumable: boolean,
): "usage_limited" | "usage_threshold" | undefined {
  const now = deps.clock.now();
  const rateLimit = deps.status.lastRateLimit();
  // 利用の上限は、最後の知らせと、利用の上限で一時停止した実行の両方から見る。起こし直してメモリの知らせが消えても、解除まで控えるため。
  // 始めても、同じ上限ですぐ止まるため。
  if (
    activeUsageLimitEndMs(
      usageLimitEndsMs(rateLimit, paused),
      now.getTime(),
    ) !== null
  ) {
    return "usage_limited";
  }
  if (
    !resumable &&
    overUsageThreshold(rateLimit, settings.usageThresholdPercent, now)
  ) {
    return "usage_threshold";
  }
  return undefined;
}

// 再開する実行を選ぶ。止めた流れが動いている間は、`factoryGate` が着手を控えるので、同じ worktree を2つの流れで使うことはない。
// 再開の前の確かめで使ってはいけないと分かった実行は、確かめ直しの間隔の間、選ばない。待機中の項目への着手を止めないため。
function resumeCandidate(
  deps: StartNextDeps,
  memory: Memory,
  paused: readonly Run[],
  autoRun: boolean,
): Run | undefined {
  const eligible = paused.filter((run) => {
    const target = resumeTarget(deps, run);
    return !recentlyBlocked(deps, memory, target, NO_REPOSITORIES);
  });
  const id = nextResume(
    eligible.map((run) => ({
      runId: run.id,
      requestedAtMs: run.resumeRequestedAt?.getTime() ?? null,
      autoResumeAtMs: autoResumeAtMs(run),
      ciRetryAtMs: ciRetryAtMs(deps, memory, run),
    })),
    autoRun,
    deps.clock.now().getTime(),
  );
  return eligible.find((run) => run.id === id);
}

// CI の確かめで止めた実行を、再開を試してよくなる時刻。試さない実行なら null。
// どちらの理由も、push の直前の確かめと同じ決め方(`runRepositoryTarget`)で引いた CI の記録がなければ試さない。
// その確かめは、記録がなければ必ず止めるので、試しても再開できないため。人が登録し直すか、プロダクトを直すか、中止するまで待つ。
// `ci_exposure` は、CI の印が外れていれば止めた時刻(すぐ)にする。
// 印が残っていれば、最後に確かめた時刻と止めた時刻の遅い方から `BLOCKED_RECHECK_MS` の後にする。
// 着手の前の古い確かめの時刻から数えると、publish で止めた直後の回に、すぐ試してしまうため。
// 着手できない待機中の項目を確かめ直すのと同じ間隔にする。サーバーを起こし直して印が消えたときは、すぐ試し、確かめ直して印を付け直す。
// `ci_files_changed` は、記録がもう CI のファイルの変更を止めない(`holdsCiFiles`。「止めずに進める」か、Actions が無効)ときだけ、すぐ試す。
// どちらも、前に試して gh で確かめられなかったら、その時刻から `BLOCKED_RECHECK_MS` の間は試さない。
// 確かめられた回の時刻では待たない。人が印を外したら、すぐ試すため。
// 止めた時刻のない一時停止はないが、あれば 0 とみなす(`Number(null)` は 0)。
function ciRetryAtMs(
  deps: StartNextDeps,
  memory: Memory,
  run: Run,
): number | null {
  if (!isCiPause(run.pauseReason)) return null;
  const record = ciRecordOf(deps, run);
  if (record === undefined) return null;
  const pausedAtMs = Number(run.pausedAt);
  const failedAt = memory.ciRetryFailedAt.get(run.id);
  const earliestMs =
    failedAt === undefined
      ? pausedAtMs
      : Math.max(pausedAtMs, failedAt + BLOCKED_RECHECK_MS);
  if (run.pauseReason === "ci_files_changed") {
    return holdsCiFiles(record.check, record.acceptance) ? null : earliestMs;
  }
  if (deps.blocks.get(run.workItemId) === undefined) return earliestMs;
  return Math.max(
    earliestMs,
    Math.max(
      memory.checkedAt.get(checkKey(resumeTarget(deps, run))) ?? 0,
      pausedAtMs,
    ) + BLOCKED_RECHECK_MS,
  );
}

// 実行の CI の記録を、push の直前の確かめと同じ決め方(`runRepositoryTarget`)で引く。
function ciRecordOf(deps: StartNextDeps, run: Run) {
  const target = resumeTarget(deps, run);
  return target.productId === null
    ? undefined
    : deps.ciRecords.findByName(target.productId, target.repository);
}

// CI のファイルの変更で止めた実行の、リポジトリの行を持たない CI の印を外す。記録がまだ止める進め方のときだけ外す。
// その印は、前に再開を試したときに、push の前の確かめが付けたもの(gh の失敗、改名の後など)である。
// 受け入れと確かめ直しは、行の ID で印を外すので、この印は外れない。
// 止める進め方のままなら、ファクトリーは再開を試さず(`ciRetryAtMs`)、印は「承認して進める」を待つ節の横に古いまま残る。
// 外しても、承認した後の publish が、push の前の確かめを改めて通す。
function forgetHeldRunMarks(deps: StartNextDeps, paused: readonly Run[]) {
  for (const run of paused) {
    if (run.pauseReason !== "ci_files_changed") continue;
    const block = deps.blocks.get(run.workItemId);
    if (block?.reason !== "ci_exposure" || block.repositoryId !== null) {
      continue;
    }
    const record = ciRecordOf(deps, run);
    if (record !== undefined && holdsCiFiles(record.check, record.acceptance)) {
      deps.blocks.delete(run.workItemId);
    }
  }
}

// 一時停止でなくなった実行の、確かめられなかった時刻を消す。
function forgetUnpausedFailures(memory: Memory, paused: readonly Run[]): void {
  const ids = new Set(paused.map((run) => run.id));
  for (const runId of memory.ciRetryFailedAt.keys()) {
    if (!ids.has(runId)) memory.ciRetryFailedAt.delete(runId);
  }
}

// 再開を試した実行で、gh で確かめられたかを覚える。確かめられなければ、その回は再開も着手もしない。
function rememberRetryCheck(
  deps: StartNextDeps,
  memory: Memory,
  run: Run,
  failed: boolean,
): void {
  if (failed) {
    memory.ciRetryFailedAt.set(run.id, deps.clock.now().getTime());
  } else {
    memory.ciRetryFailedAt.delete(run.id);
  }
}

// CI の確かめで止めた実行を、push の直前の確かめが通るときだけ再開してよいとする。
// 理由 `ci_exposure` は、「再開」を押されていても確かめる。通らなければ、publish でまた止まるだけであるため。
// 理由 `ci_files_changed` は、ファクトリーが試すときだけ確かめ、CI のファイルの変更を止めないと答えたときだけ再開する。
// 「承認して進める」で頼まれた再開は確かめない。承認したコミットなら、止めずに push するため。
// 確かめが止めたときは、作業項目に CI の印が付いている。印のある項目は `BLOCKED_RECHECK_MS` の間、再開の候補にしない(`recentlyBlocked`)。
async function passesPushGate(deps: StartNextDeps, run: Run): Promise<boolean> {
  const held =
    run.pauseReason === "ci_files_changed" && run.resumeRequestedAt === null;
  if (run.pauseReason !== "ci_exposure" && !held) return true;
  const outcome = await deps.checkBeforePush(run);
  if (outcome.kind === "blocked") return false;
  return !(held && outcome.holdCiFiles);
}

// 再開する実行を、書く直前に読み直して選び直す。確かめの await の間に中止して元に戻されると、
// 「再開」を押した時刻と利用の上限の解除の時刻が消え、前に読んだ実行のままでは、頼まれていない再開をするため。
// 再開の前に、実行が使うリポジトリを確かめる(`resumeTarget`)。実行は、動き始めたときの名前のまま続ける。
async function resumeOrIdle(
  deps: StartNextDeps,
  memory: Memory,
  autoRun: boolean,
): Promise<StartNextResult> {
  const run = resumeCandidate(deps, memory, livePausedRuns(deps), autoRun);
  if (run === undefined) return { idle: "nothing_to_start" };
  const access = await checkAccess(
    deps,
    memory,
    resumeTarget(deps, run),
    new Map(),
    NO_REPOSITORIES,
    "resume",
  );
  rememberRetryCheck(deps, memory, run, access.kind === "failed");
  if (access.kind === "failed") {
    return { idle: ghFailureIdleReason(access.failure) };
  }
  if (access.kind === "blocked") return { idle: "nothing_to_start" };
  const runName = await checkRunName(deps, memory, run, access);
  rememberRetryCheck(deps, memory, run, runName.kind === "failed");
  if (runName.kind === "failed") {
    return { idle: ghFailureIdleReason(runName.failure) };
  }
  if (runName.kind === "blocked") return { idle: "nothing_to_start" };
  if (!(await passesPushGate(deps, run))) return { idle: "nothing_to_start" };
  // 印は、実行の名前まで確かめてから外す。途中で外すと、同じ印を付け直すまでの間、画面から印が消えるため。
  clearAccessBlock(deps, run.workItemId);
  const again = resumeCandidate(deps, memory, livePausedRuns(deps), autoRun);
  return again?.id === run.id && resumeRun(deps, again)
    ? { started: run.workItemId }
    : { idle: "nothing_to_start" };
}

// 再開の前に確かめるリポジトリを決める(`runRepositoryTarget`。push の直前の確かめと同じ決め方)。
// 今の名前なら保存した行に当たり、GitHub の ID で引けるので、GitHub が古い名前から転送するかに頼らない。
// 呼ぶのは `livePausedRuns` が返した実行だけで、作業項目は必ずある。
// 初期設定の実行も、再開の前に CI を確かめない。承認を待つ間に再開できなくなるため。push の直前の確かめは、再開してから通る。
function resumeTarget(deps: StartNextDeps, run: Run): AccessTarget {
  const kind = deps.workItems.findById(run.workItemId)?.kind;
  return {
    workItemId: run.workItemId,
    ...runRepositoryTarget(deps, run),
    skipCi: kind !== undefined && isSetupKind(kind),
  };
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
        skipCi: false,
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
// 作業項目と実行は、1つのトランザクションで移す。移せなければ(読み直す間に状態が変わったなど)、どちらも一時停止のまま残す。
function resumeRun(deps: StartNextDeps, run: Run): boolean {
  const now = deps.clock.now();
  // 「再開」を押された実行は人の、利用の上限の解除と CI の印の外れで再開した実行はファクトリーの移り変わりとして残す。
  const requested = run.resumeRequestedAt !== null;
  const reason = requested
    ? "resume"
    : isCiPause(run.pauseReason)
      ? "ci_cleared"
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

// 5時間の枠の使用率が、設定の値以上で、その枠がまだ解けていないかを答える。
// 使用率か解除の時刻が知らされていなければ、着手してよいとみなす。
// 解除の時刻が分からないまま待つと、着手しない間は新しい知らせも届かず、起こし直すまで止まり続けるため。
function overUsageThreshold(
  rateLimit: RecordedRateLimit,
  thresholdPercent: number,
  now: Date,
): boolean {
  const info = rateLimit?.info;
  if (info?.fiveHourUtilization == null || info.fiveHourResetsAt === null) {
    return false;
  }
  // 解除の時刻を過ぎた枠は、使用率を 0 とみなす。
  if (info.fiveHourResetsAt.getTime() <= now.getTime()) return false;
  // 割合どうしで比べる。百分率に直すと、0.57 * 100 が 57 を下回るなど、丸めで食い違うため。
  return info.fiveHourUtilization >= thresholdPercent / 100;
}

// 実際に使うリポジトリを当て、決まらない項目を除く。
function readyCandidates(deps: StartNextDeps): readonly ReadyCandidate[] {
  const repositories = new Map(
    deps.products
      .list()
      .map((product) => [product.id, product.repositories] as const),
  );
  return deps.workItems.listStartCandidates().flatMap((candidate) => {
    const { productId } = candidate;
    if (productId === null) return [];
    const repository = effectiveRepository(
      candidate.repository,
      repositories.get(productId),
    );
    return repository === null ? [] : [{ ...candidate, productId, repository }];
  });
}

// 消えた項目や、リポジトリが決まらなくなった項目の印を外す。画面に古い理由を出さないため。
// 一時停止の項目の印は残す。再開の前の確かめが付けた印で、再開できない理由を画面に出すため。
function forgetStaleBlocks(
  blocks: StartBlocks,
  candidates: readonly ReadyCandidate[],
  paused: readonly Run[],
): void {
  const kept = new Set([
    ...candidates
      .filter((candidate) => candidate.status === "todo")
      .map((candidate) => candidate.id),
    ...paused.map((run) => run.workItemId),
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
      new Error(`could not check ${repository} on GitHub: ${checked.failure}`),
    );
  }
}

// 着手できない印のある項目は、使うリポジトリを確かめてから `BLOCKED_RECHECK_MS` の間、確かめ直さない。
// ただし、この回にどのみち確かめるリポジトリ(`unthrottled`)は待たない。
function recentlyBlocked(
  deps: StartNextDeps,
  memory: Memory,
  target: AccessTarget,
  unthrottled: ReadonlySet<string>,
): boolean {
  if (deps.blocks.get(target.workItemId) === undefined) return false;
  if (unthrottled.has(target.repository)) return false;
  const checkedAt = memory.checkedAt.get(checkKey(target));
  return (
    checkedAt !== undefined &&
    deps.clock.now().getTime() - checkedAt < BLOCKED_RECHECK_MS
  );
}

// 使うリポジトリと CI を確かめ、印を付け外しする。同じ回の答えは、プロダクトとリポジトリごとに `checks` で使い回す。
// 問い合わせた項目の印は、答えを受け取ったのと同じ続きで付ける(`checkTarget`)。
// ここで付けると、`checkTarget` から戻るのを待つ間に受け入れが外した CI の印を、古い答えで付け直してしまうため。
// 同じ回で使い回した答えでは、ここで付ける。使い回せるかは、`roundAnswer` が決める。
// 着手(`start`)では、使ってよければ、リポジトリと CI の印を外す。設定のファイルの印は、`hasConfig` が受け持つ。
// CI の覚えた結果を使った答えは印を外さないので、ここで外す。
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
// 使ってはいけない答えは、問い合わせた項目の印が、そのとき付けたままの間だけ使い回す。
// 印が変わっていれば、待つ間に人が CI を受け入れたか確かめ直したので、問い合わせ直して、その結果を映す。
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

// 使うリポジトリを GitHub で確かめ、使ってよければ、続けて CI を確かめる。使ってはいけなければ、項目に印を付ける。
// CI は、確かめた今の名前と ID で引く。改名の後は、保存した行も新しい名前に書き戻してあるため。
// 再開(`resume`)では、どちらも覚えた結果を使わない。
async function checkTarget(
  deps: StartNextDeps,
  target: AccessTarget,
  mode: "start" | "resume",
): Promise<TargetCheck> {
  const reuse = mode === "start";
  const checked = await deps.checkRepository(
    target.productId,
    target.repository,
    { reuse },
  );
  if (checked.kind === "denied") {
    return deny(deps, target, {
      reason: checked.reason,
      repository: target.repository,
    });
  }
  if (checked.kind === "failed") return checked;
  // 初期設定の項目は、CI を確かめない。見つかったものは、承認の画面で人に見せる。
  if (target.skipCi) return checked;
  const ci = await deps.checkCiExposure(
    {
      productId: target.productId,
      fullName: checked.fullName,
      githubId: checked.githubId,
    },
    { reuse },
  );
  if (ci.kind === "failed") return ci;
  if (ci.kind === "needs_decision") {
    return deny(deps, target, {
      reason: "ci_exposure",
      repositoryId: ci.repositoryId,
    });
  }
  return checked;
}

// 項目に印を付け、使ってはいけない答えにする。答えを受け取った続きの中で、await を挟まずに呼ぶ。
function deny(
  deps: StartNextDeps,
  target: AccessTarget,
  block: AccessBlock,
): TargetCheck {
  deps.blocks.set(target.workItemId, block);
  return { kind: "denied", block };
}

// リポジトリの印を外す。設定のファイルの印(ないものと壊れているもの)は、`hasConfig` が受け持つので残す。
function clearAccessBlock(deps: StartNextDeps, workItemId: string): void {
  const reason = deps.blocks.get(workItemId)?.reason;
  if (
    reason !== "missing_config" &&
    reason !== "invalid_config" &&
    reason !== "config_present"
  ) {
    deps.blocks.delete(workItemId);
  }
}

// 印のない待機中の項目が使うリポジトリ。この回に、どのみち複製を最新にする。
function syncedAnyway(
  blocks: StartBlocks,
  candidates: readonly ReadyCandidate[],
): ReadonlySet<string> {
  return new Set(
    candidates
      .filter(
        (candidate) =>
          candidate.status === "todo" && blocks.get(candidate.id) === undefined,
      )
      .map((candidate) => candidate.repository),
  );
}

// リポジトリの既定のブランチの先頭に、読める設定のファイルがあるかを答える。ないか壊れていれば、それぞれの印を付ける。
// 印のある項目のリポジトリは、最近取り込んだなら、取り込まずに、着手できないものとして答える。
// ただし、この回にどのみち最新にするリポジトリ(`unthrottled`)は待たない。
// 待つと、下にある印のない項目だけが新しい設定を見て、上にある印のある項目より先に着手してしまうため。
async function hasConfig(
  deps: StartNextDeps,
  round: ConfigRound,
  candidate: ReadyCandidate,
  unthrottled: ReadonlySet<string>,
): Promise<boolean> {
  const { id, repository } = candidate;
  const outcome = await round.check(repository, {
    throttle: deps.blocks.get(id) !== undefined && !unthrottled.has(repository),
  });
  // 取り込めないのは、ネットワークなどの一時的な理由が多い。印を付けず、次の回にまた調べる。
  if (outcome.kind !== "checked") return false;
  const { read } = outcome;
  // 初期設定の項目は、設定のファイルがないときだけ着手できる。あれば、足す必要がないので、着手しない。
  // 1本目の PR がマージされるまでは、設定のファイルは既定のブランチにない。その間の2本目は、ここでは止まらず、`setupInProgress` が止める。
  if (isSetupKind(candidate.kind)) {
    if (read.kind === "present") {
      deps.blocks.set(id, { reason: "config_present", repository });
      return false;
    }
    if (read.kind === "missing") {
      deps.blocks.delete(id);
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
  deps.blocks.delete(id);
  return true;
}

// 着手の材料を、項目を読み直して集める。
// 項目が消えているか、実際に使うリポジトリが調べた候補と変わっていれば、undefined を返す。
// 設定を調べたのは候補のリポジトリなので、変わったリポジトリでは着手しない。
function snapshot(
  deps: StartNextDeps,
  candidate: ReadyCandidate,
): { readonly item: WorkItem; readonly attempt: number } | undefined {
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
  return { item, attempt: deps.runs.countByWorkItem(item.id) + 1 };
}

// 調べている間に、項目が消されるか、リポジトリや状態が変わっていれば、着手しない。
// ブランチを選ぶ間も待つので、その間に変わっていないかを、読み直して確かめる。
// 実行を先に足してから、作業項目を進行中にする。足せずに投げても、作業項目を進行中のまま残さないため。
async function start(
  deps: StartNextDeps,
  memory: Memory,
  candidate: ReadyCandidate,
  autoRun: boolean,
): Promise<"started" | "skipped" | "resume"> {
  // `startNext` が読んだ後に、`hasConfig` の await(複製の同期と設定のファイルの読み出し)が挟まるので、ここで読み直す。
  // その間に、項目が消されたか、使うリポジトリが変わったかに気づくため。種別の変化は、ブランチを選んだ後の読み直しと比べて気づく。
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
  // 確かめの途中で「再開」を押されたら、待機中の項目より先に、この回で再開する。
  // 押したときの確かめの催促は、この回に重なって飛ばされるので、次の回を待つと、待機中の項目に枠を取られるため。
  if (
    resumeCandidate(deps, memory, livePausedRuns(deps), autoRun) !== undefined
  ) {
    return "resume";
  }
  const { item, attempt } = now;
  const runId = deps.ids.generate();
  const startedAt = deps.clock.now();
  deps.runs.add({
    id: runId,
    workItemId: item.id,
    attempt,
    repository: candidate.repository,
    branch,
    startedAt,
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
