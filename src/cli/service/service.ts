import { dirname, isAbsolute, join } from "node:path";

import { failure } from "@/cli/errors";
import { stripControl, toOneLine } from "@/cli/lib/text";
import type {
  InstalledService,
  ServiceBackend,
  ServiceDefinition,
  ServiceState,
} from "@/cli/service/backend";
import {
  type InstallFlags,
  type Locations,
  locationsOf,
  planEnvironment,
  SERVER_ENTRY,
} from "@/cli/service/definition";
import type { ServiceHost } from "@/cli/service/host";
import { checkTools } from "@/cli/service/tools";
import { formatPairs } from "@/cli/table";

/** 操作の結果を書く先。 */
export type Say = {
  /** 標準出力に1行書く。 */
  readonly line: (text: string) => void;
  /** 標準出力に、そのまま書く。改行は含めて渡す。 */
  readonly raw: (text: string) => void;
  /** 標準エラーに、助言を1行書く。 */
  readonly note: (text: string) => void;
};

/** サービスの操作が使うもの。 */
export type ServiceDeps = {
  readonly host: ServiceHost;
  readonly say: Say;
};

/** ログがこの大きさ(バイト)を超えていたら、起動の前に、退避する。launchd は、ログを回さない。 */
const LOG_LIMIT_BYTES = 10 * 1024 * 1024;

const NOT_INSTALLED_HINT = "afkctl service install で入れてください。";

function backendOf(host: ServiceHost): ServiceBackend {
  if (host.backend === undefined) {
    throw failure(
      "サービスのコマンドは、今のところ macOS だけに対応しています。",
    );
  }
  return host.backend;
}

// インストール済みの定義。なければ undefined。ファイルがあっても読めなければ、読めないと伝えて止める。
async function installedOf(
  host: ServiceHost,
  backend: ServiceBackend,
): Promise<InstalledService | undefined> {
  const text = await host.files.readText(backend.unitPath);
  if (text === undefined) return undefined;
  const installed = backend.describe(text);
  if (installed === undefined) {
    throw failure(
      `インストール済みの定義を読めません: ${backend.unitPath}`,
      "afkctl service install で、書き直してください。",
    );
  }
  return installed;
}

function portOf(installed: InstalledService, host: ServiceHost): number {
  return locationsOf(installed.environment, host.root, host.home).port;
}

function isRunning(
  state: ServiceState,
): state is Extract<ServiceState, { readonly loaded: true }> {
  return state.loaded && state.running === true;
}

/**
 * 実行が進行中なら、`--now` がなければ、断る。
 *
 * サーバーを止めると、進行中の実行は一時停止になる。止める前に、問い合わせる。
 * 問い合わせられないとき(つながらない、答えが読めない)は、守るものがないので、そのまま進める。
 *
 * @param verb 「止める」「再起動する」のように、今からする操作。「今 ○○と」の形で文に入る。
 */
async function refuseWhileRunInProgress(
  host: ServiceHost,
  port: number,
  verb: string,
  now: boolean,
): Promise<void> {
  if (now) return;
  const facts = await host.probeServer(port);
  if (facts?.running !== true) return;
  throw failure(
    `実行が進行中です。今${verb}と、その実行は一時停止になります。`,
    [
      "自動進行が入っていれば、サーバーを起こし直した後に、自分で再開します。",
      "実行が終わるのを待つか、--now を付けて、もう一度実行してください。",
    ].join("\n"),
  );
}

// ポートが使われているのに、サービスのものと言えないときは、断る。
async function refuseWhilePortHeld(
  host: ServiceHost,
  port: number,
): Promise<void> {
  if (!(await host.portHeld(port))) return;
  throw failure(
    `ポート ${port} を、ほかのプロセスが使っています。`,
    "手で起動したサーバー（bun start）があれば、止めてから、もう一度実行してください。",
  );
}

// ログが大きければ、`server.log.1` に移す。古い `server.log.1` は、置き換える。
async function rotateLog(
  host: ServiceHost,
  backend: ServiceBackend,
  say: Say,
): Promise<void> {
  const size = await host.files.size(backend.logPath);
  if (size === undefined || size <= LOG_LIMIT_BYTES) return;
  await host.files.rename(backend.logPath, `${backend.logPath}.1`);
  say.line(`ログが10 MB を超えていたので、${backend.logPath}.1 に移しました。`);
}

