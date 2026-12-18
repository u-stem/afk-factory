import { dirname, join } from "node:path";

import { CliError, failure } from "@/cli/errors";
import { shellWord } from "@/cli/lib/shell";
import { toOneLine } from "@/cli/lib/text";
import type { ServiceBackend } from "@/cli/service/backend";
import type { ServerAnswer, ServiceHost } from "@/cli/service/host";
import {
  ANSWER_WAIT_MS,
  backendOf,
  bunOf,
  type Definition,
  type FactoryAnswer,
  makeLogDir,
  mayRun,
  readDefinition,
  refuseWhileDataHeld,
  refuseWhilePortHeld,
  refuseWhileRunInProgress,
  releasingOnFailure,
  requireDefinition,
  rotateLog,
  type ServiceDeps,
  waitForFactory,
  waitUntilUnloaded,
} from "@/cli/service/service";
import { findTool } from "@/cli/service/tools";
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
import {
  parseOrigin,
  type Repository,
  verifyCheck,
} from "@/cli/service/update-verify";
import { formatPairs } from "@/cli/table";
import { highestReleaseTag } from "@/cli/version";

/**
 * 更新した後、新しいサーバーが答えるのを待つ上限(ミリ秒)。
 *
 * 起動のときに、DB の退避とマイグレーションを済ませてから、待ち受けを始める。
 * DB が大きいと、退避に時間がかかるので、再起動の待ち(20秒)より長くする。
 */
const UPDATE_ANSWER_WAIT_MS = 120_000;

// `mise install` と `bun install` の待ち時間の上限(ミリ秒)。道具や依存を、ネットワークから取ることがある。
const INSTALL_TIMEOUT_MS = 15 * 60_000;

// 道具に、呼んだシェルから写す環境変数。
// `claude` と `gh` は、利用者の名前(`USER`)がないと、キーチェーンのログインを読めない。
// SSH の鍵を使う取得には、鍵の置き場(`SSH_AUTH_SOCK`)が要る。
const SHELL_VARIABLES = [
  "USER",
  "LANG",
  "TMPDIR",
  "SHELL",
  "SSH_AUTH_SOCK",
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  "XDG_DATA_HOME",
] as const;

// gh にだけ、呼んだシェルから写す環境変数。ログインの場所と、トークンである。
const GH_VARIABLES = ["GH_TOKEN", "GITHUB_TOKEN", "GH_CONFIG_DIR"] as const;

// git が、利用者に問い合わせて待ち続けないようにする。標準入力も閉じている。
const GIT_ENV = { GIT_TERMINAL_PROMPT: "0" } as const;

// gh が、問い合わせず、色も付けないようにする。
const GH_ENV = { GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } as const;

