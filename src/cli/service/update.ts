import { dirname, join } from "node:path";

import { z } from "zod";

import { CliError, failure } from "@/cli/errors";
import { shellWord } from "@/cli/lib/shell";
import { doneElapsed } from "@/cli/lib/step";
import { toOneLine } from "@/cli/lib/text";
import type { ServiceBackend, ServiceState } from "@/cli/service/backend";
import { locationsOf } from "@/cli/service/definition";
import type { ServerAnswer, ServiceHost } from "@/cli/service/host";
import { keepingLastUpdate, lastUpdatePath } from "@/cli/service/last-update";
import { makeLogDir } from "@/cli/service/log-dir";
import {
  backendOf,
  bunOf,
  type Definition,
  type FactoryAnswer,
  KEY_MISMATCH_HINT,
  mayRun,
  readDefinition,
  refuseWhileDataHeld,
  refuseWhilePortHeld,
  refuseWhileRunInProgress,
  releasingOnFailure,
  requireDefinition,
  rotateLog,
  type ServerHold,
  type ServiceDeps,
  SILENT_SAY,
  waitForFactory,
  waitUntilUnloaded,
} from "@/cli/service/service";
import { withServiceLock } from "@/cli/service/service-lock";
import { guardSignals, type SignalGuard } from "@/cli/service/signal-guard";
import { markingStop } from "@/cli/service/stop-mark";
import { findTool, refreshToolPaths } from "@/cli/service/tools";
import {
  advanceTo,
  commitOfTag,
  createGit,
  fetchRelease,
  type Git,
  hasAddedFiles,
  type Head,
  isAncestor,
  isClean,
  listTags,
  readHead,
  readOriginUrl,
  rewindTo,
} from "@/cli/service/update-git";
import { notifyOnStop } from "@/cli/service/update-notify";
import {
  createRecorder,
  NO_RECORDER,
  type UpdateOutcome,
  type UpdateRecorder,
} from "@/cli/service/update-record";
import {
  formatReport,
  notServiceReport,
  UPDATE_REPORT_FORMAT,
  type UpdateBlocker,
} from "@/cli/service/update-report";
import {
  parseOrigin,
  type Repository,
  verifyCheck,
} from "@/cli/service/update-verify";
import { formatPairs } from "@/cli/table";
import { highestReleaseTag } from "@/cli/version";
import { COMMAND_NAME } from "@/shared/app-name";

/**
 * 更新した後、新しいサーバーが答えるのを待つ上限(ミリ秒)。
 *
 * 起動のときに、DB の退避とマイグレーションを済ませてから、待ち受けを始める。
 * DB が大きいと、退避に時間がかかるので、再起動の待ち(20秒)より長くする。
 */
const UPDATE_ANSWER_WAIT_MS = 120_000;

// `mise bin-paths` の待ち時間の上限(ミリ秒)。手元の設定を読むだけである。
const BIN_PATHS_TIMEOUT_MS = 10_000;

// `mise install` と `bun install` の待ち時間の上限(ミリ秒)。道具や依存を、ネットワークから取ることがある。
// 時間切れでは、孫のプロセスまで止める(`killGroup`)。戻す操作が、同じフォルダで、入れ直すため。
const INSTALL_TIMEOUT_MS = 15 * 60_000;

// git が、リポジトリを探すときの場所を決める変数。作業のフォルダは `-C` で決めるので、呼んだシェルのものは、渡さない。
const GIT_LOCATION_VARIABLES = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
  "GIT_NAMESPACE",
  "GIT_PREFIX",
] as const;

// git が、利用者に問い合わせて待ち続けないようにする。標準入力も閉じている。
// `GIT_OPTIONAL_LOCKS=0` は、`git status` に、索引の更新を試みさせない。
// サーバーの見張りが、チェックアウトで作業している利用者の `git add` や `git commit` を、索引の鍵で邪魔しないため。
// `GIT_ASKPASS` と `SSH_ASKPASS` は空にする。ログインに失敗しても、利用者の環境の askpass の窓を、出さないため。
const GIT_ENV = {
  GIT_TERMINAL_PROMPT: "0",
  GIT_OPTIONAL_LOCKS: "0",
  GIT_ASKPASS: "",
  SSH_ASKPASS: "",
  // 標準エラーの文を、利用者の言語に訳させない。取得の失敗の種類を、文で見分けるため(`update-git.ts` の `REF_CLASH`)。
  LC_ALL: "C",
} as const;

// gh が、問い合わせず、色も付けないようにする。
const GH_ENV = { GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } as const;

/** `update` のオプション。 */
export type UpdateOptions = {
  /** サービスとチェックアウトを変えず、新しい版があるかだけを伝えるか。 */
  readonly check: boolean;
  /** 実行が進行中でも、止めてよいか。 */
  readonly now: boolean;
  /** 確かめた結果を、人向けの表でなく、JSON の1行で出すか。`check` と一緒のときだけ。 */
  readonly json?: boolean;
  /**
   * この pid のプロセスが、サービスのサーバーであるときだけ確かめる。`json` と一緒のときだけ。
   * 違うか、サービスの pid を読めなければ、git も gh も呼ばずに、サービスではないと答える。
   */
  readonly serverPid?: number | undefined;
  /**
   * 経過と終わりの形を書く、記録のファイルの絶対パス。
   * 裏で動かす更新(`update-job.ts`)が付ける。付けなければ、何も書かない。
   */
  readonly report?: string | undefined;
};

/** 更新先に選んだ、リリース。 */
type Release = {
  /** リリースのタグ(`vX.Y.Z`)。 */
  readonly tag: string;
  /** そのタグが指す、完全なコミット。 */
  readonly commit: string;
};

// 飛ばしたタグと、その理由。
type Skipped = { readonly tag: string; readonly reason: string };

// 更新先の選び方の結果。
type Choice =
  // チェックアウトより新しく、CI を通ったリリースがある。
  | { readonly kind: "update"; readonly release: Release }
  // チェックアウトは、いちばん新しい候補を含んでいる。`same` は、ちょうど同じコミットか。
  | {
      readonly kind: "current";
      readonly release: Release;
      readonly same: boolean;
    }
  // 候補がない。
  | { readonly kind: "none" };

// 道具に渡す環境変数を作る。
// `afktory update` は、利用者のシェルで動き、手で更新するときと同じ道具を動かす。
// そのため、シェルの環境をすべて渡す(`MISE_*`、トークン、プロキシ、`SSL_CERT_FILE` など)。
// `resolveBun` も、シェルの環境で `mise which bun` を動かす。インストールと探す側が、食い違わないためである。
// `without` の変数だけは、渡さない。`extra` は、シェルの値に勝つ。
function toolEnv(
  host: ServiceHost,
  path: string,
  extra: Readonly<Record<string, string>>,
  without: readonly string[] = [],
): Record<string, string> {
  const env: Record<string, string> = { PATH: path, HOME: host.home };
  for (const [name, value] of Object.entries(host.env)) {
    if (value !== undefined && !without.includes(name)) env[name] = value;
  }
  return { ...env, ...extra };
}