// 起こした後の状態を、1行で伝える。問い合わせられなければ、伝えるだけにして、失敗にはしない。
async function reportStarted(
  backend: ServiceBackend,
  say: Say,
  verb: string,
): Promise<void> {
  let state: ServiceState;
  try {
    state = await backend.inspect();
  } catch {
    say.line(`${verb}。状態は afkctl service status で確かめてください。`);
    return;
  }
  if (state.loaded && state.running === true && state.pid !== undefined) {
    say.line(`${verb}（pid ${state.pid}）。`);
  } else {
    say.line(
      `${verb}。動き始めたかは、afkctl service status で確かめてください。`,
    );
  }
}

function placeLines(locations: Locations): string[] {
  const rows: readonly (readonly [string, string])[] = [
    ["データベース", locations.database],
    ["データのフォルダ", locations.dataDir],
    ["Claude のログイン", locations.login],
    ["ポート", String(locations.port)],
  ];
  return formatPairs(
    rows.map(([label, value]) => [{ text: label }, { text: value }] as const),
    "  ",
  );
}

/** `install` のオプション。 */
export type InstallOptions = {
  readonly flags: InstallFlags;
  /** 実行が進行中でも、止めてよいか。 */
  readonly now: boolean;
};

// Bun を探して、動かせることを確かめる。
async function bunOf(host: ServiceHost): Promise<string> {
  const bun = await host.resolveBun(host.root);
  if (bun === undefined || !isAbsolute(bun)) {
    throw failure(
      "このリポジトリの Bun を見つけられませんでした。",
      "mise が PATH にあることを確かめて、リポジトリで mise install を実行してください。",
    );
  }
  if (!(await host.files.isExecutable(bun))) {
    throw failure(
      `Bun を実行できません: ${toOneLine(bun)}`,
      "リポジトリで mise install を実行してください。",
    );
  }
  return bun;
}

// 道具が PATH にあるかを確かめる。足りなければ、何も書かずに断る。足りなくても動くものは、助言にする。
async function checkEnvironmentTools(
  host: ServiceHost,
  path: string,
  say: Say,
): Promise<void> {
  const report = await checkTools(path, host.files.isExecutable);
  if (report.missing.length > 0) {
    throw failure(
      `${report.missing.join("、")} が PATH に見つかりません。`,
      "サーバーは、これらを PATH から探して動かします。インストールした PATH のシェルで、もう一度実行してください。",
    );
  }
  if (report.missingForAgents.length > 0) {
    throw failure(
      `${report.missingForAgents.join("、")} が、エージェントの PATH では見つかりません。`,
      [
        "エージェントには、PATH から mise の installs の下を外したものが渡ります。",
        "mise の shims か、installs の外のパスから、見つかるようにしてください。",
      ].join("\n"),
    );
  }
  for (const name of report.warnings) {
    say.note(
      `${name} が PATH にありません。なくても動きますが、一部の機能が働きません。`,
    );
  }
}

// インストールのシェルにあったが、写さなかったものを知らせる。
function reportNotCopied(
  plan: ReturnType<typeof planEnvironment>,
  say: Say,
): void {
  if (plan.notCopiedTokens.length > 0) {
    say.note(
      `${plan.notCopiedTokens.join("、")} は、サービスの定義に写していません。サービスは gh のログインを使います。`,
    );
  }
  if (plan.notCopiedRelative.length > 0) {
    say.note(
      `${plan.notCopiedRelative.join("、")} は絶対パスでないので、写していません。`,
    );
  }
}

/**
 * サービスを入れて、起こす。入っていれば、定義を書き直す。
 *
 * 何かを書く前に、道具と Bun とポートとオプションを確かめる。
 * 定義が変わらず、すでに読み込まれていれば、何もしない。
 * 定義が変わるときは、読み込み直す。動いている実行があれば、`--now` がなければ断る。
 *
 * @throws {CliError} 確かめに通らないとき、操作に失敗したとき。
 */
