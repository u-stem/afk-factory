import { Database } from "bun:sqlite";
import { constants, homedir } from "node:os";
import { join } from "node:path";

import { serve } from "bun";

import index from "@/client/index.html";
import { createAcceptCiExposure } from "@/server/application/accept-ci-exposure";
import { createAddMcpWorkItem } from "@/server/application/add-mcp-work-item";
import { createAddProduct } from "@/server/application/add-product";
import { createAddRepository } from "@/server/application/add-repository";
import { createAddWorkItem } from "@/server/application/add-work-item";
import { createApproveDraft } from "@/server/application/approve-draft";
import { createApprovePreparation } from "@/server/application/approve-preparation";
import { createApprovePush } from "@/server/application/approve-push";
import { createCachedLoginStatus } from "@/server/application/cached-login-status";
import { createCancelVerification } from "@/server/application/cancel-verification";
import { createCancelWorkItem } from "@/server/application/cancel-work-item";
import { createCheckBeforePush } from "@/server/application/check-before-push";
import { createCheckCiExposure } from "@/server/application/check-ci-exposure";
import { createCheckPushTarget } from "@/server/application/check-push-target";
import { createCheckRepository } from "@/server/application/check-repository";
import { createCleanUpRuns } from "@/server/application/clean-up-runs";
import { createDeleteProduct } from "@/server/application/delete-product";
import { createDeleteWorkItem } from "@/server/application/delete-work-item";
import { createDismissPreparation } from "@/server/application/dismiss-preparation";
import { createDraftRepositoryConfig } from "@/server/application/draft-repository-config";
import { createGetFactory } from "@/server/application/get-factory";
import { createGetMetrics } from "@/server/application/get-metrics";
import { createGetProduct } from "@/server/application/get-product";
import { createGetWorkItem } from "@/server/application/get-work-item";
import { createHeldCiChanges } from "@/server/application/held-ci-files";
import { createHoldWorkItem } from "@/server/application/hold-work-item";
import { createDiscardInterruptedDrafts } from "@/server/application/interrupt-draft";
import { createInterruptVerifications } from "@/server/application/interrupt-verification";
import { createListCiFiles } from "@/server/application/list-ci-files";
import { createListFinishedWorkItems } from "@/server/application/list-finished-work-items";
import { createListProducts } from "@/server/application/list-products";
import { createListRepositoryCandidates } from "@/server/application/list-repository-candidates";
import { createListRepositorySetups } from "@/server/application/list-repository-setups";
import { createListRuns } from "@/server/application/list-runs";
import { createListWorkItems } from "@/server/application/list-work-items";
import { createMoveWorkItem } from "@/server/application/move-work-item";
import { createPauseInterruptedRuns } from "@/server/application/pause-interrupted-runs";
import { createPauseWorkItem } from "@/server/application/pause-work-item";
import { createPrepareRepositories } from "@/server/application/prepare-repositories";
import { createPublishPreparation } from "@/server/application/publish-preparation";
import { createPurgeDeletedProducts } from "@/server/application/purge-deleted-products";
import { createPurgeDeletedWorkItems } from "@/server/application/purge-deleted-work-items";
import { createReadCiFile } from "@/server/application/read-ci-file";
import { createRecentFinishedRuns } from "@/server/application/recent-finished-runs";
import { createRecheckCiExposure } from "@/server/application/recheck-ci-exposure";
import { createRecheckRepository } from "@/server/application/recheck-repository";
import { createRecordCloseReason } from "@/server/application/record-close-reason";
import { createRedraftPreparation } from "@/server/application/redraft-preparation";
import { createReleaseWorkItem } from "@/server/application/release-work-item";
import { createRemoveRepository } from "@/server/application/remove-repository";
import { createRenameProduct } from "@/server/application/rename-product";
import { createRepositoryConfigs } from "@/server/application/repository-configs";
import { createRequestDraft } from "@/server/application/request-draft";
import { createRestoreProduct } from "@/server/application/restore-product";
import { createRestoreRepository } from "@/server/application/restore-repository";
import { createRestoreWorkItem } from "@/server/application/restore-work-item";
import { createResumeWorkItem } from "@/server/application/resume-work-item";
import { createRetryWorkItem } from "@/server/application/retry-work-item";
import { createRunControl } from "@/server/application/run-control";
import { createRunReadOnly } from "@/server/application/run-read-only";
import { createRunWorkItem } from "@/server/application/run-work-item";
import { createStartBlocks } from "@/server/application/start-blocks";
import { createStartNextWorkItem } from "@/server/application/start-next-work-item";
import { createStartState } from "@/server/application/start-state";
import { createKeepAwake } from "@/server/application/stay-awake";
import { createSyncPreparationPullRequests } from "@/server/application/sync-preparation-pull-requests";
import { createSyncPullRequests } from "@/server/application/sync-pull-requests";
import { createUncancelWorkItem } from "@/server/application/uncancel-work-item";
import { createUpdateFactorySettings } from "@/server/application/update-factory-settings";
import { createUpdateWorkItem } from "@/server/application/update-work-item";
import { createVerifyPreparation } from "@/server/application/verify-preparation";
import { mergeExtensions } from "@/server/domain/extension";
import { agentEnv } from "@/server/infrastructure/agent/agent-env";
import { createClaudeLogin } from "@/server/infrastructure/agent/claude-login";
import { createClaudeRunner } from "@/server/infrastructure/agent/claude-runner";
import { CONFIG_DRAFT_FORMAT } from "@/server/infrastructure/agent/config-draft-format";
import {
  createExtensionStore,
  FACTORY_PR_TEMPLATE,
  FACTORY_STAGE,
  readRepositoryStage,
} from "@/server/infrastructure/agent/extension-files";
import { PR_TEXT_FORMAT } from "@/server/infrastructure/agent/pr-text";
import { createCaffeinateSleepGuard } from "@/server/infrastructure/caffeinate/caffeinate-sleep-guard";
import {
  ensureFactoryDirs,
  resolveFactoryDirs,
} from "@/server/infrastructure/data-dir";
import { resolveDatabasePath } from "@/server/infrastructure/db/database-path";
import {
  type AppDatabase,
  MigrationMismatchError,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { resetRefusalOnDisk } from "@/server/infrastructure/db/reset-target";
import { createSqliteCiExposureRecords } from "@/server/infrastructure/db/sqlite-ci-exposure-records";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteMetricsSource } from "@/server/infrastructure/db/sqlite-metrics-source";
import { createSqlitePreparationRecords } from "@/server/infrastructure/db/sqlite-preparation-records";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteRepositoryCandidateCache } from "@/server/infrastructure/db/sqlite-repository-candidate-cache";
import { createSqliteRunCleanupRepository } from "@/server/infrastructure/db/sqlite-run-cleanup-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { createGhCiExposure } from "@/server/infrastructure/gh/gh-ci-exposure";
import { createGhLogin } from "@/server/infrastructure/gh/gh-login";
import { createGhPullRequests } from "@/server/infrastructure/gh/gh-pull-requests";
import { createGhRepositories } from "@/server/infrastructure/gh/gh-repositories";
import { createGitWorkspace } from "@/server/infrastructure/git/git-workspace";
import { createGitleaksScanner } from "@/server/infrastructure/gitleaks/gitleaks-scanner";
import {
  InvalidPortError,
  isAddressInUseError,
  PRODUCTION_PORT,
  resolveListenPort,
} from "@/server/infrastructure/listen-port";
import { createLock } from "@/server/infrastructure/lock";
import { readPackageVersion } from "@/server/infrastructure/package-version";
import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { parseRepoConfig } from "@/server/infrastructure/repo-config";
import {
  createRunFolders,
  removeStaleReadOnlyFolders,
} from "@/server/infrastructure/run-folders";
import { createShellCommandRunner } from "@/server/infrastructure/shell-command-runner";
import { systemClock } from "@/server/infrastructure/system-clock";
import { uuidV7IdGenerator } from "@/server/infrastructure/uuid-v7-id-generator";
import { createWatcher } from "@/server/infrastructure/watcher";
import { type ApiUseCases, createApi } from "@/server/presentation/api";
import { needsNoIdleTimeout } from "@/server/presentation/idle-timeout";
import { createMcp } from "@/server/presentation/mcp";
import { createPwaRoutes } from "@/server/presentation/pwa-routes";