// PATH から、道具を探す。見つからなければ、チェックアウトとサービスを変えずに断る。
async function requireTool(
  host: ServiceHost,
  path: string,
  name: string,
): Promise<string> {
  const tool = await findTool(name, path, host.files.isExecutable);
  if (tool === undefined) {
    throw failure(
      `${name} が PATH に見つかりません。`,
      "更新は、これを PATH から探して動かします。チェックアウトとサービスは、変えていません。",
    );
  }
  return tool;
}

// 版を、人が読む形にする。タグがなければ、短いコミットだけ。
function versionText(tag: string | undefined, commit: string): string {
  const short = commit.slice(0, 7);
  return tag === undefined ? short : `${tag} (${short})`;
}

// 短いコミットと完全なコミットが、同じものを指すか。
function sameCommit(short: string, full: string): boolean {
  return short.length >= 7 && full.startsWith(short);
}

// サーバーの答えを、人が読む形にする。
function serverText(answer: ServerAnswer): string {
  if (answer.kind === "none") return "動いていません";
  if (answer.kind === "unknown") return "答えを読めません";
  if (answer.commit === undefined)
    return answer.tag ?? "バージョンを返しません";
  return versionText(answer.tag, answer.commit);
}

// 新しいサーバーが、更新先の版を名乗っているか。
function reportsRelease(answer: FactoryAnswer, release: Release): boolean {
  return (
    answer.tag === release.tag &&
    answer.commit !== undefined &&
    sameCommit(answer.commit, release.commit)
  );
}

// チェックアウトより新しい、CI を通ったリリースを選ぶ。
// 版が大きい順に見て、最初に当てはまるものにする。当てはまらないものは、`skipped` に残して、飛ばす。
// チェックアウトがすでに含んでいるリリースに当たったら、それより後は見ない。更新する先がないため。
async function chooseRelease(
  deps: ServiceDeps,
  git: Git,
  gh: { readonly path: string; readonly env: Record<string, string> },
  repository: Repository,
  head: Head,
  skipped: Skipped[],
): Promise<Choice> {
  const { host } = deps;
  let names = await listTags(git);
  for (;;) {
    const tag = highestReleaseTag(names);
    if (tag === undefined) return { kind: "none" };
    names = names.filter((name) => name !== tag);
    const commit = await commitOfTag(git, tag);
    if (commit === undefined) {
      skipped.push({ tag, reason: "指すコミットを読めません" });
      continue;
    }
    if (!(await isAncestor(git, commit, "refs/remotes/origin/main"))) {
      skipped.push({ tag, reason: "origin の main に含まれていません" });
      continue;
    }
    if (await isAncestor(git, commit, head.commit)) {
      return {
        kind: "current",
        release: { tag, commit },
        same: commit === head.commit,
      };
    }
    const reason = await checkReason(host, gh, repository, commit);
    if (reason === undefined) {
      return { kind: "update", release: { tag, commit } };
    }
    skipped.push({ tag, reason });
  }
}

// コミットの CI を確かめる。通っていれば undefined、通っていなければ、その理由。
// gh が答えないときは、飛ばさずに、断る。確かめられないリリースに、更新しないため。
async function checkReason(
  host: ServiceHost,
  gh: { readonly path: string; readonly env: Record<string, string> },
  repository: Repository,
  commit: string,
): Promise<string | undefined> {
  const verdict = await verifyCheck(
    host.runTool,
    gh.path,
    gh.env,
    repository,
    commit,
  );
  if (verdict.kind === "passed") return undefined;
  if (verdict.kind === "not-passed") return verdict.reason;
  throw failure(
    "リリースの CI の結果を GitHub から確認できませんでした。",
    [
      "gh が動くか、GitHub にログインしているかを確認してください。",
      "  gh auth status",
      "ネットワークに接続しているかも確認してください。",
      "チェックアウトとサービスは、変えていません。",
    ].join("\n"),
  );
}

// 飛ばしたタグを、標準エラーに伝える。
function reportSkipped(deps: ServiceDeps, skipped: readonly Skipped[]): void {
  for (const { tag, reason } of skipped) {
    deps.say.note(`${tag} は飛ばしました: ${reason}`);
  }
}

// 確かめるだけのときに出す、今の版と、最新の版の表。
function reportVersions(
  deps: ServiceDeps,
  head: Head,
  server: ServerAnswer,
  choice: Choice,
): void {
  const latest =
    choice.kind === "none"
      ? "なし"
      : versionText(choice.release.tag, choice.release.commit);
  const rows: readonly (readonly [string, string])[] = [
    ["チェックアウト", versionText(head.tag, head.commit)],
    ["サーバー", serverText(server)],
    ["最新のリリース", latest],
  ];
  const lines = formatPairs(
    rows.map(
      ([label, value]) =>
        [{ text: label, paint: deps.say.style.dim }, { text: value }] as const,
    ),
  );
  for (const line of lines) deps.say.line(line);
  deps.say.blank();
}

// サーバーが、チェックアウトと違う版で動いているときは、起こし直しを勧める。
function reportStaleServer(
  deps: ServiceDeps,
  head: Head,
  server: ServerAnswer,
): void {
  if (
    server.kind === "factory" &&
    server.commit !== undefined &&
    !sameCommit(server.commit, head.commit)
  ) {
    deps.say.mark(
      "attention",
      `サーバーは、まだ古いバージョン（${versionText(server.tag, server.commit)}）で動いています。`,
    );
    deps.say.detail(
      `${COMMAND_NAME} service restart で、起こし直してください。`,
    );
  }
}

// 更新の先がないときの伝え方。1行目の文を返す。
function reportNoUpdate(
  deps: ServiceDeps,
  head: Head,
  server: ServerAnswer,
  choice: Exclude<Choice, { readonly kind: "update" }>,
): string {
  if (choice.kind === "none") {
    throw noReleaseFailure();
  }
  const headline = choice.same
    ? `最新です: ${versionText(head.tag, head.commit)}`
    : `チェックアウトは、最新のリリース ${choice.release.tag} より先に進んでいます。`;
  deps.say.mark(choice.same ? "done" : "idle", headline);
  reportStaleServer(deps, head, server);
  return headline;
}

// バックアップのフォルダにあるファイルの名前。フォルダがなければ空。読めなければ undefined。
async function readBackups(
  host: ServiceHost,
  folder: string,
): Promise<readonly string[] | undefined> {
  try {
    return (await host.files.listDirectory(folder)) ?? [];
  } catch {
    return undefined;
  }
}

/** 更新が、どこまで進んだか。失敗の後の戻し方を決める。 */
type Progress = {
  /** チェックアウトを動かし始めたか。 */
  swapped: boolean;
  /** 定義のファイルを書き換えたか。 */
  rewritten: boolean;
  /** サービスを起こそうとしたか。起こした後の失敗では、DB のマイグレーションが始まったかもしれない。 */
  started: boolean;
  /** 起こした後、サーバーが答えるのを待ちきれずに、時間切れになったか。 */
  answerTimedOut: boolean;
};