export async function installService(
  deps: ServiceDeps,
  options: InstallOptions,
): Promise<void> {
  const { host, say } = deps;
  const backend = backendOf(host);
  const plan = planEnvironment(host.env, options.flags);
  const bun = await bunOf(host);
  const entry = join(host.root, SERVER_ENTRY);
  if (!(await host.files.isFile(entry))) {
    throw failure(`サーバーの入口がありません: ${toOneLine(entry)}`);
  }
  await checkEnvironmentTools(host, plan.path, say);
  const definition: ServiceDefinition = {
    programArguments: [bun, SERVER_ENTRY],
    workingDirectory: host.root,
    environment: plan.environment,
  };
  let text: string;
  try {
    text = backend.render(definition);
  } catch {
    throw failure(
      "サービスの定義に書けない文字が、パスに含まれています。",
      "チェックアウトか Bun のパスに、制御文字がないかを確かめてください。",
    );
  }
  const locations = locationsOf(plan.environment, host.root, host.home);
  // 前の定義が読めなくても、これから書き直すので、止めない。
  const current = await host.files.readText(backend.unitPath);
  const previous =
    current === undefined ? undefined : backend.describe(current);
  const state = await backend.inspect();
  const unchanged = current === text;
  reportNotCopied(plan, say);
  if (unchanged && state.loaded) {
    say.line("変更はありません。サービスは、すでに入っています。");
    return;
  }
  // 今のサービスが、同じポートで動いているなら、使っているのは、そのサービスである。
  const previousPort =
    previous === undefined ? undefined : portOf(previous, host);
  const ours = isRunning(state) && previousPort === locations.port;
  if (!ours) await refuseWhilePortHeld(host, locations.port);
  if (isRunning(state)) {
    await refuseWhileRunInProgress(
      host,
      previousPort ?? locations.port,
      "入れ直す",
      options.now,
    );
  }
  await host.files.makeDir(dirname(backend.unitPath), 0o755);
  await host.files.makeDir(dirname(backend.logPath), 0o700);
  await host.files.writeText(backend.unitPath, text, 0o600);
  await rotateLog(host, backend, say);
  if (state.loaded) await backend.unload();
  await backend.start();
  say.line(state.loaded ? "サービスを入れ直しました" : "サービスを入れました");
  say.line(`  定義: ${toOneLine(backend.unitPath)}`);
  say.line(`  ログ: ${toOneLine(backend.logPath)}`);
  say.line(`  チェックアウト: ${toOneLine(host.root)}`);
  say.line(`  Bun: ${toOneLine(bun)}`);
  say.line("使う場所:");
  for (const line of placeLines(locations)) say.line(line);
  await reportStarted(backend, say, "起動しました");
  say.note(
    "PATH や Bun の場所が変わったら、afkctl service install をもう一度実行してください。",
  );
}

/** 止める操作が受けるオプション。 */
export type StopOptions = {
  /** 実行が進行中でも、止めてよいか。 */
  readonly now: boolean;
};

/**
 * サービスを外す。ログとデータは、残す。
 *
 * @throws {CliError} 動いている実行があって `--now` がないとき、操作に失敗したとき。
 */
export async function uninstallService(
  deps: ServiceDeps,
  options: StopOptions,
): Promise<void> {
  const { host, say } = deps;
  const backend = backendOf(host);
  const installed = await installedOf(host, backend);
  const state = await backend.inspect();
  if (installed === undefined && !state.loaded) {
    say.line("サービスは、入っていません。");
    return;
  }
  if (isRunning(state)) {
    const port =
      installed === undefined
        ? locationsOf({}, host.root, host.home).port
        : portOf(installed, host);
    await refuseWhileRunInProgress(host, port, "外す", options.now);
  }
  if (state.loaded) await backend.unload();
  await host.files.remove(backend.unitPath);
  say.line("サービスを外しました。ログとデータは、残しています。");
  say.line(`  ログ: ${toOneLine(backend.logPath)}`);
}