/** `update` のオプション。 */
export type UpdateOptions = {
  /** 何も変えず、新しい版があるかだけを伝えるか。 */
  readonly check: boolean;
  /** 実行が進行中でも、止めてよいか。 */
  readonly now: boolean;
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

// 呼んだシェルの環境から、道具に渡すものを作る。
function toolEnv(
  host: ServiceHost,
  path: string,
  names: readonly string[],
  extra: Readonly<Record<string, string>>,
): Record<string, string> {
  const env: Record<string, string> = { PATH: path, HOME: host.home };
  for (const name of [...SHELL_VARIABLES, ...names]) {
    const value = host.env[name];
    if (value !== undefined && value !== "") env[name] = value;
  }
  return { ...env, ...extra };
}

// PATH から、道具を探す。見つからなければ、何も変えずに断る。
async function requireTool(
  host: ServiceHost,
  path: string,
  name: string,
): Promise<string> {
  const tool = await findTool(name, path, host.files.isExecutable);
  if (tool === undefined) {
    throw failure(
      `${name} が PATH に見つかりません。`,
      "更新は、これを PATH から探して動かします。何も変えていません。",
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
  if (answer.commit === undefined) return answer.tag ?? "版を知らせません";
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
  head: Head,
  skipped: Skipped[],
): Promise<Choice> {
  const { host } = deps;
  const url = await readOriginUrl(git);
  const repository = parseOrigin(url);
  if (repository === undefined) {
    throw failure(
      "origin が、github.com のリポジトリではありません。",
      `origin: ${toOneLine(url)}`,
    );
  }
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
    "リリースの CI の結果を、GitHub から確かめられませんでした。",
    [
      "gh が動くか、GitHub にログインしているかを、確かめてください。",
      "  gh auth status",
      "ネットワークにつながっているかも、確かめてください。",
      "何も変えていません。",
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
    rows.map(([label, value]) => [{ text: label }, { text: value }] as const),
  );
  for (const line of lines) deps.say.line(line);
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
    deps.say.line(
      `サーバーは、まだ古い版（${versionText(server.tag, server.commit)}）で動いています。`,
    );
    deps.say.line("afkctl service restart で、起こし直してください。");
  }
}

// 更新の先がないときの伝え方。
function reportNoUpdate(
  deps: ServiceDeps,
  head: Head,
  server: ServerAnswer,
  choice: Exclude<Choice, { readonly kind: "update" }>,
): void {
  if (choice.kind === "none") {
    throw failure(
      "リリースのタグが見つかりません。",
      "origin の main に含まれるリリース（vX.Y.Z）が、1つもありません。",
    );
  }
  if (choice.same) {
    deps.say.line(`最新です: ${versionText(head.tag, head.commit)}`);
  } else {
    deps.say.line(
      `チェックアウトは、最新のリリース ${choice.release.tag} より先に進んでいます。`,
    );
  }
  reportStaleServer(deps, head, server);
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
};

// 道具と依存を入れる。入れた後の、チェックアウトの Bun を返す。
async function installDependencies(
  host: ServiceHost,
  mise: string,
  root: string,
  env: Readonly<Record<string, string>>,
): Promise<string> {
  const installed = await host.runTool([mise, "install"], {
    env,
    cwd: root,
    timeoutMs: INSTALL_TIMEOUT_MS,
  });
  if (installed?.code !== 0) {
    throw failure(
      "mise install が失敗しました。",
      "チェックアウトで mise install を手で実行して、理由を確かめてください。",
    );
  }
  const bun = await bunOf(host, root);
  const dependencies = await host.runTool(
    [bun, "install", "--frozen-lockfile"],
    { env, cwd: root, timeoutMs: INSTALL_TIMEOUT_MS },
  );
  if (dependencies?.code !== 0) {
    throw failure(
      "bun install が失敗しました。",
      "チェックアウトで bun install --frozen-lockfile を手で実行して、理由を確かめてください。",
    );
  }
  return bun;
}

// 読み込まれていれば外して、消えるのを待つ。失敗しても、投げない。
async function stopQuietly(
  host: ServiceHost,
  backend: ServiceBackend,
): Promise<void> {
  try {
    if ((await backend.inspect()).loaded) {
      await backend.unload();
      await waitUntilUnloaded(host, backend);
    }
  } catch {
    // 止められなかったことは、呼んだ側が伝える。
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
  /** 更新の前に、サービスが動いている(かもしれない)状態だったか。止まっていたものは、起こさない。 */
  readonly wasRunning: boolean;
  /** 更新の前に、サービスの DB のファイルがあったか。 */
  readonly databaseExisted: boolean;
  readonly backupsFolder: string;
  readonly backupsBefore: readonly string[];
};

// 更新の本体のうち、止めた後にする部分。
async function swapAndStart(run: UpdateRun, progress: Progress): Promise<void> {
  const { deps, backend, definition, root, git, mise, env, head, release } =
    run;
  const { host, say } = deps;
  await makeLogDir(host, backend);
  await rotateLog(host, backend, say);
  say.line(
    `チェックアウトを進めます: ${versionText(release.tag, release.commit)}`,
  );
  progress.swapped = true;
  await advanceTo(git, head, release.commit);
  say.line("道具と依存を入れます（mise install、bun install）…");
  const bun = await installDependencies(host, mise, root, env);
  const [current, ...rest] = definition.installed.programArguments;
  if (bun !== current) {
    // Bun の版が変わったので、定義の Bun のパスだけを書き換える。ほかは、そのままにする。
    const text = backend.render({
      programArguments: [bun, ...rest],
      workingDirectory: definition.installed.workingDirectory,
      environment: definition.installed.environment,
    });
    progress.rewritten = true;
    await host.files.writeText(backend.unitPath, text, 0o600);
    say.line(`定義の Bun を書き換えました: ${toOneLine(bun)}`);
  }
  // 止まっていたサービスは、起こさない。止めたままにしたのは、利用者の判断かもしれないため。
  if (!run.wasRunning) return;
  progress.started = true;
  await backend.start();
  say.line(
    `サーバーが答えるのを待っています（最長${UPDATE_ANSWER_WAIT_MS / 1000}秒）…`,
  );
  const answer = await waitForFactory(
    host,
    definition.port,
    UPDATE_ANSWER_WAIT_MS,
  );
  if (answer === undefined) {
    throw failure("新しいサーバーが、時間内に答えませんでした。");
  }
  if (!reportsRelease(answer, release)) {
    throw failure(
      `新しいサーバーの版が、更新先と違います。更新先: ${versionText(release.tag, release.commit)}、サーバー: ${serverText(answer)}`,
    );
  }
}

// 元の版に戻して、起こし直す。元は止まっていたなら、止めたままにする。
async function rollBack(run: UpdateRun, progress: Progress): Promise<void> {
  const { deps, backend, definition, root, git, mise, env, head } = run;
  const { host, say } = deps;
  say.line(`元の版に戻します: ${versionText(head.tag, head.commit)}`);
  await stopQuietly(host, backend);
  if (progress.swapped) {
    await rewindTo(git, head);
    await installDependencies(host, mise, root, env);
  }
  if (progress.rewritten) {
    await host.files.writeText(backend.unitPath, definition.text, 0o600);
  }
  if (!run.wasRunning) return;
  await backend.start();
  const answer = await waitForFactory(host, definition.port, ANSWER_WAIT_MS);
  if (answer === undefined) {
    throw failure("元の版のサーバーが、時間内に答えませんでした。");
  }
}

// 手で元に戻すときの手順。
function manualSteps(run: UpdateRun, progress: Progress): string[] {
  const { root, head } = run;
  const path = shellWord(root);
  return [
    head.branch === undefined
      ? `  git -C ${path} checkout --detach ${head.commit}`
      : `  git -C ${path} reset --keep ${head.commit}`,
    `  ${path} で、mise install と bun install --frozen-lockfile を実行する`,
    ...(progress.rewritten
      ? ["  afkctl service install（定義の Bun のパスを、書き直す）"]
      : []),
    ...(run.wasRunning ? ["  afkctl service start"] : []),
  ];
}

// 理由の文を、1行にする。
function reasonOf(error: unknown): string {
  return toOneLine(error instanceof CliError ? error.message : String(error));
}

// `drizzle.config.ts` の、マイグレーションを置くフォルダ(`out`)。
const MIGRATIONS_OUT = /\bout:\s*"([^"]+)"/;

// 新しい版が、マイグレーションのファイルを足しているか。調べられないときは、足していると見なす。
async function addsMigrations(run: UpdateRun): Promise<boolean> {
  const config = await run.deps.host.files.readText(
    join(run.root, "drizzle.config.ts"),
  );
  const folder =
    config === undefined ? undefined : MIGRATIONS_OUT.exec(config)?.[1];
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
): Promise<readonly string[] | undefined> {
  const after = await readBackups(run.deps.host, run.backupsFolder);
  if (after === undefined) {
    return [
      "DB の退避のフォルダを読めなかったので、マイグレーションが始まったかを、確かめられませんでした。",
      `フォルダ: ${toOneLine(run.backupsFolder)}`,
    ];
  }
  const added = after.filter((name) => !run.backupsBefore.includes(name));
  if (added.length > 0) {
    return [
      "DB のマイグレーションが始まっていたので、元の版には戻していません。",
      ...added.map(
        (name) =>
          `マイグレーションの前の DB: ${toOneLine(join(run.backupsFolder, name))}`,
      ),
    ];
  }
  if (run.databaseExisted || !(await addsMigrations(run))) return undefined;
  return [
    "更新の前には DB がなく、新しい版は、マイグレーションを足しています。",
    "起動の途中で失敗しても、DB が作られて、マイグレーションが当たったかもしれません。元の版には戻していません。",
    `DB: ${toOneLine(run.definition.database)}`,
    "戻す DB の退避は、ありません。元の版に戻すなら、DB（と -wal、-shm）を消すと、元の版が作り直します。",
  ];
}

// 更新が失敗した後の始末。必ず投げる。
// 起こそうとする前の失敗は、いつでも元の版に戻せる。
// 起こそうとした後の失敗は、マイグレーションが始まったかもしれないとき(`migrationEvidence`)は、コードを戻さず、止めたままにする。
async function recover(
  run: UpdateRun,
  progress: Progress,
  error: unknown,
): Promise<never> {
  const { deps, backend, root, head } = run;
  const { host } = deps;
  const message = `更新に失敗しました: ${reasonOf(error)}`;
  const evidence = progress.started ? await migrationEvidence(run) : undefined;
  if (evidence !== undefined) {
    await stopQuietly(host, backend);
    throw failure(
      message,
      [
        ...evidence,
        "サービスは、止めたままです。",
        `元の版に戻すときは、${join(root, "docs/guide/data.md")} の「戻す」と、${join(root, "docs/guide/upgrading.md")} の「古い版に戻すとき」に従ってください。`,
        "原因を直して、新しい版のまま起こすときは、afkctl service start を実行してください。",
      ].join("\n"),
    );
  }
  try {
    await rollBack(run, progress);
  } catch (rollbackError) {
    await stopQuietly(host, backend);
    throw failure(
      message,
      [
        `元の版に戻す操作も、失敗しました: ${reasonOf(rollbackError)}`,
        "サービスは、止めたままです。手で戻すときは、次を実行してください。",
        ...manualSteps(run, progress),
      ].join("\n"),
    );
  }
  throw failure(
    message,
    [
      `元の版 ${versionText(head.tag, head.commit)} に戻しました。`,
      run.wasRunning
        ? "サービスは、元の版で動いています。"
        : "サービスは、止めたままです。更新の前から、止まっていました。",
    ].join("\n"),
  );
}

// 止める前の確かめと、止めてからの更新。
async function performUpdate(
  run: Omit<
    UpdateRun,
    "wasRunning" | "databaseExisted" | "backupsFolder" | "backupsBefore"
  >,
  now: boolean,
): Promise<void> {
  const { deps, backend, definition, git, head, release } = run;
  const { host, say } = deps;
  const state = await backend.inspect();
  if (!(await isClean(git))) {
    throw failure(
      "チェックアウトに、コミットしていない変更があります。",
      [
        `チェックアウト: ${toOneLine(run.root)}`,
        "変更をコミットするか、片付けてから、もう一度実行してください。何も変えていません。",
      ].join("\n"),
    );
  }
  if (!(await isAncestor(git, head.commit, release.commit))) {
    throw failure(
      "チェックアウトに、更新先に含まれないコミットがあります。",
      [
        `チェックアウト: ${toOneLine(run.root)}`,
        "更新は、先へ進めるだけです。ローカルのコミットは、別のブランチに移すなどして、片付けてください。",
        "何も変えていません。",
      ].join("\n"),
    );
  }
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
        "権限を確かめてください。何も変えていません。",
      ].join("\n"),
    );
  }
  const databaseExisted = await host.files.isFile(definition.database);
  say.line(
    `更新します: ${versionText(head.tag, head.commit)} → ${versionText(release.tag, release.commit)}`,
  );
  // 止めるまで、新しい作業を始めないよう、サーバーに頼む。何も動いていなくても頼む。
  const hold =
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
  await releasingOnFailure(hold, async () => {
    if (state.loaded) {
      await backend.unload();
      await waitUntilUnloaded(host, backend);
    }
  });
  const full: UpdateRun = {
    ...run,
    wasRunning: own !== undefined,
    databaseExisted,
    backupsFolder,
    backupsBefore,
  };
  const progress: Progress = {
    swapped: false,
    rewritten: false,
    started: false,
  };
  try {
    await swapAndStart(full, progress);
  } catch (error) {
    await recover(full, progress, error);
  }
  say.line(
    `更新しました: ${versionText(head.tag, head.commit)} → ${versionText(release.tag, release.commit)}`,
  );
  if (!full.wasRunning) {
    say.line(
      "サービスは止まっていたので、起こしていません。afkctl service start で起こすと、新しい版で動きます。",
    );
    say.line("起こしていないので、サーバーの版の確認は、していません。");
    return;
  }
  const after = (await readBackups(host, backupsFolder)) ?? [];
  for (const name of after.filter((entry) => !backupsBefore.includes(entry))) {
    say.line(
      `DB のマイグレーションを当てました。当てる前の DB: ${toOneLine(join(backupsFolder, name))}`,
    );
  }
}