const miseTomlSchema = z.object({ tools: z.record(z.string(), z.unknown()) });

// チェックアウトの `mise.toml` が挙げる道具の名前。読めなければ空にして、入れる道具を mise に任せる。
// 名前を渡さないと、mise は、利用者の全体の設定にある道具も入れる。そのどれかが入らないだけで、更新も、元に戻すのも失敗する。
// 全体の設定を読ませない形(`setup`)にはしない。サービスを止めた後なので、信頼やプロキシの設定まで失って、戻せなくなると困るため。
async function toolsOf(
  host: ServiceHost,
  root: string,
): Promise<readonly string[]> {
  const text = await host.files.readText(join(root, "mise.toml"));
  if (text === undefined) return [];
  try {
    return Object.keys(miseTomlSchema.parse(Bun.TOML.parse(text)).tools);
  } catch {
    return [];
  }
}

// 道具と依存を入れる。入れた後の、チェックアウトの Bun を返す。
async function installDependencies(
  host: ServiceHost,
  mise: string,
  root: string,
  env: Readonly<Record<string, string>>,
): Promise<string> {
  const tools = await toolsOf(host, root);
  const installed = await host.runTool([mise, "install", ...tools], {
    env,
    cwd: root,
    timeoutMs: INSTALL_TIMEOUT_MS,
    killGroup: true,
  });
  if (installed?.code !== 0) {
    throw failure(
      "mise install が失敗しました。",
      "チェックアウトで mise install を手で実行して、理由を確認してください。",
    );
  }
  const bun = await bunOf(host, root);
  const dependencies = await host.runTool(
    [bun, "install", "--frozen-lockfile"],
    { env, cwd: root, timeoutMs: INSTALL_TIMEOUT_MS, killGroup: true },
  );
  if (dependencies?.code !== 0) {
    throw failure(
      "bun install が失敗しました。",
      "チェックアウトで bun install --frozen-lockfile を手で実行して、理由を確認してください。",
    );
  }
  return bun;
}

// サービスを止める(無効にして、外す)。次の `afktory service start` まで、ログインしても、起きない。
// 外す操作だけでは、ログインのたびに launchd が起こすため。
// 本当に外れたかを返す。失敗しても、投げない。
async function stopForGood(run: UpdateRun): Promise<boolean> {
  const { deps, backend, definition } = run;
  try {
    // 起こした後のサーバーの pid は、launchd に問い合わせず、DB の鍵の持ち主だけから読む。
    await markingStop(
      deps.host,
      { database: definition.database, servicePid: undefined, by: "update" },
      deps.say.note,
      async () => {
        await backend.stop();
        await waitUntilUnloaded(deps.host, backend);
      },
    );
    return true;
  } catch {
    return false;
  }
}

type UpdateRun = {
  readonly deps: ServiceDeps;
  readonly backend: ServiceBackend;
  readonly definition: Extract<Definition, { readonly kind: "ok" }>;
  readonly root: string;
  readonly git: Git;
  readonly mise: string;
  readonly env: Readonly<Record<string, string>>;
  readonly head: Head;
  readonly release: Release;
  /**
   * 更新の前に、サービスが読み込まれていたか。
   * 読み込まれていないのは、`afktory service stop` で止めたものなので、更新しても、起こさない。
   * 読み込まれていれば、動いていなくても(起動に失敗し続けていても)、更新の後に起こす。
   */
  readonly wasLoaded: boolean;
  /** シグナルの見張り。更新の間、CLI が半端なまま終わらないようにする。 */
  readonly guard: SignalGuard;
  /** 経過を書く口。記録しない更新では、何も書かない。 */
  readonly record: UpdateRecorder;
  /** 更新の前に、サービスの DB のファイルがあったか。 */
  readonly databaseExisted: boolean;
  readonly backupsFolder: string;
  readonly backupsBefore: readonly string[];
};

// 中断の合図を受けて、続きをやめたときの失敗の文。段階の行が、失敗と見分けるために比べる。
const INTERRUPTED_MESSAGE = "中断の合図を受けたので、更新を止めました。";

// シグナルを受けていたら、続きをやめる。投げた失敗は、元の版に戻す道に入る。
function stopIfInterrupted(run: UpdateRun): void {
  if (run.guard.interrupted()) throw failure(INTERRUPTED_MESSAGE);
}

// サービスを外す前に、シグナルを受けていたら、何も変えずに断る。
// 外す前の区切りで見るだけで、確かめや取得の途中では、終わらない。
function refuseIfInterrupted(guard: SignalGuard | undefined): void {
  if (guard?.interrupted() === true) {
    throw failure("中断の合図を受けたので、何も変えずに止めました。");
  }
}

// 道具と依存を入れる段階を、1行で見せる。失敗したら、失敗の行を残して、投げ直す。
async function installingTools(
  run: UpdateRun,
  progress: Progress,
): Promise<string> {
  const { deps, root, git, mise, env, head, release } = run;
  const { host, say } = deps;
  const step = say.step("ツールと依存をインストールしています", {
    plain: `チェックアウトを進めます: ${versionText(release.tag, release.commit)}`,
  });
  try {
    stopIfInterrupted(run);
    progress.swapped = true;
    await run.record.enter("swap");
    await advanceTo(git, head, release.commit);
    stopIfInterrupted(run);
    say.plain("ツールと依存をインストールします（mise install、bun install）…");
    await run.record.enter("tools");
    const bun = await installDependencies(host, mise, root, env);
    step.done("ツールと依存をインストールしました");
    return bun;
  } catch (error) {
    step.fail(
      error instanceof CliError && error.message === INTERRUPTED_MESSAGE
        ? "中断の合図を受けたので、止めました"
        : "ツールと依存をインストールできませんでした",
    );
    throw error;
  } finally {
    step.clear();
  }
}

// サービスを起こして、新しいサーバーが更新先の版を名乗るのを待つ。待つ間を、1行で見せる。
async function startingServer(
  run: UpdateRun,
  progress: Progress,
): Promise<void> {
  const { deps, backend, definition, release } = run;
  const { host, say } = deps;
  const step = say.step("サーバーの答えを待っています");
  try {
    progress.started = true;
    await run.record.enter("start");
    await backend.start();
    say.plain(
      `サーバーが答えるのを待っています（最長${UPDATE_ANSWER_WAIT_MS / 1000}秒）…`,
    );
    await run.record.enter("verify");
    const answer = await waitForFactory(
      host,
      definition.port,
      UPDATE_ANSWER_WAIT_MS,
    );
    // 答えはしたので、起動の途中とは見なさない(`answerTimedOut` を立てない)。
    if (answer === "unauthorized") {
      step.fail("新しいサーバーが、アクセスキーを受け付けませんでした");
      throw failure(
        "新しいサーバーが、アクセスキーを受け付けませんでした。",
        KEY_MISMATCH_HINT,
      );
    }
    if (answer === undefined) {
      progress.answerTimedOut = true;
      step.fail("新しいサーバーが、答えませんでした");
      throw failure("新しいサーバーが、時間内に答えませんでした。");
    }
    if (!reportsRelease(answer, release)) {
      step.fail("新しいサーバーのバージョンが更新先と違います");
      throw failure(
        `新しいサーバーのバージョンが更新先と違います。更新先: ${versionText(release.tag, release.commit)}、サーバー: ${serverText(answer)}`,
      );
    }
    step.done("新しいバージョンで起動しました");
  } catch (error) {
    step.fail("新しいバージョンで起動できませんでした");
    throw error;
  } finally {
    step.clear();
  }
}