/**
 * 止まっているサービスを、起こす。
 *
 * @throws {CliError} 入っていないとき、ポートをほかが使っているとき、操作に失敗したとき。
 */
export async function startService(deps: ServiceDeps): Promise<void> {
  const { host, say } = deps;
  const backend = backendOf(host);
  const installed = await installedOf(host, backend);
  if (installed === undefined) {
    throw failure("サービスは、入っていません。", NOT_INSTALLED_HINT);
  }
  const state = await backend.inspect();
  if (isRunning(state)) {
    say.line(
      state.pid === undefined
        ? "すでに動いています。"
        : `すでに動いています（pid ${state.pid}）。`,
    );
    return;
  }
  await refuseWhilePortHeld(host, portOf(installed, host));
  await rotateLog(host, backend, say);
  if (state.loaded) await backend.kick();
  else await backend.start();
  await reportStarted(backend, say, "起動しました");
}

/**
 * サービスを止める。次に `start` するまで、ログインしても止まったままにする。
 *
 * @throws {CliError} 入っていないとき、動いている実行があって `--now` がないとき、操作に失敗したとき。
 */
export async function stopService(
  deps: ServiceDeps,
  options: StopOptions,
): Promise<void> {
  const { host, say } = deps;
  const backend = backendOf(host);
  const installed = await installedOf(host, backend);
  if (installed === undefined) {
    throw failure("サービスは、入っていません。", NOT_INSTALLED_HINT);
  }
  const state = await backend.inspect();
  if (isRunning(state)) {
    await refuseWhileRunInProgress(
      host,
      portOf(installed, host),
      "止める",
      options.now,
    );
  }
  await backend.stop();
  say.line(
    "止めました。afkctl service start で動かすまで、ログインしても止まったままです。",
  );
}

/**
 * サービスを、起こし直す。止まっていれば、起こす。
 *
 * @throws {CliError} 入っていないとき、動いている実行があって `--now` がないとき、ポートをほかが使っているとき、操作に失敗したとき。
 */
export async function restartService(
  deps: ServiceDeps,
  options: StopOptions,
): Promise<void> {
  const { host, say } = deps;
  const backend = backendOf(host);
  const installed = await installedOf(host, backend);
  if (installed === undefined) {
    throw failure("サービスは、入っていません。", NOT_INSTALLED_HINT);
  }
  const state = await backend.inspect();
  const port = portOf(installed, host);
  if (isRunning(state)) {
    await refuseWhileRunInProgress(host, port, "再起動する", options.now);
  } else {
    await refuseWhilePortHeld(host, port);
  }
  await rotateLog(host, backend, say);
  if (state.loaded) await backend.restart();
  else await backend.start();
  await reportStarted(backend, say, "再起動しました");
}

/** `status` が集めた事実。分からない欄は null。 */
export type StatusReport = {
  readonly installed: boolean;
  readonly loaded: boolean | null;
  readonly running: boolean | null;
  readonly pid: number | null;
  readonly lastExit: string | null;
  readonly checkout: string | null;
  readonly bun: string | null;
  readonly locations: Locations | null;
  readonly server: {
    readonly tag: string | null;
    readonly commit: string | null;
  } | null;
  readonly definition: string;
  readonly log: string;
};

/**
 * サービスの状態を集める。
 *
 * launchd の出力の書式は、文書にない。読めない欄は null にして、失敗にしない。
 * サーバーの版は、サービスが動いているときだけ、そのポートに問い合わせる。
 */
export async function serviceStatus(host: ServiceHost): Promise<StatusReport> {
  const backend = backendOf(host);
  const text = await host.files.readText(backend.unitPath);
  const installed = text === undefined ? undefined : backend.describe(text);
  let state: ServiceState | undefined;
  try {
    state = await backend.inspect();
  } catch {
    state = undefined;
  }
  const running = state === undefined ? null : isRunning(state);
  const facts =
    running === true && installed !== undefined
      ? await host.probeServer(portOf(installed, host))
      : undefined;
  return {
    installed: text !== undefined,
    loaded: state === undefined ? null : state.loaded,
    running,
    pid: state?.loaded === true ? (state.pid ?? null) : null,
    lastExit: state?.loaded === true ? (state.lastExit ?? null) : null,
    checkout: installed?.workingDirectory ?? null,
    bun: installed?.programArguments[0] ?? null,
    locations:
      installed === undefined
        ? null
        : locationsOf(installed.environment, host.root, host.home),
    server:
      facts === undefined
        ? null
        : { tag: facts.tag ?? null, commit: facts.commit ?? null },
    definition: backend.unitPath,
    log: backend.logPath,
  };
}