const REPOSITORY_ROOT = join(import.meta.dir, "..", "..");
const packageVersion = await readPackageVersion(REPOSITORY_ROOT);

// 正しい入力の最大は、エスケープを含めても約 250KB である。
const MAX_REQUEST_BODY_BYTES = 512 * 1024;

// bun --hot は main.ts を評価し直すが、globalThis は残る。
// 前の評価で開いた接続をここに置く。
// 新しい接続でルートを切り替えてから閉じる。閉じてから切り替えると、その間のリクエストが閉じた接続に届く。
// import.meta.hot は bun --hot のサーバー側では undefined なので使えない（Bun 1.4.5 で確認）。
const DATABASE_SLOT = Symbol.for("afk-factory.database");

// 前の評価で始めた掃除の予定を止める関数を、ここに置く。
// 残すと、閉じた接続で掃除が走り続け、評価し直すたびに予定が増えるため。
const PURGE_SLOT = Symbol.for("afk-factory.purge");

// 削除から 30 日を過ぎた行を消す間隔。サーバーと DB は1つのプロセスなので、別のジョブは立てない。
const PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;

// 前の評価で始めた見張りを止め、その子のプロセス(エージェント、git、gh、setup と checks)も止める関数を、ここに置く。
// 残すと、閉じた接続で着手が走り、評価し直すたびに見張りが増えるため。
const RUNNER_SLOT = Symbol.for("afk-factory.runner");

// 終わりの合図を受ける関数を、もう置いたかの印。評価し直すたびに足すと、同じ合図を何度も受けるため。
const SIGNALS_SLOT = Symbol.for("afk-factory.signals");

// 次の作業項目に着手できるかを調べる間隔。着手しないときは、DB と設定を読むだけで終わる。
const START_INTERVAL_MS = 15 * 1000;

// 確認待ちの PR の状態を、gh で調べる間隔。
// `gh event listen` は試験中の機能なので使わず、間隔ごとに調べる。
const PULL_REQUEST_INTERVAL_MS = 5 * 60 * 1000;

// git のコマンドを1つ諦めるまでの時間。大きなリポジトリの最初の複製に間に合う長さにする。
const GIT_TIMEOUT_MS = 10 * 60 * 1000;

// PR の作成や状態の読み出しで、git の push と gh のコマンドを1つ諦めるまでの時間。
// 見張りの中で動くので、API の GH_TIMEOUT_MS と違い、Bun.serve の idleTimeout に縛られない。
const PUBLISH_TIMEOUT_MS = 2 * 60 * 1000;

// 着手の前に、gh のログインを確かめるのを諦めるまでの時間。
// `gh auth status` は、トークンを確かめるのに GitHub と話すが、push ほどはかからない。
const GH_LOGIN_TIMEOUT_MS = 10_000;

// push の前の秘密の値の走査を諦めるまでの時間。大きな変更のコミットを、すべて読み終えられる長さにする。
const LEAK_SCAN_TIMEOUT_MS = 5 * 60 * 1000;

// 着手の前に、gitleaks を起動できるかを確かめるのを諦めるまでの時間。
const LEAK_SCANNER_CHECK_TIMEOUT_MS = 10_000;