// 定義の環境変数の、PATH の道具のフォルダを、進めたチェックアウトの版に揃える。
// 揃えないと、`mise.toml` で上げた道具(gh など)を、サーバーが古い版のまま使い続ける。
// mise が答えなければ、そのままにする。古い版でも動くので、更新は止めない。
async function refreshEnvironment(
  run: UpdateRun,
): Promise<Readonly<Record<string, string>>> {
  const { deps, mise, env, root } = run;
  const { environment } = run.definition.installed;
  const path = environment["PATH"];
  if (path === undefined) return environment;
  const listed = await deps.host.runTool([mise, "bin-paths"], {
    env,
    cwd: root,
    timeoutMs: BIN_PATHS_TIMEOUT_MS,
  });
  if (listed?.code !== 0) {
    deps.say.line(
      "ツールの場所を mise で確認できなかったので、定義の PATH は変えていません。",
    );
    return environment;
  }
  const refreshed = refreshToolPaths(path, listed.stdout.trim().split("\n"));
  return refreshed === path ? environment : { ...environment, PATH: refreshed };
}

// 更新の本体のうち、止めた後にする部分。
async function swapAndStart(run: UpdateRun, progress: Progress): Promise<void> {
  const { deps, backend, definition } = run;
  const { host, say } = deps;
  await makeLogDir(host, backend);
  await rotateLog(host, backend, say);
  const bun = await installingTools(run, progress);
  stopIfInterrupted(run);
  const [current, ...rest] = definition.installed.programArguments;
  const installed = definition.installed.environment;
  const environment = await refreshEnvironment(run);
  if (bun !== current || environment !== installed) {
    // 道具の版が変わったので、定義の Bun のパスと PATH だけを書き換える。ほかは、そのままにする。
    const text = backend.render({
      programArguments: [bun, ...rest],
      workingDirectory: definition.installed.workingDirectory,
      environment,
    });
    progress.rewritten = true;
    await host.files.writeText(backend.unitPath, text, 0o600);
    if (bun !== current) {
      say.line(`定義の Bun を書き換えました: ${toOneLine(say.place(bun))}`);
    }
    if (environment !== installed) {
      say.line("定義の PATH を新しいツールの場所に書き換えました");
    }
  }
  // 読み込まれていなかったサービスは、起こさない。`afktory service stop` で止めたのは、利用者の判断のため。
  if (!run.wasLoaded) return;
  stopIfInterrupted(run);
  await startingServer(run, progress);
}

// 元に戻す途中で、マイグレーションの跡が見つかった。戻さずに、止めたままにする。
class MigrationSuspected extends Error {
  constructor(readonly evidence: readonly string[]) {
    super("The migration may have started while the service was stopping.");
  }
}

// 元の版に戻して、起こし直す。元は読み込まれていなかったなら、止めたままにする。
async function rollBack(run: UpdateRun, progress: Progress): Promise<void> {
  const { deps, backend, definition, root, git, mise, env, head } = run;
  const { host, say } = deps;
  await run.record.enter("rollback");
  const step = say.step("元のバージョンに戻しています", {
    plain: `元のバージョンに戻します: ${versionText(head.tag, head.commit)}`,
  });
  try {
    // 動いているサーバーの下で、チェックアウトを動かさない。外れたと確かめられなければ、何も動かさない。
    if (run.wasLoaded && !(await stopForGood(run))) {
      throw failure(
        "サービスを止められなかったので、チェックアウトを動かしていません。",
      );
    }
    // 外れたと確かめた今、もう一度、マイグレーションの跡を見る。
    // 最初に見てから、外れるまでの間に、動いていたサーバーが、始めたかもしれない。
    if (progress.started) {
      const evidence = await migrationEvidence(run, progress);
      if (evidence !== undefined) throw new MigrationSuspected(evidence);
    }
    if (progress.swapped) {
      await rewindTo(git, head);
      await installDependencies(host, mise, root, env);
    }
    if (progress.rewritten) {
      await host.files.writeText(backend.unitPath, definition.text, 0o600);
    }
    if (!run.wasLoaded) {
      step.done("元のバージョンに戻しました");
      return;
    }
    await backend.start();
    step.done("元のバージョンに戻しました");
  } catch (error) {
    step.fail(
      error instanceof MigrationSuspected
        ? "元のバージョンには戻していません"
        : "元のバージョンに戻せませんでした",
    );
    throw error;
  } finally {
    step.clear();
  }
  await waitForOriginal(run);
}

// 元の版のサーバーが答えるのを待つ。起こす前と同じ長さだけ待つ。起動の途中の元のサーバーを、止めてしまわないため。
async function waitForOriginal(run: UpdateRun): Promise<void> {
  const { deps, definition, head } = run;
  const step = deps.say.step("元のバージョンのサーバーの応答を待っています");
  try {
    const answer = await waitForFactory(
      deps.host,
      definition.port,
      UPDATE_ANSWER_WAIT_MS,
    );
    if (answer === "unauthorized") {
      step.fail("元のバージョンのサーバーがアクセスキーを受け付けませんでした");
      throw failure(
        "元のバージョンのサーバーがアクセスキーを受け付けませんでした。",
        KEY_MISMATCH_HINT,
      );
    }
    if (answer === undefined) {
      step.fail("元のバージョンのサーバーが応答しませんでした");
      throw failure("元のバージョンのサーバーが時間内に応答しませんでした。");
    }
    // 版を知らせない古いサーバーは、確かめられないので、答えたことだけで足りるとする。
    if (
      answer.commit !== undefined &&
      !sameCommit(answer.commit, head.commit)
    ) {
      step.fail("元のバージョンのサーバーが、違うバージョンを返しています");
      throw failure(
        `元のバージョンのサーバーが、違うバージョンを返しています。元のバージョン: ${versionText(head.tag, head.commit)}、サーバー: ${serverText(answer)}`,
      );
    }
    step.done("元のバージョンで起動しました");
  } finally {
    step.clear();
  }
}

// 書き換えた定義を、元の本文に戻す。戻せたか。
async function restoreDefinition(run: UpdateRun): Promise<boolean> {
  try {
    await run.deps.host.files.writeText(
      run.backend.unitPath,
      run.definition.text,
      0o600,
    );
    return true;
  } catch {
    return false;
  }
}