const UNKNOWN = "不明";

function lastExitText(lastExit: string | null): string {
  if (lastExit === null) return UNKNOWN;
  if (lastExit === "(never exited)") return "まだ終了していません";
  return /^[0-9]+$/.test(lastExit)
    ? `終了コード ${lastExit}`
    : toOneLine(lastExit);
}

function stateText(report: StatusReport): string {
  if (report.running === null) return UNKNOWN;
  if (report.running) {
    return report.pid === null
      ? "動いています"
      : `動いています（pid ${report.pid}）`;
  }
  return report.loaded === true
    ? "止まっています（読み込み済み）"
    : "止まっています";
}

function serverText(report: StatusReport): string | undefined {
  if (report.server === null) return undefined;
  const { tag, commit } = report.server;
  const short = commit === null ? null : commit.slice(0, 7);
  if (tag === null) return short ?? UNKNOWN;
  return short === null ? tag : `${tag} (${short})`;
}

/**
 * 状態を、人が読む行にする。
 *
 * ファイルから読んだ値は、端末の制御に使える文字を除いて出す。
 *
 * @param report `serviceStatus` の結果。
 */
export function statusLines(report: StatusReport): string[] {
  const rows: [string, string | undefined][] = [
    ["サービス", report.installed ? "入っています" : "入っていません"],
  ];
  if (report.installed) {
    rows.push(["定義", toOneLine(report.definition)]);
    rows.push(["状態", stateText(report)]);
    if (report.running === false) {
      rows.push(["最後の終了", lastExitText(report.lastExit)]);
    }
    rows.push(["チェックアウト", orUnknown(report.checkout)]);
    rows.push(["Bun", orUnknown(report.bun)]);
    rows.push(["データベース", orUnknown(report.locations?.database ?? null)]);
    rows.push([
      "データのフォルダ",
      orUnknown(report.locations?.dataDir ?? null),
    ]);
    rows.push([
      "Claude のログイン",
      orUnknown(report.locations?.login ?? null),
    ]);
    rows.push([
      "ポート",
      report.locations === null ? UNKNOWN : String(report.locations.port),
    ]);
    rows.push(["サーバーの版", serverText(report)]);
  }
  rows.push(["ログ", toOneLine(report.log)]);
  return formatPairs(
    rows.flatMap(([label, value]) =>
      value === undefined ? [] : [[{ text: label }, { text: value }] as const],
    ),
  );
}

function orUnknown(value: string | null): string {
  return value === null ? UNKNOWN : toOneLine(value);
}

/** `logs` のオプション。 */
export type LogsOptions = {
  /** 終わりから、何行出すか。 */
  readonly lines: number;
  /** 出した後も、足された行を出し続けるか。 */
  readonly follow: boolean;
};

/**
 * サーバーのログの終わりを出す。`follow` なら、足された行を、止められるまで出し続ける。
 *
 * ログに、端末の制御に使える文字があっても、そのまま出さない。
 *
 * @throws {CliError} ログのファイルがないとき。
 */
export async function showLogs(
  deps: ServiceDeps,
  options: LogsOptions,
): Promise<void> {
  const { host, say } = deps;
  const backend = backendOf(host);
  const tail = await host.files.tail(backend.logPath, options.lines);
  if (tail === undefined) {
    throw failure(
      `ログがまだありません: ${toOneLine(backend.logPath)}`,
      "サービスが一度も動いていないか、ログのファイルが消えています。",
    );
  }
  say.raw(stripControl(tail.text));
  if (options.follow) {
    await host.files.follow(backend.logPath, tail.end, (text) =>
      say.raw(stripControl(text)),
    );
  }
}