// gh で GitHub に1回問い合わせるのを諦めるまでの時間。登録、元に戻す、着手と再開の前の確かめと、CI の確かめで使う。
// gh はネットワークを使い、数秒かかることがあるので、余裕を持たせる。
// idleTimeout を外さない要求でも、1回分が収まるよう、Bun.serve の既定の idleTimeout(10 秒)より短く保つ。
// idleTimeout は処理中の要求にもかかり、超えると 503 の失敗の種類ではなく、接続の切断が返るため。
const GH_TIMEOUT_MS = 8_000;
// 登録の候補の一覧を、gh で読み終えるのを諦めるまでの時間。すべてのページを合わせた長さ。
// 大きな組織のメンバーは数百件のリポジトリを持ち、100 件のページごとに1秒ほどかかるため、長くとる。
// この要求だけは、Bun.serve の idleTimeout を外す(`handleApi`)。
const GH_LIST_TIMEOUT_MS = 60_000;
// 登録の候補の一覧で読むページの数の上限。1ページ 100 件なので 5,000 件になる。
// 1ページに1秒ほどかかるので、GH_LIST_TIMEOUT_MS の中で読み切れる数にする。カーソルが終わらないときの歯止め。
const GH_LIST_PAGE_CAP = 50;

// 画面の応答で、claude のログインを読むのを諦めるまでの時間。
// Bun.serve の既定の idleTimeout(10 秒)より短く保つ。同じ長さだと、claude が遅いときに、応答ではなく接続の切断が返るため。
const API_LOGIN_TIMEOUT_MS = 5_000;

const previous: unknown = Reflect.get(globalThis, DATABASE_SLOT);

function openOrExit(path: string): AppDatabase {
  // db:reset で作り直せる DB だけを使い捨てとみなす。退避するかと、作り直し方を示すかの両方に使う。
  // data/ の外は、本番モードでなくても普段使う DB でありうるので、使い捨てとみなさない。
  const disposable =
    resetRefusalOnDisk(process.env, REPOSITORY_ROOT, path) === undefined;
  try {
    return openDatabase(path, { backup: !disposable });
  } catch (error) {
    // 待ち受けを始める前に終える。壊れた DB や、適用漏れのまま動かさないため。
    console.error(`Failed to open the database at ${path}:`, error);
    // 使い捨ての DB なら、合わなくなったときに作り直し方を示す。黙って消しはしない。
    if (error instanceof MigrationMismatchError && disposable) {
      console.error(
        "The development database does not match the code's migrations. Recreate it with `bun run db:reset`.",
      );
    }
    process.exit(1);
  }
}

// ポートと HMR は同じ判定に従わせる。食い違うと、本番のポートで開発用の挙動が動いてしまう。
const development = process.env.NODE_ENV !== "production";