// 手で元に戻すときの手順。
// 定義は、先に元の本文を書き戻す。戻せなかったときだけ、`install` を案内する。
// `install` は、定義を、コマンドを動かしたチェックアウトと、オプションから、作り直すためである。
function manualSteps(run: UpdateRun, definitionNeedsHand: boolean): string[] {
  const { root, head } = run;
  const path = shellWord(root);
  return [
    head.branch === undefined
      ? `  git -C ${path} checkout --detach ${head.commit}`
      : `  git -C ${path} reset --keep ${head.commit}`,
    `  ${path} で、mise install と bun install --frozen-lockfile を実行する`,
    ...(definitionNeedsHand
      ? [
          "  定義の Bun のパスを、元に戻せませんでした。次で、書き直してください。",
          `    ${shellWord(join(root, `bin/${COMMAND_NAME}`))} service install`,
          "    サービスにしているチェックアウトの CLI で、最初に入れたときと同じ --database、--data-dir、--port を付けます。",
        ]
      : []),
    ...(run.wasLoaded ? [`  ${COMMAND_NAME} service start`] : []),
  ];
}

// 理由の文を、1行にする。
function reasonOf(error: unknown): string {
  return toOneLine(error instanceof CliError ? error.message : String(error));
}

// 鍵を断られた失敗があれば、その次の手を返す。`reasonOf` は何が起きたかの文だけを取るので、次の手は、ここで拾う。
function keyHintOf(...errors: readonly unknown[]): string[] {
  const refused = errors.some(
    (error) => error instanceof CliError && error.hint === KEY_MISMATCH_HINT,
  );
  return refused ? [KEY_MISMATCH_HINT] : [];
}

// `drizzle.config.ts` の、マイグレーションを置くフォルダ(`out`)。
const MIGRATIONS_OUT = /\bout:\s*"([^"]+)"/;

/**
 * `drizzle.config.ts` の中身から、マイグレーションを置くフォルダ(`out`)を読む。
 *
 * 読めないときは、マイグレーションを足したかを調べられなくなり、更新は、安全の側に倒れる。
 * 本物の設定ファイルが読めることは、テストが確かめる。
 *
 * @param config `drizzle.config.ts` の中身。
 * @returns チェックアウトの一番上からのパス。見つからなければ undefined。
 */
export function migrationsFolderOf(config: string): string | undefined {
  return MIGRATIONS_OUT.exec(config)?.[1];
}

// 新しい版が、マイグレーションのファイルを足しているか。調べられないときは、足していると見なす。
async function addsMigrations(run: UpdateRun): Promise<boolean> {
  const config = await run.deps.host.files.readText(
    join(run.root, "drizzle.config.ts"),
  );
  const folder = config === undefined ? undefined : migrationsFolderOf(config);
  if (folder === undefined) return true;
  return (
    (await hasAddedFiles(
      run.git,
      run.head.commit,
      run.release.commit,
      folder,
    )) ?? true
  );
}

// 起こそうとした後の失敗で、DB のマイグレーションが始まったかもしれない理由。始まっていないと言えるときは undefined。
// 次のどれかなら、始まったかもしれない。
// - DB の退避が増えた(サーバーは、DB がすでにあって、当てる分があるときに退避する)
// - 退避のフォルダを読めない
// - 更新の前には DB がなく、新しい版がマイグレーションを足している(退避は作られない。DB が作られ、当たったかもしれない)
async function migrationEvidence(
  run: UpdateRun,
  progress: Progress,
): Promise<readonly string[] | undefined> {
  const after = await readBackups(run.deps.host, run.backupsFolder);
  if (after === undefined) {
    return [
      "DB の退避のフォルダを読めなかったので、マイグレーションが始まったかを確認できませんでした。",
      `フォルダ: ${toOneLine(run.backupsFolder)}`,
    ];
  }
  const added = after.filter((name) => !run.backupsBefore.includes(name));
  if (added.length > 0) {
    return [
      "DB のマイグレーションが始まっていたので、元のバージョンには戻していません。",
      ...added.map(
        (name) =>
          `マイグレーションの前の DB: ${toOneLine(join(run.backupsFolder, name))}${progress.answerTimedOut ? "（書いている途中で止めたので、完全とは限りません）" : ""}`,
      ),
    ];
  }
  if (run.databaseExisted || !(await addsMigrations(run))) return undefined;
  return [
    "更新の前には DB がなく、新しいバージョンはマイグレーションを追加しています。",
    "起動の途中で失敗しても、DB が作られて、マイグレーションが当たったかもしれません。元のバージョンには戻していません。",
    `DB: ${toOneLine(run.definition.database)}`,
    "戻す DB の退避は、ありません。元のバージョンに戻すなら、DB（と -wal、-shm）を消すと、元のバージョンが作り直します。",
  ];
}

// 答えの時間切れの後も、サービスが動いていて、DB の退避が増えているとき、その退避のファイル。
// サーバーは、退避を `VACUUM INTO` で書き、マイグレーションを当ててから、待ち受けを始める。
// 大きい DB では、待ちきれずに、まだ起動の途中のことがある。そのサーバーを止めると、退避が書きかけで残る。
async function stillStarting(
  run: UpdateRun,
): Promise<readonly string[] | undefined> {
  let state: ServiceState;
  try {
    state = await run.backend.inspect();
  } catch {
    return undefined;
  }
  // 起動した回数が 1(起こしたのは、更新の1回だけ)で、増えた退避も1つのときだけ、起動の途中と見なす。
  // マイグレーションに失敗するサーバーは、終わって、launchd が(30秒以内に)起こし直す。
  // 2回以上起動していれば、落ち続けている。回数が分からなければ、見分けられないので、起動の途中とは見なさない。
  if (!state.loaded || state.running !== true || state.runs !== 1) {
    return undefined;
  }
  const after = await readBackups(run.deps.host, run.backupsFolder);
  const added = after?.filter((name) => !run.backupsBefore.includes(name));
  if (added === undefined || added.length !== 1) return undefined;
  return [
    "新しいサーバーは、まだ起動の途中です。マイグレーションを当てている途中と見られます。",
    "停止も、元に戻すこともしていません。更新後のバージョンは、まだ確認できていません。",
    ...added.map(
      (name) =>
        `DB の退避: ${toOneLine(join(run.backupsFolder, name))}（起動が終わるまで、書いている途中のことがあります。完全とは限りません）`,
    ),
    "起動が終わったかは、次で確認してください。",
    `  ${COMMAND_NAME} version（サーバーのバージョンが更新先になれば完了です）`,
    `  ${COMMAND_NAME} service status`,
    `  ${COMMAND_NAME} service logs`,
  ];
}