/**
 * サービスのチェックアウトを、最新のリリースに更新して、起こし直す。
 *
 * 更新先は、`origin` の `main` に含まれ、CI の `check` が成功した、いちばん新しいリリースのタグである。
 * 更新の対象は、サービスの定義の作業のフォルダである。`afkctl` を動かしているチェックアウトとは限らない。
 * まず `origin` から取る。取れなければ、何も変えずに断る。
 * `check` なら、版を伝えるだけで終わる。止めることも、チェックアウトを動かすこともない。
 *
 * 更新は、次の順に進む。
 * 1. チェックアウトが、きれいで、先へ進めるだけで済み、DB を使うサーバーがほかにいないことを確かめる
 * 2. 実行が進行中なら、`now` がなければ断る。サーバーに新しい作業の開始を止めてもらい、動いている処理が終わるのを待つ
 * 3. サービスを外し、ログを退避する。止まっていたサービスは、外すだけで、最後まで起こさない
 * 4. チェックアウトを進め、`mise install` と `bun install --frozen-lockfile` を実行する。Bun のパスが変われば、定義だけ書き換える
 * 5. サービスを起こし、サーバーが更新先の版を名乗るまで待つ
 *
 * 外した後に失敗したときは、サービスを起こそうとしたかで分ける。
 * 起こそうとする前なら、チェックアウトと定義を元に戻して、元の版で起こす。
 * 起こそうとした後で、マイグレーションが始まったかもしれないとき(DB の退避が増えた、
 * または、DB がなかったところに新しい版がマイグレーションを足した)は、戻さず、止めたままにして、手順を示す。
 * 止まっていたサービスは、起こさないので、失敗しても、コードと依存と定義を戻すだけである。
 *
 * @param deps 環境と、出力の先。
 * @param options `check` は確かめるだけか。`now` は、実行が進行中でも止めてよいか。
 * @throws {CliError} 確かめに通らないとき、更新に失敗したとき。
 */