function resolvePortOrExit(): number {
  try {
    return resolveListenPort(process.env, development);
  } catch (error) {
    if (error instanceof InvalidPortError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}

// DB を開く前に決める。ポートが誤りなら、DB に触れずに終える。
const port = resolvePortOrExit();

const db = openOrExit(
  resolveDatabasePath(process.env, REPOSITORY_ROOT, homedir()),
);
Reflect.set(globalThis, DATABASE_SLOT, db.$client);

// 実行が終わるまで、直近に終わった実行を読み直さない。状態の API が、5秒ごとに実行の表を調べないため。
// 実行が終わる書き込みは、実行の保存先と作業項目の保存先のどちらからも起きるので、両方を包む。
const rawRunRepository = createSqliteRunRepository(db);
const finishedRuns = createRecentFinishedRuns({ runs: rawRunRepository });
const repository = finishedRuns.trackWorkItems(
  createSqliteWorkItemRepository(db),
);
const productRepository = createSqliteProductRepository(db);
const ciExposureRecords = createSqliteCiExposureRecords(db);
const preparationRecords = createSqlitePreparationRecords(db);
const githubRepositories = createGhRepositories({
  command: "gh",
  timeoutMs: GH_TIMEOUT_MS,
  listTimeoutMs: GH_LIST_TIMEOUT_MS,
  listPageCap: GH_LIST_PAGE_CAP,
});

// 失敗を、どこで何が起きたかの文(`message`)と一緒に、ログに残す。呼んだ側の結果は変えない。
function logError(message: string, error: unknown): void {
  console.error(message, error);
}

// 作業の置き場は、ファクトリーだけが使う。ほかの利用者に、複製と実行の中身を読ませないため。
// ログインのフォルダは作らない。利用者が `claude auth login` で作る。
const dirs = resolveFactoryDirs(process.env, REPOSITORY_ROOT, homedir());
ensureFactoryDirs(dirs);
// 途中で止まって残った、読むだけの実行の場所を消す。終わった実行は、自分の場所を消してある。
// 古いものだけを消すので、評価し直したときも、ほかのサーバーと置き場を分け合うときも、エージェントが動いている場所は消さない。
// HEAD を切り離した worktree はブランチを持たないので、git の記録が残っても、ほかの worktree がブランチを使うのを妨げない。
// 消せない場所があっても、ログに残して起動を続ける。
removeStaleReadOnlyFolders({
  dir: dirs.readOnly,
  now: systemClock.now(),
  onError: logError,
});

const runRepository = finishedRuns.trackRuns(rawRunRepository);
const runCleanupRepository = createSqliteRunCleanupRepository(db);
const settingsRepository = createSqliteFactorySettingsRepository(db);
// 子のプロセスは、どれもこの1つに登録する。見張りを止めるときに、まとめて止めるため。
const registry = createProcessRegistry();
// caffeinate がなくても、起動は止めない(macOS 以外など)。スリープを防げないだけになる。
const sleepGuard = createCaffeinateSleepGuard({
  command: "caffeinate",
  pid: process.pid,
  env: process.env,
  registry,
});
// claude と gh がなくても、起動は止めない。ログインがないとみなされ、着手しないだけになる。
// ログインの答えは、着手の確かめと画面の状態の読み出しで分け合う(実行が終わるたびに捨てる。`runSettled` を参照)。
const factoryStatus = createCachedLoginStatus(
  createClaudeLogin({
    command: "claude",
    loginDir: dirs.login,
    env: process.env,
    clock: systemClock,
  }),
  systemClock,
);
const git = createGitWorkspace({
  reposDir: dirs.repos,
  env: process.env,
  timeoutMs: GIT_TIMEOUT_MS,
  registry,
});
// 一覧と中身の API が、同じ差分を覚えて使い回す。
const heldCiChanges = createHeldCiChanges(git);
const pullRequests = createGhPullRequests({
  command: "gh",
  env: process.env,
  timeoutMs: PUBLISH_TIMEOUT_MS,
  registry,
});
// gitleaks がなくても、起動は止めない。着手の前の確かめで、着手を見送るだけになる。
const leakScanner = createGitleaksScanner({
  command: "gitleaks",
  reposDir: dirs.repos,
  env: process.env,
  timeoutMs: LEAK_SCAN_TIMEOUT_MS,
  checkTimeoutMs: LEAK_SCANNER_CHECK_TIMEOUT_MS,
  registry,
});
const agentDirs = {
  env: process.env,
  loginDir: dirs.login,
  emptyGhConfig: dirs.emptyGhConfig,
  runsDir: dirs.runs,
};
// 着手と、ファクトリーの状態の読み出しで、同じ印と、着手しなかった理由を見る。
const blocks = createStartBlocks();
// リポジトリの CI の確かめ。登録、着手と再開の前、画面の「確かめ直す」が、同じものを使う。
// 安全か受け入れ済みと分かったら、そのリポジトリの CI の印を外すので、着手と同じ印の置き場を渡す。
const checkCiExposure = createCheckCiExposure({
  records: ciExposureRecords,
  source: createGhCiExposure({ command: "gh", timeoutMs: GH_TIMEOUT_MS }),
  blocks,
  clock: systemClock,
});
// 実行の流れを止める合図は、流れ、一時停止、中止、着手で同じものを見る。
const control = createRunControl();
// 片付けの回、着手の確かめ、読むだけの実行、PR の取り込みで人のコミットを数える git は、錠を通して1つずつ流す。
// 片付けと、着手の fetch や新しい流れと、取り込みの fetch が、同じ複製で git のロックを取り合わないため。
// 着手した流れが動いている間は、片付けの側が予定を取り出さない(`createCleanUpRuns`)。
// 錠の順番を待つ間に見張りを止めた(開発中の評価し直しを含む)ときは、片付けと着手は、順番が来ても何もしない。閉じた接続で動かないため。
const gitTurn = createLock();
const startState = createStartState();
const keepAwake = createKeepAwake({
  guard: sleepGuard,
  runs: runRepository,
  control,
  settings: settingsRepository,
  state: startState,
  workItems: repository,
  blocks,
});
// 見張りを止めた後は、すぐの確かめも始めない。止めた評価の実行が終わって、閉じた接続で着手しないため。
let stopped = false;
// 見張り(`watchStart`)は、着手のユースケースより後に作るので、ここでは遅れて呼ぶ。
// 見張りは前の回が終わっていなければ飛ばすので、15 秒ごとの確かめと重なっても、同時には走らない。
function startSoon() {
  if (!stopped) watchStart();
}
// 実行が終わるたびに、片付けの回も流す。片付けは流れが動いている間は進まないので、
// 着手が続いて1日ごとの回がいつも流れと重なっても、予定を残し続けないため。
function runSettled() {
  // 終わった実行、案作り、案の確かめは、ログインが切れて終わったかもしれない。次の確かめで、ログインを聞き直す。
  factoryStatus.forgetLogin();
  if (stopped) return;
  watchCleanUp();
  watchStart();
}
const logRunnerError = (error: unknown) => {
  console.error("Error in the work item runner:", error);
};
// スリープの防止を、今の状態に合わせる。見張りを止めた後は、止めた防止を起こし直さないよう、何もしない。
// 投げても、呼んだ回の結果を隠さないよう、ここで記録して止める。
function reconcileKeepAwake() {
  if (stopped) return;
  try {
    keepAwake();
  } catch (error) {
    logRunnerError(error);
  }
}
// 使うリポジトリを GitHub で確かめる。着手と再開の前の確かめと、設定の PR を push する前の確かめが、同じものを使う。
const checkRepository = createCheckRepository({
  products: productRepository,
  github: githubRepositories,
  clock: systemClock,
});
// リポジトリの準備の試みが使うリポジトリの確かめ。案作りの前と、確かめの前と、PR を push する前に、同じものを通す。
const checkPushTarget = createCheckPushTarget({
  products: productRepository,
  checkRepository,
  github: githubRepositories,
});
// push の直前の CI の確かめ。再開の前と同じ確かめ、リポジトリの決め方、印の置き場を使う。
// 着手の確かめも、CI の確かめで止めた実行を再開する前に、同じものを通す。通らない実行を再開して、publish でまた止めないため。
const checkBeforePush = createCheckBeforePush({
  checkCiExposure,
  records: ciExposureRecords,
  blocks,
  workItems: repository,
  products: productRepository,
  github: githubRepositories,
});
// 作業項目の検証と、案の確かめが、同じものでコマンドを流す。どちらもエージェントと同じ環境で、同じ置き場の mise の信頼を使うため。
const shellCommands = createShellCommandRunner({
  env: agentEnv({ ...agentDirs, disableGitHooks: false }),
  registry,
});
// 読むだけの実行に渡す拡張。ファクトリーの段だけを重ねるので、ここで失敗するのは段の定義の誤りである。起動を止めて直させる。
const readOnlyExtensions = mergeExtensions([FACTORY_STAGE]);
if (!readOnlyExtensions.ok) {
  throw new Error(
    `Cannot merge the factory stage for read-only runs: ${JSON.stringify(readOnlyExtensions.errors)}`,
  );
}
const runReadOnly = createRunReadOnly({
  settings: settingsRepository,
  git,
  gitTurn,
  extensions: createExtensionStore(),
  factoryExtensions: readOnlyExtensions.value,
  agent: createClaudeRunner({ command: "claude", ...agentDirs, registry }),
  ids: uuidV7IdGenerator,
  // 実装の実行の場所とは分ける。起動のときの片付け(`removeStaleReadOnlyFolders`)が、この置き場を見る。
  folders: createRunFolders({ runsDir: dirs.readOnly }),
  // 片付けの失敗は、結果を変えずにログに残すだけにする。
  onError: logError,
});
const runWorkItem = createRunWorkItem({
  runs: runRepository,
  workItems: repository,
  settings: settingsRepository,
  git,
  commands: shellCommands,
  agent: createClaudeRunner({ command: "claude", ...agentDirs, registry }),
  pullRequests,
  leaks: leakScanner,
  checkBeforePush,
  extensions: createExtensionStore(),
  status: factoryStatus,
  clock: systemClock,
  cleanups: runCleanupRepository,
  control,
  ids: uuidV7IdGenerator,
  dirs,
  // リポジトリの `.mcp.json` が、このサーバー自身の MCP の入口を指していたら、エージェントに渡さない。
  // ポートは、待ち受けを始めた後に決まる(`PORT=0` のときは、OS が割り当てる)ので、読むときに答える。
  // 開発用のサーバーでも、本番の固定のポートの入口は渡さない。同じ利用者の、動いている本番のサーバーを、エージェントに操作させないため。
  readRepositoryStage: (git, fullName, sha) =>
    readRepositoryStage(git, fullName, sha, [
      server.port ?? PRODUCTION_PORT,
      PRODUCTION_PORT,
    ]),
  factoryStage: FACTORY_STAGE,
  factoryPrTemplate: FACTORY_PR_TEMPLATE,
  parseRepoConfig,
  prText: PR_TEXT_FORMAT,
  // 初期設定の実行の案作り。リポジトリの準備と同じ読むだけの実行と、案の形を使う。
  runReadOnly,
  draftFormat: CONFIG_DRAFT_FORMAT,
});
// 設定のファイルの確かめの記憶。着手と案の確かめが、同じ取り込みの間隔と結果を使う。
const repositoryConfigs = createRepositoryConfigs({
  git,
  parseRepoConfig,
  clock: systemClock,
  onError: logRunnerError,
});
// リポジトリの準備。案作りの利用の知らせは、実装の実行と同じく、ファクトリーの状態に記録する。
const prepareRepositories = createPrepareRepositories({
  products: productRepository,
  preparations: preparationRecords,
  configs: repositoryConfigs,
  ciRecords: ciExposureRecords,
  draft: createDraftRepositoryConfig({
    runReadOnly,
    checkPushTarget,
    format: CONFIG_DRAFT_FORMAT,
    preparations: preparationRecords,
    git,
    gitTurn,
    status: factoryStatus,
    control,
    clock: systemClock,
    ids: uuidV7IdGenerator,
  }),
  // 承認した設定の確かめと、その PR。push の前のリポジトリの確かめ、走査、CI の確かめは、作業項目と同じものを使う。
  verify: createVerifyPreparation({
    preparations: preparationRecords,
    git,
    gitTurn,
    commands: shellCommands,
    settings: settingsRepository,
    configs: repositoryConfigs,
    blocks,
    checkPushTarget,
    publish: createPublishPreparation({
      checkPushTarget,
      leaks: leakScanner,
      checkCiExposure,
      git,
      gitTurn,
      pullRequests,
    }),
    control,
    folders: createRunFolders({ runsDir: dirs.runs }),
    clock: systemClock,
    // 片付けの失敗と思わぬ例外は、確かめの結果を変えずにログに残す。
    onError: logError,
  }),
  clock: systemClock,
  ids: uuidV7IdGenerator,
  onSettled: runSettled,
  onError: logRunnerError,
});
const startNextWorkItem = createStartNextWorkItem({
  settings: settingsRepository,
  runs: runRepository,
  workItems: repository,
  products: productRepository,
  status: factoryStatus,
  git,
  ghLogin: createGhLogin({
    command: "gh",
    env: process.env,
    timeoutMs: GH_LOGIN_TIMEOUT_MS,
    registry,
  }),
  leakScanner,
  checkRepository,
  checkCiExposure,
  ciRecords: ciExposureRecords,
  checkBeforePush,
  github: githubRepositories,
  configs: repositoryConfigs,
  preparation: prepareRepositories,
  blocks,
  state: startState,
  clock: systemClock,
  ids: uuidV7IdGenerator,
  runWorkItem,
  control,
  onRunSettled: runSettled,
  onError: logRunnerError,
});
const syncPullRequests = createSyncPullRequests({
  runs: runRepository,
  workItems: repository,
  pullRequests,
  git,
  gitTurn,
  cleanups: runCleanupRepository,
  // 初期設定の PR がマージされたら、着手の確かめと同じ印と記憶を消し、次の間隔を待たずに着手を確かめる。
  configs: repositoryConfigs,
  blocks,
  onMayStart: startSoon,
  clock: systemClock,
  dirs,
  onError: logRunnerError,
});
// 設定の PR がマージされたら、着手の確かめと同じ印と記憶を消し、次の間隔を待たずに着手を確かめる。
const syncPreparationPullRequests = createSyncPreparationPullRequests({
  preparations: preparationRecords,
  pullRequests,
  configs: repositoryConfigs,
  blocks,
  clock: systemClock,
  onMayStart: startSoon,
});
// 画面の API と MCP の入口が、同じ追加のユースケースを使う。入口は、それぞれの presentation が決めて渡す。
// MCP の入口の追加は、入口を `mcp` に決め、終わっていない項目の数に上限を掛ける。画面の入口は、上限を受けない。
const addWorkItem = createAddWorkItem({
  repository,
  products: productRepository,
  clock: systemClock,
  idGenerator: uuidV7IdGenerator,
});
const updateFactorySettings = createUpdateFactorySettings({
  settings: settingsRepository,
  // スリープの防止の設定を変えたとき、15 秒ごとの確かめを待たずに合わせる。
  onSaved: reconcileKeepAwake,
  onMayStart: startSoon,
});
const apiUseCases: ApiUseCases = {
  addWorkItem,
  listWorkItems: createListWorkItems({
    repository,
    runs: runRepository,
    products: productRepository,
    blocks,
    preparations: preparationRecords,
    configs: repositoryConfigs,
  }),
  listFinishedWorkItems: createListFinishedWorkItems({
    repository,
    runs: runRepository,
  }),
  getWorkItem: createGetWorkItem({
    repository,
    products: productRepository,
    runs: runRepository,
    blocks,
    preparations: preparationRecords,
    configs: repositoryConfigs,
  }),
  updateWorkItem: createUpdateWorkItem({
    repository,
    products: productRepository,
    runs: runRepository,
    clock: systemClock,
  }),
  deleteWorkItem: createDeleteWorkItem({ repository, clock: systemClock }),
  restoreWorkItem: createRestoreWorkItem({ repository }),
  moveWorkItem: createMoveWorkItem({ repository }),
  addProduct: createAddProduct({
    repository: productRepository,
    clock: systemClock,
    idGenerator: uuidV7IdGenerator,
  }),
  listProducts: createListProducts({ repository: productRepository }),
  listRepositorySetups: createListRepositorySetups({
    products: productRepository,
    workItems: repository,
    configs: repositoryConfigs,
  }),
  getProduct: createGetProduct({
    repository: productRepository,
    ciRecords: ciExposureRecords,
    preparations: preparationRecords,
    configs: repositoryConfigs,
  }),
  renameProduct: createRenameProduct({
    repository: productRepository,
    clock: systemClock,
  }),
  deleteProduct: createDeleteProduct({
    repository: productRepository,
    clock: systemClock,
  }),
  restoreProduct: createRestoreProduct({ repository: productRepository }),
  addRepository: createAddRepository({
    repository: productRepository,
    github: githubRepositories,
    checkCiExposure,
    clock: systemClock,
    idGenerator: uuidV7IdGenerator,
    onMayStart: startSoon,
  }),
  removeRepository: createRemoveRepository({ repository: productRepository }),
  restoreRepository: createRestoreRepository({
    repository: productRepository,
    github: githubRepositories,
    checkCiExposure,
    clock: systemClock,
    idGenerator: uuidV7IdGenerator,
    onMayStart: startSoon,
  }),
  // 安全と分かったときと、受け入れたときは、印を外した直後に着手を確かめる。次の間隔を待たないため。
  recheckCiExposure: createRecheckCiExposure({
    records: ciExposureRecords,
    checkCiExposure,
    onMayStart: startSoon,
  }),
  recheckRepository: createRecheckRepository({
    products: productRepository,
    checkRepository,
    configs: repositoryConfigs,
    blocks,
    gitTurn,
    onMayStart: startSoon,
  }),
  acceptCiExposure: createAcceptCiExposure({
    records: ciExposureRecords,
    blocks,
    clock: systemClock,
    ids: uuidV7IdGenerator,
    onMayStart: startSoon,
  }),
  redraftPreparation: createRedraftPreparation({
    products: productRepository,
    preparations: preparationRecords,
    configs: repositoryConfigs,
    clock: systemClock,
    ids: uuidV7IdGenerator,
    // 作り直す案作りを、次の間隔を待たずに始めるため。
    onMayStart: startSoon,
  }),
  requestDraft: createRequestDraft({
    products: productRepository,
    preparations: preparationRecords,
    configs: repositoryConfigs,
    clock: systemClock,
    ids: uuidV7IdGenerator,
    // 頼んだ案作りを、次の間隔を待たずに始めるため。
    onMayStart: startSoon,
  }),
  dismissPreparation: createDismissPreparation({
    products: productRepository,
    preparations: preparationRecords,
    clock: systemClock,
  }),
  approvePreparation: createApprovePreparation({
    products: productRepository,
    preparations: preparationRecords,
    clock: systemClock,
    // 承認した確かめを、次の間隔を待たずに始めるため。
    onMayStart: startSoon,
  }),
  cancelVerification: createCancelVerification({
    products: productRepository,
    preparations: preparationRecords,
    clock: systemClock,
  }),
  listRepositoryCandidates: createListRepositoryCandidates({
    cache: createSqliteRepositoryCandidateCache(db),
    github: githubRepositories,
    clock: systemClock,
    onError: (error) => {
      console.error("Error in the repository candidates:", error);
    },
  }),
  getFactory: createGetFactory({
    settings: settingsRepository,
    status: factoryStatus,
    runs: runRepository,
    control,
    finishedRuns,
    workItems: repository,
    products: productRepository,
    preparations: preparationRecords,
    configs: repositoryConfigs,
    blocks,
    state: startState,
    clock: systemClock,
    loginTimeoutMs: API_LOGIN_TIMEOUT_MS,
  }),
  getMetrics: createGetMetrics({ source: createSqliteMetricsSource(db) }),
  updateFactorySettings,
  listRuns: createListRuns({ runs: runRepository, workItems: repository }),
  retryWorkItem: createRetryWorkItem({
    workItems: repository,
    runs: runRepository,
    git,
    cleanups: runCleanupRepository,
    control,
    dirs,
    clock: systemClock,
  }),
  holdWorkItem: createHoldWorkItem({
    workItems: repository,
    clock: systemClock,
  }),
  releaseWorkItem: createReleaseWorkItem({
    workItems: repository,
    clock: systemClock,
  }),
  pauseWorkItem: createPauseWorkItem({
    workItems: repository,
    runs: runRepository,
    control,
    clock: systemClock,
  }),
  resumeWorkItem: createResumeWorkItem({
    workItems: repository,
    runs: runRepository,
    clock: systemClock,
    onMayStart: startSoon,
  }),
  cancelWorkItem: createCancelWorkItem({
    workItems: repository,
    runs: runRepository,
    control,
    clock: systemClock,
  }),
  uncancelWorkItem: createUncancelWorkItem({
    workItems: repository,
    runs: runRepository,
    git,
    dirs,
    clock: systemClock,
  }),
  // CI のファイルの変更で止めた実行の、一覧、中身、「承認して進める」。どれも複製から読む。
  listCiFiles: createListCiFiles({ runs: runRepository, heldCiChanges, git }),
  readCiFile: createReadCiFile({ runs: runRepository, heldCiChanges, git }),
  approvePush: createApprovePush({
    workItems: repository,
    runs: runRepository,
    git,
    dirs,
    clock: systemClock,
    onMayStart: startSoon,
  }),
  // 初期設定の実行の、設定の案の承認。承認した実行を、次の間隔を待たずに再開するため、着手を確かめさせる。
  approveDraft: createApproveDraft({
    workItems: repository,
    runs: runRepository,
    clock: systemClock,
    onMayStart: startSoon,
  }),
  recordCloseReason: createRecordCloseReason({
    workItems: repository,
    runs: runRepository,
  }),
};
const api = createApi(apiUseCases);
// 利用者の別の Claude が使う MCP の入口。画面だけに残す操作は渡さない(`McpUseCases`)。
// 自動進行は止める関数だけを渡す。入れる操作と、予算と上限の変更は、型の上でできない。
// 本文を読み終えた要求だけ、idleTimeout を外す。`server` は、下で待ち受けを始めた後に読む。
const mcp = createMcp(
  {
    listWorkItems: apiUseCases.listWorkItems,
    listFinishedWorkItems: apiUseCases.listFinishedWorkItems,
    getWorkItem: apiUseCases.getWorkItem,
    listRuns: apiUseCases.listRuns,
    updateWorkItem: apiUseCases.updateWorkItem,
    moveWorkItem: apiUseCases.moveWorkItem,
    deleteWorkItem: apiUseCases.deleteWorkItem,
    restoreWorkItem: apiUseCases.restoreWorkItem,
    retryWorkItem: apiUseCases.retryWorkItem,
    holdWorkItem: apiUseCases.holdWorkItem,
    releaseWorkItem: apiUseCases.releaseWorkItem,
    pauseWorkItem: apiUseCases.pauseWorkItem,
    resumeWorkItem: apiUseCases.resumeWorkItem,
    cancelWorkItem: apiUseCases.cancelWorkItem,
    uncancelWorkItem: apiUseCases.uncancelWorkItem,
    listProducts: apiUseCases.listProducts,
    getFactory: apiUseCases.getFactory,
    getMetrics: apiUseCases.getMetrics,
    addWorkItem: createAddMcpWorkItem({
      add: addWorkItem,
      workItems: repository,
    }),
    stopAutoRun: () => updateFactorySettings({ autoRun: false }),
    findWorkItemIdByNumber: (number) => repository.findIdByNumber(number),
  },
  {
    liftIdleTimeout: (request) => server.timeout(request, 0),
    version: packageVersion,
  },
);
const handleApi = (
  request: Request,
  server: Pick<Bun.Server<unknown>, "timeout">,
) => {
  // gh を何度も待つ要求だけ、idleTimeout を外す(登録の候補の一覧、登録、元に戻す、CI の確かめ直し)。
  // 待つ長さは、gh を止める GH_LIST_TIMEOUT_MS と GH_TIMEOUT_MS が決める。
  if (needsNoIdleTimeout(request.method, new URL(request.url).pathname)) {
    server.timeout(request, 0);
  }
  return api.fetch(request);
};

function serveOrExit() {
  try {
    return serve({
      // ループバックだけで待ち受ける。Bun の既定の 0.0.0.0 だと、LAN に公開されてしまう。
      hostname: "127.0.0.1",

      // 既定の 3000 に落とさない。使用中なら、黙って別のポートに逃げずに止める。
      port,

      maxRequestBodySize: MAX_REQUEST_BODY_BYTES,

      routes: {
        // サービスワーカー、manifest、アイコン。`"/*"` より前に置く。
        ...createPwaRoutes(new URL("../client/pwa/", import.meta.url)),
        // 未知の API のパスも Hono が JSON の 404 を返す。SPA の HTML に流さない。
        "/api": handleApi,
        "/api/*": handleApi,
        // 完全に `/mcp` のときだけ。`/mcp/` から下は、これまでどおり SPA に流れる。
        // idleTimeout は、`createMcp` が、検査と本文の読み込みの後に外す。
        "/mcp": (request: Request) => mcp.fetch(request),
        "/*": index,
      },

      development: development && {
        hmr: true,
        console: true,
      },
    });
  } catch (error) {
    if (isAddressInUseError(error)) {
      console.error(
        `Port ${port} is already in use. Stop the process using it, or start with PORT=<free port>.`,
      );
      process.exit(1);
    }
    throw error;
  }
}

const server = serveOrExit();

// 前の掃除の予定と見張りを先に止める。閉じた接続に、掃除と着手が走らないようにするため。
// 見張りを止めると、前の評価の実行の流れには止める合図が出る。流れは何も書かずに抜け、worktree を残す。
// 合図を出さないと、流れが閉じた接続への書き込みの失敗を実行の失敗とみなし、worktree を消してしまう。
// その実行は、下の createPauseInterruptedRuns で作った関数が、新しい接続で一時停止にする。
for (const slot of [PURGE_SLOT, RUNNER_SLOT]) {
  const stopPrevious: unknown = Reflect.get(globalThis, slot);
  if (typeof stopPrevious === "function") {
    Reflect.apply(stopPrevious, undefined, []);
  }
}

// ここまでで、ルートは新しい接続を使っている。前の接続は、もう使われない。
if (previous instanceof Database) {
  // close(true) で、ファイルを今すぐ手放す。無印の close() は、実行していない文があると接続を残す。
  // 閉じられなくても、評価し直したサーバーは落とさない。
  try {
    previous.close(true);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`Failed to close the previous database connection: ${reason}`);
  }
}

const purgeDeletedWorkItems = createPurgeDeletedWorkItems({
  repository,
  clock: systemClock,
});
const purgeDeletedProducts = createPurgeDeletedProducts({
  repository: productRepository,
  clock: systemClock,
});
const cleanUpRuns = createCleanUpRuns({
  cleanups: runCleanupRepository,
  git,
  folders: createRunFolders({ runsDir: dirs.runs }),
  clock: systemClock,
  runs: runRepository,
  control,
  dirs,
  onError: logError,
});
// 前の回が終わっていなければ飛ばす。遅い git で、同じ片付けを重ねないため。
const watchCleanUp = createWatcher("clean up the runs", () =>
  gitTurn(async () => {
    if (stopped) return;
    const count = await cleanUpRuns();
    if (count > 0) console.log(`Cleaned up ${count} run(s)`);
  }),
);

// 失敗してもサーバーは止めない。次の回にまた試す。
function tryPurge(label: string, purgeDeleted: () => number) {
  try {
    const count = purgeDeleted();
    if (count > 0) console.log(`Purged ${count} deleted ${label}(s)`);
  } catch (error) {
    console.error(`Failed to purge deleted ${label}s:`, error);
  }
}

// 作業項目とプロダクトは別々に試す。片方の失敗で、もう片方を止めないため。
// 消した後に、片付けの予定を流す。完全に消した作業項目の実行も、ここで片付ける。
function purge() {
  tryPurge("work item", purgeDeletedWorkItems);
  tryPurge("product", purgeDeletedProducts);
  watchCleanUp();
}

const purgeTimer = setInterval(purge, PURGE_INTERVAL_MS);
Reflect.set(globalThis, PURGE_SLOT, () => clearInterval(purgeTimer));

const watchStart = createWatcher("start the next work item", () =>
  gitTurn(async () => {
    if (stopped) return;
    try {
      const result = await startNextWorkItem();
      if ("started" in result) {
        console.log(`Started work item ${result.started}`);
      }
      if ("drafting" in result) {
        console.log(
          `Started drafting a config for preparation ${result.drafting}`,
        );
      }
      if ("verifying" in result) {
        console.log(
          `Started verifying a config for preparation ${result.verifying}`,
        );
      }
    } finally {
      // 実行の着手と再開は、すべてこの回を通り、実行が終わると `runSettled` がこの回を流す。
      // そのため、回の終わりに状態を読み直して合わせれば足りる。実行の側から、スリープの防止を直に操作しない。
      // 回が投げたときも合わせる。投げた回の後も、進んでいる実行があれば防ぎ続けるため。
      reconcileKeepAwake();
    }
  }),
);
// 作業項目の PR の後に、設定の PR を調べる。作業項目の側が投げても、リポジトリの準備の側は調べる。
const watchPullRequests = createWatcher("sync the pull requests", async () => {
  try {
    await syncPullRequests();
  } catch (error) {
    // ここで残しておく。リポジトリの準備の側も投げたときに、両方の失敗がログに残るため。
    logError("Failed to sync the pull requests of the work items:", error);
  }
  await syncPreparationPullRequests();
});

// 見張りを始める前に、前のプロセスや前の評価で途中になった実行を一時停止にする。
// 進行中のまま残すと、着手が「進行中の実行がある」とみなし、いつまでも始めないため。
createPauseInterruptedRuns({
  runs: runRepository,
  workItems: repository,
  cleanups: runCleanupRepository,
  clock: systemClock,
})();
// 前のプロセスや前の評価で途中になった案作りを捨て、順番待ちを足す。動いていたまま残すと、画面が「作っています」を出し続けるため。
const discarded = createDiscardInterruptedDrafts({
  preparations: preparationRecords,
  clock: systemClock,
  ids: uuidV7IdGenerator,
})();
if (discarded > 0) console.log(`Discarded ${discarded} interrupted draft(s)`);
// 前のプロセスや前の評価で途中になった確かめを、承認待ちへ戻す。確かめの状態のまま残すと、画面が「確かめています」を出し続けるため。
// worktree の片付けは git の錠を通すので、この後の着手の確かめより先に流れる。
const interruptedVerifications = createInterruptVerifications({
  preparations: preparationRecords,
  git,
  gitTurn,
  folders: createRunFolders({ runsDir: dirs.runs }),
  clock: systemClock,
  onError: logError,
})();
if (interruptedVerifications.returned > 0) {
  console.log(
    `Returned ${interruptedVerifications.returned} interrupted verification(s) to approval`,
  );
}
// 起動時の完全な削除と片付けは、一時停止の後に流す。失敗にした実行の片付けの予定も、この回で片付けるため。
purge();
watchStart();
watchPullRequests();
const startTimer = setInterval(watchStart, START_INTERVAL_MS);
const pullRequestTimer = setInterval(
  watchPullRequests,
  PULL_REQUEST_INTERVAL_MS,
);
Reflect.set(globalThis, RUNNER_SLOT, () => {
  stopped = true;
  clearInterval(startTimer);
  clearInterval(pullRequestTimer);
  control.stopAll();
  registry.stopAll();
});

// 子のプロセスは別のプロセスグループで動くので、端末の Ctrl-C は届かない。終わる前に、こちらから止める。
// 止める関数は、合図を受けた時点のものを RUNNER_SLOT から読む。評価し直した後も、最新の見張りを止めるため。
if (Reflect.get(globalThis, SIGNALS_SLOT) !== true) {
  Reflect.set(globalThis, SIGNALS_SLOT, true);
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      const stopRunner: unknown = Reflect.get(globalThis, RUNNER_SLOT);
      if (typeof stopRunner === "function") {
        Reflect.apply(stopRunner, undefined, []);
      }
      // 合図で終わったことを、シェルの慣例どおり 128 + 合図の番号で示す。
      process.exit(128 + constants.signals[signal]);
    });
  }
}

console.log(`🚀 Server running at ${server.url}`);