// 更新が失敗した後の始末。必ず投げる。
// 起こそうとする前の失敗は、いつでも元の版に戻せる。
// 起こそうとした後の失敗は、マイグレーションが始まったかもしれないとき(`migrationEvidence`)は、コードを戻さず、止めたままにする。
// マイグレーションが始まった疑いがあるとき、戻さずに、止めたままにする失敗。
function stayStoppedFailure(
  run: UpdateRun,
  message: string,
  evidence: readonly string[],
  stopped: boolean,
): CliError {
  return failure(
    message,
    [
      ...evidence,
      stopped
        ? "サービスは、止めたままです。"
        : `サービスを止められませんでした。${COMMAND_NAME} service stop で、止めてください。`,
      `元のバージョンに戻すときは、${join(run.root, "docs/reference/data.md")} の「戻す」と、${join(run.root, "docs/reference/upgrading.md")} の「古いバージョンに戻すとき」に従ってください。`,
      `原因を直して、新しいバージョンのまま起動するときは、${COMMAND_NAME} service start を実行してください。`,
    ].join("\n"),
  );
}

// 失敗の後の始末の結果。投げる失敗と、記録に書く終わりの形。
type Recovery = {
  readonly failure: CliError;
  readonly outcome: UpdateOutcome;
};

async function recover(
  run: UpdateRun,
  progress: Progress,
  error: unknown,
): Promise<never> {
  const { failure: thrown, outcome } = await settle(run, progress, error);
  await run.record.finish(outcome, thrown.message);
  throw thrown;
}

// 更新が失敗した後の始末。投げる失敗と、終わりの形を決める。
async function settle(
  run: UpdateRun,
  progress: Progress,
  error: unknown,
): Promise<Recovery> {
  const { head } = run;
  const message = `更新に失敗しました: ${reasonOf(error)}`;
  if (progress.answerTimedOut) {
    const starting = await stillStarting(run);
    if (starting !== undefined) {
      return {
        failure: failure(message, starting.join("\n")),
        outcome: "unconfirmed",
      };
    }
  }
  const evidence = progress.started
    ? await migrationEvidence(run, progress)
    : undefined;
  if (evidence !== undefined) {
    const stopped = await stopForGood(run);
    return {
      failure: stayStoppedFailure(run, message, evidence, stopped),
      outcome: stopped ? "left-stopped" : "unconfirmed",
    };
  }
  try {
    await rollBack(run, progress);
  } catch (rollbackError) {
    // 戻す途中で、マイグレーションの跡が見つかった。サービスは、もう外れている。
    if (rollbackError instanceof MigrationSuspected) {
      return {
        failure: stayStoppedFailure(run, message, rollbackError.evidence, true),
        outcome: "left-stopped",
      };
    }
    const stopped = !run.wasLoaded || (await stopForGood(run));
    // 手で戻す前に、定義だけは、元の本文を書き戻しておく。
    const definitionNeedsHand =
      progress.rewritten && !(await restoreDefinition(run));
    return {
      failure: failure(
        message,
        [
          `元のバージョンに戻す操作も失敗しました: ${reasonOf(rollbackError)}`,
          ...keyHintOf(error, rollbackError),
          stopped
            ? "サービスは、止めたままです。手で戻すときは、次を実行してください。"
            : `サービスを止められませんでした。先に ${COMMAND_NAME} service stop で止めてから、手で戻してください。`,
          ...manualSteps(run, definitionNeedsHand),
        ].join("\n"),
      ),
      outcome: stopped ? "left-stopped" : "unconfirmed",
    };
  }
  return {
    failure: failure(
      message,
      [
        `元のバージョン ${versionText(head.tag, head.commit)} に戻しました。`,
        run.wasLoaded
          ? "サービスは元のバージョンで動いています。"
          : "サービスは、止めたままです。更新の前から、読み込まれていませんでした。",
        ...keyHintOf(error),
      ].join("\n"),
    ),
    outcome: "rolled-back",
  };
}

// 止める前の確かめと、止めてからの更新。
async function runUpdate(
  run: Omit<
    UpdateRun,
    | "wasLoaded"
    | "guard"
    | "databaseExisted"
    | "backupsFolder"
    | "backupsBefore"
  >,
  now: boolean,
  early: SignalGuard | undefined,
  startedAt: number,
): Promise<void> {
  const { deps, backend, definition, git, head, release } = run;
  const { host, say } = deps;
  const state = await backend.inspect();
  if (!(await isClean(git))) {
    throw failure(
      "チェックアウトに、コミットしていない変更があります。",
      [
        `チェックアウト: ${toOneLine(run.root)}`,
        "変更をコミットするか、片付けてから、もう一度実行してください。チェックアウトとサービスは、変えていません。",
      ].join("\n"),
    );
  }
  if (!(await isAncestor(git, head.commit, release.commit))) {
    throw failure(
      "チェックアウトに、更新先に含まれないコミットがあります。",
      [
        `チェックアウト: ${toOneLine(run.root)}`,
        "更新は、先へ進めるだけです。ローカルのコミットは、別のブランチに移すなどして、片付けてください。",
        "チェックアウトとサービスは、変えていません。",
      ].join("\n"),
    );
  }
  // 動いているものを守る確かめ(DB、実行の進行中)は、動いているかもしれないサービスにだけ要る。
  const own = mayRun(state) ? state : undefined;
  await refuseWhileDataHeld(host, definition.database, own);
  if (own === undefined) await refuseWhilePortHeld(host, definition.port);
  const backupsFolder = join(dirname(definition.database), "backups");
  const backupsBefore = await readBackups(host, backupsFolder);
  if (backupsBefore === undefined) {
    throw failure(
      "DB の退避のフォルダを読めませんでした。",
      [
        `フォルダ: ${toOneLine(backupsFolder)}`,
        "権限を確認してください。チェックアウトとサービスは変えていません。",
      ].join("\n"),
    );
  }
  const databaseExisted = await host.files.isFile(definition.database);
  refuseIfInterrupted(early);
  await run.record.enter("hold");
  const stopping = say.step("作業の区切りを待っています");
  // 止めるまで、新しい作業を始めないよう、サーバーに頼む。何も動いていなくても頼む。
  let hold: ServerHold | undefined;
  try {
    hold =
      own === undefined
        ? undefined
        : await refuseWhileRunInProgress(
            host,
            say,
            definition.port,
            "更新する",
            now,
            true,
          );
  } catch (error) {
    // 何も変えずに断った。失敗の文が、理由を伝える。
    stopping.clear();
    throw error;
  }
  say.plain(
    `更新します: ${versionText(head.tag, head.commit)} → ${versionText(release.tag, release.commit)}`,
  );
  // 外してから、起こし直しか、元に戻すまでの間に、CLI が終わると、半端な状態が残る。その間は、シグナルで終わらない。
  // 記録する更新は、取得の前から見張っているので(`early`)、その見張りを引き継ぐ。
  const guard =
    early ??
    guardSignals(() =>
      say.note(
        "中断の合図を受けました。サービスを安全な状態にするまで、続けます。",
      ),
    );
  try {
    await releasingOnFailure(hold, async () => {
      refuseIfInterrupted(early);
      await run.record.enter("stop");
      if (state.loaded) {
        try {
          await markingStop(
            host,
            {
              database: definition.database,
              servicePid: own?.pid,
              by: "update",
            },
            say.note,
            async () => {
              await backend.unload();
              await waitUntilUnloaded(host, backend);
            },
          );
        } catch (error) {
          stopping.fail("サービスを止められませんでした");
          throw error;
        }
      }
    });
    stopping.done("作業の区切りで止めました");
    const full: UpdateRun = {
      ...run,
      wasLoaded: state.loaded,
      guard,
      databaseExisted,
      backupsFolder,
      backupsBefore,
    };
    const progress: Progress = {
      swapped: false,
      rewritten: false,
      started: false,
      answerTimedOut: false,
    };
    try {
      await swapAndStart(full, progress);
    } catch (error) {
      await recover(full, progress, error);
    }
    const done = `更新しました: ${versionText(head.tag, head.commit)} → ${versionText(release.tag, release.commit)}`;
    say.conclude(
      `${release.tag} に更新しました。`,
      done,
      doneElapsed(host.now() - startedAt),
    );
    await run.record.finish("updated", done);
    if (!full.wasLoaded) {
      say.mark(
        "attention",
        `サービスは読み込まれていなかった（${COMMAND_NAME} service stop で止めたものなど）ので、起動していません。${COMMAND_NAME} service start で起動すると、新しいバージョンで動きます。`,
      );
      say.detail(
        "起動していないので、サーバーのバージョンは確認していません。",
      );
      return;
    }
    const after = (await readBackups(host, backupsFolder)) ?? [];
    for (const name of after.filter(
      (entry) => !backupsBefore.includes(entry),
    )) {
      say.line(
        `DB のマイグレーションを当てました。当てる前の DB: ${toOneLine(say.place(join(backupsFolder, name)))}`,
      );
    }
  } finally {
    stopping.clear();
    if (early === undefined) guard.release();
  }
}