export async function updateService(
  deps: ServiceDeps,
  options: UpdateOptions,
): Promise<void> {
  const { host, say } = deps;
  const backend = backendOf(host);
  const definition = requireDefinition(await readDefinition(host, backend));
  const root = definition.installed.workingDirectory;
  const path = host.env["PATH"] ?? "";
  const gitPath = await requireTool(host, path, "git");
  const ghPath = await requireTool(host, path, "gh");
  const env = toolEnv(host, path, [], {});
  const git = createGit(host.runTool, gitPath, root, {
    ...env,
    ...GIT_ENV,
  });
  say.line("origin から、最新のリリースを取得します…");
  await fetchRelease(git);
  const head = await readHead(git);
  const skipped: Skipped[] = [];
  const choice = await chooseRelease(
    deps,
    git,
    { path: ghPath, env: toolEnv(host, path, GH_VARIABLES, GH_ENV) },
    head,
    skipped,
  );
  reportSkipped(deps, skipped);
  const server = await host.probeServer(definition.port);
  if (options.check) {
    reportVersions(deps, head, server, choice);
    if (choice.kind === "update") {
      say.line("更新があります。afkctl update で、更新できます。");
    } else {
      reportNoUpdate(deps, head, server, choice);
    }
    return;
  }
  if (choice.kind !== "update") {
    reportNoUpdate(deps, head, server, choice);
    return;
  }
  const mise = await requireTool(host, path, "mise");
  await performUpdate(
    {
      deps,
      backend,
      definition,
      root,
      git,
      mise,
      env,
      head,
      release: choice.release,
    },
    options.now,
  );
}