/**
 * サービスのチェックアウトを、最新のリリースに更新して、起こし直す。
 *
 * 更新先は、`origin` の `main` に含まれ、CI の `check` が成功した、いちばん新しいリリースのタグである。
 * 更新の対象は、サービスの定義の作業のフォルダである。CLI を動かしているチェックアウトとは限らない。
 * まず `origin` から取る。取れなければ、チェックアウトとサービスを変えずに断る。
 * `check` なら、版を伝えるだけで終わる。サービスを止めることも、チェックアウトを動かすこともない(取得は、する)。
 *
 * 更新は、次の順に進む。
 * 0. 鍵を取る(`check` は取らない)。定義を読む前、`origin` から取る前に取る。サービスを変えるほかの操作が動いていれば、断る
 * 1. チェックアウトが、きれいで、先へ進めるだけで済み、DB を使うサーバーがほかにいないことを確かめる
 * 2. 実行が進行中なら、`now` がなければ断る。サーバーに新しい作業の開始を止めてもらい、動いている処理が終わるのを待つ
 * 3. サービスを外し、ログを退避する。読み込まれていなかったサービスは、外す操作も、起こす操作もしない
 * 4. チェックアウトを進め、`mise install` と `bun install --frozen-lockfile` を実行する。Bun のパスか PATH の道具の場所が変われば、定義だけ書き換える
 * 5. サービスを起こし、サーバーが更新先の版を名乗るまで待つ
 *
 * 外した後に失敗したときは、サービスを起こそうとしたかで分ける。
 * 起こそうとする前なら、チェックアウトと定義を元に戻して、元の版で起こす。
 * 起こそうとした後で、マイグレーションが始まったかもしれないとき(DB の退避が増えた、
 * または、DB がなかったところに新しい版がマイグレーションを足した)は、戻さず、止めたままにして、手順を示す。
 * 読み込まれていなかったサービスは、起こさないので、失敗しても、コードと依存と定義を戻すだけである。
 * サービスを変える操作は、OS の排他の鍵で、同時に1つしか進まない(`service install` などと共通)。外してから終わるまでは、シグナルでは終わらず、区切りで更新をやめて、元に戻す。
 * 止めたままにするときは、無効にして外す(`stop`)。ログインでも、自分では起動しない。
 *
 * `check` と `json` なら、結果を JSON の1行で、標準出力にだけ出す(`update-report.ts`)。
 * 経過の文と、飛ばしたタグの案内は出さない。失敗すれば、標準出力には何も出さず、終了コード 1 で終わる。
 * `serverPid` があれば、サービスの pid と比べる。違うか、読めなければ、git も gh も呼ばない。
 *
 * `report` があれば、段階が変わるたびに、記録に書き、どう終わっても、終わりの形を書く(`update-record.ts`)。
 * 記録を書けなくても、更新は止めない。
 * サービスを止める段階に進んだ更新は、`report` がなくても、終わった時刻を残す(`last-update.ts`)。サーバーが、自動の更新の間隔を数えるため。
 * 終わりの形が、止めたまま(`left-stopped`)か、確かめられない(`unconfirmed`)なら、記録を書いた後に、macOS の通知を出す(`update-notify.ts`)。
 * 記録する更新は、取得の前からシグナルを見張り、サービスを外す前の区切りで、何も変えずに断る。
 *
 * @param deps 環境と、出力の先。
 * @param options `check` は確かめるだけか。`now` は、実行が進行中でも止めてよいか。`json` と `serverPid` は、サーバーの見張りの口。`report` は、記録のファイル。
 * @throws {CliError} 確かめに通らないとき、更新に失敗したとき。
 */
export async function updateService(
  deps: ServiceDeps,
  options: UpdateOptions,
): Promise<void> {
  if (options.check && options.json === true) {
    await reportAsJson(deps, options.serverPid);
    return;
  }
  const backend = backendOf(deps.host);
  // 確かめるだけなら、何も変えないので、鍵は取らない。
  // 更新するときは、定義と版を読む前に鍵を取る。待つ間に、ほかの操作が終わっても、古い値で動かないためである。
  if (options.check) {
    await checkOrUpdate(deps, options, backend, NO_TRACKING);
    return;
  }
  if (options.report === undefined) {
    await withServiceLock(deps.host, backend, "update", () =>
      checkOrUpdate(deps, options, backend, NO_TRACKING),
    );
    return;
  }
  await updateWithRecord(deps, options, options.report, backend);
}

/** 更新の記録と、早めに掛けたシグナルの見張り。記録しない更新では、どちらもない。 */
type Tracking = {
  readonly record: UpdateRecorder;
  readonly early: SignalGuard | undefined;
};

const NO_TRACKING: Tracking = { record: NO_RECORDER, early: undefined };

// 記録の文に入れる、失敗の理由。
function recordedReason(error: unknown): string {
  return error instanceof CliError ? error.message : String(error);
}

// 記録しながら更新する。どう終わっても、終わりの形を書く。
// 終わりの形を決めた箇所(`recover` など)が書いていれば、ここでは書かない。
// サービスを外す段階に入った後の、決めていない失敗は、状態を確かめられない失敗にする。入る前なら、何も変えずに断ったことにする。
async function updateWithRecord(
  deps: ServiceDeps,
  options: UpdateOptions,
  report: string,
  backend: ServiceBackend,
): Promise<void> {
  const { host, say } = deps;
  const record = notifyOnStop(
    createRecorder(host, report, say.note),
    host,
    say.note,
  );
  const early = guardSignals(() =>
    say.note(
      "中断の合図を受けました。サービスを外す前なら、何も変えずに止めます。",
    ),
  );
  try {
    await record.enter("fetch");
    await withServiceLock(host, backend, "update", () =>
      checkOrUpdate(deps, options, backend, { record, early }),
    );
  } catch (error) {
    await record.finish(
      record.touched() ? "unconfirmed" : "refused",
      recordedReason(error),
    );
    throw error;
  } finally {
    early.release();
  }
}

// `serverPid` のプロセスが、サービスのサーバーか。サービスならその定義を返す。
// 読むのは launchd の状態と定義のファイルだけで、git も gh も呼ばない。
// サービスの pid と違うときと、読めないときは、サービスではないとする。
async function serviceOf(
  host: ServiceHost,
  serverPid: number | undefined,
): Promise<Extract<Definition, { readonly kind: "ok" }> | undefined> {
  if (host.backend === undefined) return undefined;
  const backend = backendOf(host);
  if (serverPid !== undefined) {
    let state: ServiceState;
    try {
      state = await backend.inspect();
    } catch {
      return undefined;
    }
    if (!state.loaded || state.pid !== serverPid) return undefined;
  }
  return requireDefinition(await readDefinition(host, backend));
}

// 新しいリリースがあるときの、更新できない理由。更新できるなら null。
// 並びは、更新の本体(`runUpdate`)の確かめと同じ。
async function blockerOf(
  git: Git,
  head: Head,
  release: Release,
): Promise<UpdateBlocker | null> {
  if (!(await isClean(git))) return "dirty";
  if (!(await isAncestor(git, head.commit, release.commit))) return "diverged";
  return null;
}

// 確かめた結果を、JSON の1行で出す。
async function reportAsJson(
  deps: ServiceDeps,
  serverPid: number | undefined,
): Promise<void> {
  const definition = await serviceOf(deps.host, serverPid);
  if (definition === undefined) {
    deps.say.line(formatReport(notServiceReport()));
    return;
  }
  const quiet: ServiceDeps = { host: deps.host, say: SILENT_SAY };
  const { git, head, choice } = await findRelease(quiet, definition);
  if (choice.kind === "none") throw noReleaseFailure();
  const update = choice.kind === "update";
  deps.say.line(
    formatReport({
      format: UPDATE_REPORT_FORMAT,
      service: { port: definition.port },
      head: { tag: head.tag ?? null, commit: head.commit },
      latest: choice.release,
      update,
      blocker: update ? await blockerOf(git, head, choice.release) : null,
    }),
  );
}

// origin から取って、チェックアウトの位置と、更新先を決める。
async function findRelease(
  deps: ServiceDeps,
  definition: Extract<Definition, { readonly kind: "ok" }>,
) {
  const { host, say } = deps;
  const root = definition.installed.workingDirectory;
  const path = host.env["PATH"] ?? "";
  const gitPath = await requireTool(host, path, "git");
  const ghPath = await requireTool(host, path, "gh");
  const git = createGit(
    host.runTool,
    gitPath,
    root,
    toolEnv(host, path, GIT_ENV, GIT_LOCATION_VARIABLES),
  );
  // 取る前に、origin を読む。GitHub でなければ、何も取らずに断る。
  const url = await readOriginUrl(git);
  const repository = parseOrigin(url);
  if (repository === undefined) {
    throw failure(
      "origin が、github.com のリポジトリではありません。",
      `origin: ${toOneLine(url)}`,
    );
  }
  // 終えたら、何も残さない。結果(題か、版の表)が、その行に代わる。
  const step = say.step("最新のリリースを確認しています", {
    plain: "origin から、最新のリリースを取得します…",
  });
  const skipped: Skipped[] = [];
  let found: { head: Head; choice: Choice };
  try {
    await fetchRelease(git, root, {
      url: `https://github.com/${repository.owner}/${repository.name}.git`,
      gh: ghPath,
      sleep: host.sleep,
    });
    const head = await readHead(git);
    const choice = await chooseRelease(
      deps,
      git,
      { path: ghPath, env: toolEnv(host, path, GH_ENV) },
      repository,
      head,
      skipped,
    );
    found = { head, choice };
  } finally {
    step.clear();
  }
  reportSkipped(deps, skipped);
  return { git, ...found, root, path };
}

// リリースのタグが1つもないときの失敗。
function noReleaseFailure(): CliError {
  return failure(
    "リリースのタグが見つかりません。",
    "origin の main に含まれるリリース（vX.Y.Z）が、1つもありません。",
  );
}

// 鍵を持っている(更新するとき)か、鍵が要らない(確かめるだけ)ときに、進める。
async function checkOrUpdate(
  deps: ServiceDeps,
  options: UpdateOptions,
  backend: ServiceBackend,
  tracking: Tracking,
): Promise<void> {
  const { host, say } = deps;
  const { record, early } = tracking;
  const startedAt = host.now();
  const definition = requireDefinition(await readDefinition(host, backend));
  const { git, head, choice, root, path } = await findRelease(deps, definition);
  if (choice.kind !== "none") {
    record.versions(
      { tag: head.tag ?? null, commit: head.commit },
      choice.release,
    );
  }
  refuseIfInterrupted(early);
  const server = await host.probeServer(definition.port);
  if (options.check) {
    reportVersions(deps, head, server, choice);
    if (choice.kind === "update") {
      say.mark(
        "attention",
        `更新があります。${COMMAND_NAME} update で、更新できます。`,
      );
    } else {
      reportNoUpdate(deps, head, server, choice);
    }
    return;
  }
  if (choice.kind !== "update") {
    await record.finish("current", reportNoUpdate(deps, head, server, choice));
    return;
  }
  const mise = await requireTool(host, path, "mise");
  say.title(`${head.tag ?? head.commit.slice(0, 7)} → ${choice.release.tag}`);
  say.blank();
  const { release } = choice;
  // 自動、画面、端末の更新は、どれもここを通る。前の更新の時刻を、この1か所で残す。
  const { dataDir } = locationsOf(
    definition.installed.environment,
    root,
    host.home,
  );
  await keepingLastUpdate(
    host,
    lastUpdatePath(dataDir),
    say.note,
    record,
    (kept) =>
      runUpdate(
        {
          deps,
          backend,
          definition,
          root,
          git,
          mise,
          env: toolEnv(host, path, {}),
          head,
          release,
          record: kept,
        },
        options.now,
        early,
        startedAt,
      ),
  );
}
