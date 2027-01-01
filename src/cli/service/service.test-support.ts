import { basename, dirname } from "node:path";

import { createStyle } from "@/cli/lib/style";
import type { DataLockState } from "@/cli/service/data-lock";
import type { InstallFlags } from "@/cli/service/definition";
import type {
  DockerAnswer,
  HoldResult,
  PhonesAnswer,
  ServerAnswer,
  ServiceFiles,
  ServiceHost,
  ToolResult,
} from "@/cli/service/host";
/**
 * サービスのコマンドのテストが使う、偽の環境。
 *
 * 本番のコードからは import しない。
 * ファイルはメモリの上にあり、`launchctl` は、状態を持つ偽物である。本物の `launchctl`、ホームフォルダ、ポート、時計には触れない。
 */
import type { LaunchctlResult } from "@/cli/service/launchctl-print";
import { createLaunchdBackend } from "@/cli/service/launchd";
import type { LaunchctlRun } from "@/cli/service/launchd";
import {
  installService,
  restartService,
  type Say,
  startService,
  stopService,
  uninstallService,
} from "@/cli/service/service";
import { CAFFEINATE } from "@/cli/service/update-background";

export const ROOT = "/Users/example/afktory";
export const HOME = "/Users/example";
/** 偽のシェルの利用者の名前。 */
export const USER = "example";
export const BUN = "/Users/example/.mise/bin/bun";

export const TOOLS_DIR = "/Users/example/bin";

/** 偽のチェックアウトにある、アイコンの画像の場所。 */
export const ICON = `${ROOT}/src/client/pwa/icons/blue/icon-512.png`;

/** 偽のアイコンの画像の中身。 */
const ICON_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]);
const UID = 501;

/** 偽の launchd の、サービス1つの状態。 */
export type FakeLaunchdState = {
  loaded: boolean;
  running: boolean;
  pid: number;
  lastExit: string;
  runs: number;
  /** 起こした(`bootstrap` か `kickstart`)後の `print` を、失敗させる。 */
  breakPrintAfterStart: boolean;
  printBroken: boolean;
  /** `bootout` の後も、この回数だけ、`print` が、読み込まれたままと答える(止まるまでの間)。 */
  slowUnload: number;
  /** `bootout` が成功しても、読み込みが消えない。 */
  stuckLoaded: boolean;
  /** `bootout` の間に、Ctrl-C を受けたことにする。 */
  signalOnUnload: boolean;
  /** 起こされたか。偽のサーバーが、答え始める印。 */
  started: boolean;
  tearing: number;
  /** `print` の出力から、状態と pid が読めない(書式が違う)。 */
  unreadable: boolean;
  /** `print` の `state` の欄に出す語。止まっているときの既定は `waiting`、動いているときは `running`。 */
  stateName: string | undefined;
};

/** 偽の launchd の、更新の job 1つの状態。 */
export type FakeJobState = {
  loaded: boolean;
  /** `print` の `state` の欄に出す語。 */
  state: "running" | "not running" | "spawn scheduled";
  /** 動いているときの pid。 */
  pid: number;
  runs: number;
  lastExit: string;
  /** `bootout` の後も、この回数だけ、`print` が、読み込まれたままと答える。 */
  slowUnload: number;
  tearing: number;
  /** `bootstrap` が呼ばれる直前に、ほかの登録が割り込んで、動き始めたことにする。 */
  rivalRegistersFirst: boolean;
  /** `bootout` を受けたときに、動いていたか。受けた順に、記録する。 */
  bootouts: boolean[];
  /** `bootstrap` が成功した回数。 */
  bootstraps: number;
};

const OK: LaunchctlResult = { code: 0, stdout: "", stderr: "" };

/** 登録済みのラベルへの `bootstrap` の答え。実機の出力の写し。 */
const ALREADY_LOADED_RESULT: LaunchctlResult = {
  code: 5,
  stdout: "",
  stderr: "Bootstrap failed: 5: Input/output error\n",
};

/** 読み込まれていないラベルへの `bootout` の答え。実機の出力の写し。 */
const NOT_BOOTED_RESULT: LaunchctlResult = {
  code: 3,
  stdout: "",
  stderr: "Boot-out failed: 3: No such process\n",
};

/** 更新の job の `launchctl print` が、読み込まれていないラベルに返すもの。 */
const JOB_NOT_LOADED_RESULT: LaunchctlResult = {
  code: 113,
  stdout: "Bad request.\n",
  stderr:
    'Could not find service "afktory.update" in domain for user gui: 501\n',
};

// 更新の job への呼び出しか。ラベルか、定義のファイルの名前で見分ける。
function isJobCall(args: readonly string[]): boolean {
  return args.some(
    (arg) => arg.endsWith("/afktory.update") || arg.endsWith("/update.plist"),
  );
}

/** `launchctl print` が、読み込まれていないサービスに返すもの。実機の出力の写し。 */
const NOT_LOADED_RESULT: LaunchctlResult = {
  code: 113,
  stdout: "Bad request.\n",
  stderr:
    'Could not find service "afktory.server" in domain for user gui: 501\n',
};

/** ログインのセッションがないときに返すもの。実機の出力の写し。 */
export const NO_DOMAIN_RESULT: LaunchctlResult = {
  code: 112,
  stdout: "Bad request.\n",
  stderr: "Could not find domain for user gui: 501\n",
};

/**
 * 状態を持つ、偽の `launchctl`。呼ばれた引数を、1行にして記録する。
 *
 * `bootstrap` は、読み込んで、起こす(plist の `RunAtLoad`)。`bootout` は、外す。
 * `fail` に動詞を渡すと、その動詞を失敗させる。
 */
function fakeLaunchd(
  initial: Partial<FakeLaunchdState> = {},
  fail: Readonly<Record<string, LaunchctlResult>> = {},
  events: string[] = [],
  jobInitial: Partial<FakeJobState> = {},
  jobFail: Readonly<Record<string, LaunchctlResult>> = {},
) {
  const state: FakeLaunchdState = {
    loaded: false,
    running: false,
    pid: 4242,
    lastExit: "(never exited)",
    runs: 1,
    breakPrintAfterStart: false,
    printBroken: false,
    slowUnload: 0,
    stuckLoaded: false,
    signalOnUnload: false,
    started: false,
    tearing: 0,
    unreadable: false,
    stateName: undefined,
    ...initial,
  };
  const job: FakeJobState = {
    loaded: false,
    state: "running",
    pid: 5151,
    runs: 1,
    lastExit: "(never exited)",
    slowUnload: 0,
    tearing: 0,
    rivalRegistersFirst: false,
    bootouts: [],
    bootstraps: 0,
    ...jobInitial,
  };
  const calls: string[] = [];
  const jobCalls: string[] = [];
  const printJob = (): LaunchctlResult => ({
    code: 0,
    stdout: [
      "gui/501/afktory.update = {",
      `\tstate = ${job.state}`,
      ...(job.state === "running" ? [`\tpid = ${job.pid}`] : []),
      `\truns = ${job.runs}`,
      // 空の値は、終了の欄を、出さないことにする。
      ...(job.lastExit === "" ? [] : [`\tlast exit code = ${job.lastExit}`]),
      "}",
    ].join("\n"),
    stderr: "",
  });
  const runJob = (args: readonly string[]): LaunchctlResult => {
    jobCalls.push(args.join(" "));
    events.push(`job ${args[0] ?? ""}`);
    const verb = args[0] ?? "";
    const failed = jobFail[verb];
    if (failed !== undefined) return failed;
    switch (verb) {
      case "print":
        if (job.tearing > 0) {
          job.tearing -= 1;
          return printJob();
        }
        return job.loaded ? printJob() : JOB_NOT_LOADED_RESULT;
      case "bootstrap":
        if (job.rivalRegistersFirst) {
          job.rivalRegistersFirst = false;
          job.loaded = true;
          job.state = "running";
        }
        if (job.loaded) return ALREADY_LOADED_RESULT;
        job.loaded = true;
        job.state = "running";
        job.runs = 1;
        job.lastExit = "(never exited)";
        job.bootstraps += 1;
        return OK;
      case "bootout":
        job.bootouts.push(job.loaded && job.state === "running");
        if (!job.loaded) return NOT_BOOTED_RESULT;
        job.loaded = false;
        job.tearing = job.slowUnload;
        return OK;
      default:
        return OK;
    }
  };
  const printLoaded = () => ({
    code: 0,
    stdout: state.unreadable
      ? "gui/501/afktory.server = {\n\tsomething = else\n}\n"
      : [
          "gui/501/afktory.server = {",
          `\tstate = ${state.stateName ?? (state.running ? "running" : "waiting")}`,
          ...(state.running && state.pid > 0 ? [`\tpid = ${state.pid}`] : []),
          `\truns = ${state.runs}`,
          `\tlast exit code = ${state.lastExit}`,
          "\tenvironment = {",
          "\t\tstate = nested",
          "\t}",
          "}",
        ].join("\n"),
    stderr: "",
  });
  const run: LaunchctlRun = async (args) => {
    if (isJobCall(args)) return runJob(args);
    calls.push(args.join(" "));
    events.push(`launchctl ${args[0] ?? ""}`);
    const verb = args[0] ?? "";
    const failed = fail[verb];
    if (failed !== undefined) return failed;
    switch (verb) {
      case "print":
        if (state.printBroken) {
          return { code: 1, stdout: "", stderr: "launchd is busy" };
        }
        if (state.tearing > 0) {
          state.tearing -= 1;
          return printLoaded();
        }
        return state.loaded ? printLoaded() : NOT_LOADED_RESULT;
      case "bootstrap":
        state.loaded = true;
        state.running = true;
        state.started = true;
        state.printBroken = state.breakPrintAfterStart;
        return OK;
      case "bootout":
        if (state.signalOnUnload) process.emit("SIGINT");
        if (!state.stuckLoaded) {
          state.loaded = false;
          state.running = false;
          state.started = false;
          state.tearing = state.slowUnload;
        }
        return OK;
      case "kickstart":
        state.running = true;
        state.started = true;
        state.printBroken = state.breakPrintAfterStart;
        return OK;
      default:
        return OK;
    }
  };
  return { run, calls, state, job, jobCalls };
}

/** メモリの上のファイルの、`afktory setup` のための取り決め。 */
type FakeFileOptions = {
  /** 記号リンク。リンクのパスから、指す先(絶対パス)へ。 */
  readonly links?: Readonly<Record<string, string>>;
  /** 書き込めないフォルダ。`directories` にあっても、書き込めない。 */
  readonly unwritable?: readonly string[];
  /** ほかのプロセスが、排他の鍵を持っているファイル。 */
  readonly heldLocks?: readonly string[];
  /** バイト列のファイル。パスから中身へ。 */
  readonly bytes?: Readonly<Record<string, Uint8Array>>;
};

// サービスの操作の鍵のファイルと、更新の job を登録する鍵のファイル。置き場所は、ログのフォルダである。
const LOCK_FILE_PARTS = ["/service.lock", "/update.lock"] as const;

// 鍵のファイル(`service.lock.db`、`update.lock.db`)か、持ち主を書くファイル(`service.lock`)か。
function isLockPath(path: string): boolean {
  return LOCK_FILE_PARTS.some((part) => path.includes(part));
}
const LOG_FOLDER_SUFFIX = "/Library/Logs/afktory";

/**
 * メモリの上のファイル。操作を記録する。
 *
 * サービスの操作の鍵の出入りは、`log` と `events` に入れず、`lockLog` に記録する。
 * どの操作も、最初に鍵を取るので、ログのフォルダを作る最初の1回も、鍵のものとして、`lockLog` に記録する。
 * こうして、`log` と `events` は、操作そのものが書いたものだけになる。
 */
function fakeFiles(
  initial: Readonly<Record<string, string>> = {},
  executables: readonly string[] = [],
  sizes: Readonly<Record<string, number>> = {},
  directories: readonly string[] = [],
  events: string[] = [],
  setup: FakeFileOptions = {},
) {
  const links = new Map(Object.entries(setup.links ?? {}));
  const texts = new Map(Object.entries(initial));
  const bytes = new Map(Object.entries(setup.bytes ?? {}));
  // 作られたフォルダも、あるものとして数える。
  const dirs = new Set(directories);
  // パスの下にあるものか。パスそのものも含む。
  const isUnder = (path: string, root: string) =>
    path === root || path.startsWith(`${root}/`);
  const log: string[] = [];
  const lockLog: string[] = [];
  // このプロセスが持っている鍵。
  const mine = new Set<string>();
  let lockFolderMade = false;
  const reads: string[] = [];
  const modes = new Map<string, number>();
  // リンクをたどった先。輪になっているか、たどれなければ undefined。
  const resolveLinks = async (path: string): Promise<string | undefined> => {
    let current = path;
    for (let hops = 0; hops < 16; hops += 1) {
      const next = links.get(current);
      if (next === undefined) return current;
      current = next;
    }
    return undefined;
  };
  const files: ServiceFiles = {
    readText: async (path) => {
      reads.push(path);
      return texts.get(path);
    },
    writeText: async (path, text, mode) => {
      if (isLockPath(path)) lockLog.push(`write ${path} ${text.trim()}`);
      else {
        log.push(`write ${path}`);
        events.push(`write ${path}`);
      }
      texts.set(path, text);
      modes.set(path, mode);
    },
    readBytes: async (path) => bytes.get(path),
    writeBytes: async (path, content, mode) => {
      log.push(`write ${path}`);
      events.push(`write ${path}`);
      bytes.set(path, content);
      modes.set(path, mode);
    },
    removeTree: async (path) => {
      const existed = [...dirs, ...texts.keys(), ...bytes.keys()].some((key) =>
        isUnder(key, path),
      );
      if (!existed) return;
      log.push(`remove tree ${path}`);
      events.push("remove tree");
      for (const key of dirs) if (isUnder(key, path)) dirs.delete(key);
      for (const key of texts.keys()) {
        if (isUnder(key, path)) texts.delete(key);
      }
      for (const key of bytes.keys()) {
        if (isUnder(key, path)) bytes.delete(key);
      }
    },
    makeDir: async (path, mode) => {
      // 親ごと作る。
      for (let at = path; at !== "/" && at !== "."; at = dirname(at)) {
        dirs.add(at);
      }
      if (!lockFolderMade && path.endsWith(LOG_FOLDER_SUFFIX)) {
        lockFolderMade = true;
        lockLog.push(`mkdir ${path} ${mode.toString(8)}`);
        return;
      }
      log.push(`mkdir ${path} ${mode.toString(8)}`);
      events.push("mkdir");
    },
    lockExclusive: async (path) => {
      if ((setup.heldLocks ?? []).includes(path) || mine.has(path)) {
        return undefined;
      }
      mine.add(path);
      lockLog.push(`lock ${path}`);
      return {
        release: async () => {
          mine.delete(path);
          lockLog.push(`unlock ${path}`);
        },
      };
    },
    remove: async (path) => {
      if (isLockPath(path)) lockLog.push(`remove ${path}`);
      else {
        log.push(`remove ${path}`);
        events.push("remove");
      }
      texts.delete(path);
      bytes.delete(path);
    },
    rename: async (from, to) => {
      log.push(`rename ${from} ${to}`);
      events.push("rotate");
      const text = texts.get(from);
      if (text !== undefined) texts.set(to, text);
      texts.delete(from);
      // フォルダは、中のものごと、動かす。
      const moved = (key: string) => `${to}${key.slice(from.length)}`;
      for (const key of [...dirs].filter((dir) => isUnder(dir, from))) {
        dirs.delete(key);
        dirs.add(moved(key));
      }
      for (const key of [...texts.keys()].filter((name) =>
        name.startsWith(`${from}/`),
      )) {
        texts.set(moved(key), texts.get(key) ?? "");
        texts.delete(key);
      }
      for (const [key, content] of [...bytes].filter(([name]) =>
        name.startsWith(`${from}/`),
      )) {
        bytes.set(moved(key), content);
        bytes.delete(key);
      }
    },
    size: async (path) => sizes[path] ?? texts.get(path)?.length,
    isExecutable: async (path) => {
      const real = await resolveLinks(path);
      return real !== undefined && executables.includes(real);
    },
    listDirectory: async (path) => {
      const prefix = `${path}/`;
      const names = new Set<string>();
      for (const key of [...texts.keys(), ...bytes.keys(), ...dirs]) {
        if (key.startsWith(prefix)) {
          names.add(key.slice(prefix.length).split("/")[0] ?? "");
        }
      }
      if (names.size === 0 && !dirs.has(path)) return undefined;
      return [...names];
    },
    isFile: async (path) =>
      texts.has(path) || bytes.has(path) || executables.includes(path),
    isDirectory: async (path) => dirs.has(path),
    isWritableDirectory: async (path) =>
      dirs.has(path) && !(setup.unwritable ?? []).includes(path),
    entryKind: async (path) => {
      if (links.has(path)) return "symlink";
      if (texts.has(path) || bytes.has(path) || executables.includes(path)) {
        return "file";
      }
      return dirs.has(path) ? "directory" : undefined;
    },
    realPath: async (path) => {
      const current = await resolveLinks(path);
      if (current === undefined) return undefined;
      const exists =
        texts.has(current) ||
        bytes.has(current) ||
        executables.includes(current) ||
        dirs.has(current);
      return exists ? current : undefined;
    },
    makeSymlink: async (target, path) => {
      log.push(`symlink ${path} ${target}`);
      events.push("symlink");
      links.set(path, target);
    },
    tail: async (path, lines) => {
      const text = texts.get(path);
      if (text === undefined) return undefined;
      const all = text.split("\n");
      const last = all.slice(-lines - 1).join("\n");
      return { text: last, end: text.length, identity: 77 };
    },
    follow: async (path, from, identity, write) => {
      log.push(`follow ${path} ${from} ${identity}`);
      write("followed\n");
    },
  };
  return { files, texts, bytes, dirs, log, lockLog, modes, reads, links };
}

/** 偽の `Say` が受けた、待つ間の1行。 */
type SaidStep = {
  readonly doing: string;
  /** どう終わったか。まだ終わっていなければ undefined。 */
  readonly ended: "done" | "fail" | "clear" | undefined;
  /** `done` と `fail` に渡された文。 */
  readonly text: string | undefined;
};

/**
 * 出力を集める、`Say`。
 *
 * 標準出力がパイプのときと同じ文を `out` に集める。印も字下げも付けない。
 * 待つ間の1行は、始めの `plain` の文だけを `out` に書き、始まりと終わりを `steps` に残す。
 */
export function fakeSay() {
  const out: string[] = [];
  const notes: string[] = [];
  const steps: SaidStep[] = [];
  const say: Say = {
    line: (text) => out.push(text),
    raw: (text) => out.push(text),
    note: (text) => notes.push(text),
    mark: (_kind, text) => out.push(text),
    detail: (text) => out.push(text),
    plain: (text) => out.push(text),
    blank: () => {},
    style: createStyle(false),
    width: undefined,
    title: () => {},
    conclude: (_text, plain) => out.push(plain),
    step: (doing, options) => {
      if (options?.plain !== undefined) out.push(options.plain);
      const index =
        steps.push({ doing, ended: undefined, text: undefined }) - 1;
      const end = (ended: "done" | "fail" | "clear", text?: string) => {
        const step = steps[index];
        if (step === undefined || step.ended !== undefined) return;
        steps[index] = { ...step, ended, text };
      };
      return {
        done: (text) => end("done", text),
        fail: (text) => end("fail", text),
        clear: () => end("clear"),
      };
    },
    place: (path) => path,
  };
  return { say, out, notes, steps };
}

/** 動いているファクトリーのサーバーの答え。実行は進行中でない。 */
export const FACTORY_IDLE: ServerAnswer = {
  kind: "factory",
  running: false,
  inFlight: false,
  tag: undefined,
  commit: undefined,
};

/** Tailscale が入っていない Mac の、デバイスをつなぐ様子。 */
export const NO_TAILSCALE: PhonesAnswer = {
  kind: "missing",
  host: null,
  registered: 0,
};

/** `sbx` が入っていない Mac の、VM を使う準備の様子。 */
export const NO_SBX: DockerAnswer = {
  installed: false,
  problem: "docker_not_ready",
};

/** 偽の道具の、ログインの答え。`unverified` は、`gh` が GitHub に問い合わせられなかった答え。 */
export type FakeLogin =
  "logged-in" | "logged-out" | "unverified" | "garbled" | "unavailable";

// 偽の `gh auth status --json hosts` の答え。ログインしていなければ、ホストがない。
function ghHosts(login: FakeLogin): string {
  if (login === "logged-out") return JSON.stringify({ hosts: {} });
  const state = login === "unverified" ? "error" : "success";
  return JSON.stringify({
    hosts: { "github.com": [{ state, active: true, host: "github.com" }] },
  });
}

/**
 * 偽の `gh` と `claude` の答え。ほかの道具は、起動できない(undefined)。
 *
 * `gh auth status --json hosts` は、JSON を出して 0 で終わる。
 * `claude auth status --json` は、どちらでも JSON を出す。ログインしていなければ 1 で終わる。
 */
function fakeToolResult(
  name: string,
  logins: { readonly gh: FakeLogin; readonly claude: FakeLogin },
  env: Readonly<Record<string, string>>,
): ToolResult | undefined {
  if (name !== "gh" && name !== "claude") return undefined;
  const login = logins[name];
  if (login === "unavailable") return undefined;
  if (login === "garbled") return { code: 0, stdout: "not json" };
  if (name === "gh") return { code: 0, stdout: ghHosts(login) };
  // 本物の claude は、`USER` がないと、ログインをキーチェーンから読めず、ログインしていないと答える。
  const loggedIn = login === "logged-in" && (env["USER"] ?? "") !== "";
  return { code: loggedIn ? 0 : 1, stdout: JSON.stringify({ loggedIn }) };
}

/** 偽の、通知のアプリを組み立てる道具(と、アプリを起こす `open`)の決め方。 */
export type NotifierTools = {
  /** 起動できない(時間切れも)道具の名前。 */
  readonly missing?: readonly string[];
  /** 終了コード 1 で終わる呼び出し。呼び出しの引数をつないだ文が、これを含めば失敗する。 */
  readonly failOn?: readonly string[];
  /** `plutil -convert json` が出す、Info.plist のキー。 */
  readonly plistKeys?: readonly string[];
  /** `plutil -convert json` が出す文。キーの代わりに、この文を、そのまま出す。 */
  readonly plistOutput?: string;
};

const NOTIFIER_TOOL_NAMES = [
  "osacompile",
  "plutil",
  "iconutil",
  "codesign",
  "open",
] as const;

/** `osacompile` が付ける、Info.plist のキーの見本。 */
export const OSACOMPILE_KEYS = [
  "CFBundleName",
  "CFBundleIconFile",
  "CFBundleIconName",
  "NSAppleEventsUsageDescription",
  "NSCameraUsageDescription",
  "NSHomeKitUsageDescription",
  "LSRequiresCarbon",
] as const;

function isNotifierTool(path: string | undefined): boolean {
  return NOTIFIER_TOOL_NAMES.some((name) => path === `/usr/bin/${name}`);
}

// 偽の `osacompile`、`plutil`、`iconutil`、`codesign`、`open`。メモリの上のファイルだけに触れる。
// `osacompile` は、アプリのフォルダと、`Assets.car` を作る。ほかは、何も作らない。
async function fakeNotifierTool(
  command: readonly string[],
  files: ServiceFiles,
  tools: NotifierTools,
): Promise<ToolResult | undefined> {
  const name = basename(command[0] ?? "");
  if (tools.missing?.includes(name) === true) return undefined;
  const sentence = command.join(" ");
  if (tools.failOn?.some((part) => sentence.includes(part)) === true) {
    return { code: 1, stdout: "" };
  }
  if (name === "osacompile") {
    const output = command[command.indexOf("-o") + 1] ?? "";
    await files.makeDir(`${output}/Contents/Resources`, 0o755);
    await files.writeText(`${output}/Contents/Resources/Assets.car`, "", 0o644);
  }
  if (name === "plutil" && command[1] === "-convert") {
    return {
      code: 0,
      stdout:
        tools.plistOutput ??
        JSON.stringify(
          Object.fromEntries(
            (tools.plistKeys ?? OSACOMPILE_KEYS).map((key) => [key, "x"]),
          ),
        ),
    };
  }
  return { code: 0, stdout: "" };
}

/** 偽の `runTool` が受けた呼び出し。 */
type ToolCall = {
  readonly command: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly cwd?: string;
  readonly killGroup?: boolean;
};

/**
 * 必要な道具が、すべて `TOOLS_DIR` にある、偽の環境を作る。
 *
 * サーバーの答えは、サービスのポート(`serverPort`、既定は 23500)では、サービスが起こされる前は `server`、後は `afterStart` である。
 * 答えない(`none`)のが既定で、起こされた後の既定は、ファクトリーのサーバーの答えである。
 * ほかのポートの答えは、`otherServers` で決める。
 * DB の鍵の状態は、`databaseLock` で決める。調べた DB の場所は、`locks` に残る。
 */
export function fakeHost(
  options: {
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly launchd?: Partial<FakeLaunchdState>;
    readonly fail?: Readonly<Record<string, LaunchctlResult>>;
    readonly texts?: Readonly<Record<string, string>>;
    readonly sizes?: Readonly<Record<string, number>>;
    readonly missingTools?: readonly string[];
    /** 実行できるファイルを、さらに足す。 */
    readonly extraExecutables?: readonly string[];
    readonly bun?: string | undefined;
    readonly bunExecutable?: boolean;
    readonly entryExists?: boolean;
    /** チェックアウトの `.git`。既定は、フォルダ。 */
    readonly git?: "directory" | "file" | "none";
    readonly portHeld?: boolean;
    readonly serverPort?: number;
    readonly server?: ServerAnswer;
    readonly afterStart?: ServerAnswer;
    readonly otherServers?: Readonly<Record<number, ServerAnswer>>;
    /**
     * サービスのポートの、止めてもらった後の答えの並び。止めてもらうと、`server` の代わりに、1回の問い合わせごとに1つずつ返す。
     * 並びの最後の答えは、その後の問い合わせにも返す。
     */
    readonly afterHold?: readonly [ServerAnswer, ...ServerAnswer[]];
    /** 止めてもらう頼みの結果。既定は `held`。 */
    readonly holdResult?: HoldResult;
    /** DB の鍵の状態。既定は、鍵を持つサーバーがいない。 */
    readonly databaseLock?: DataLockState;
    /**
     * デバイスをつなぐ様子の答え。既定は、サーバーが答えていれば Tailscale が入っていない様子で、答えていなければ undefined。
     * 端末につないだ道具の呼び出しを受けて、その時点の答えを返す。undefined は、答えないサーバーである。
     */
    readonly phones?: (
      attached: readonly (readonly string[])[],
    ) => PhonesAnswer | undefined;
    /** VM を使う準備の様子の答え。既定は、`sbx` が入っていない様子で、答え方は `phones` と同じである。 */
    readonly docker?: (
      attached: readonly (readonly string[])[],
    ) => DockerAnswer | undefined;
    /** 端末につないで動かす道具の終了コード。既定は 0。undefined は、起動できない道具である。 */
    readonly attachedCode?: (command: readonly string[]) => number | undefined;
    /** 答えるのが遅いポート。答えが、実際の時計で、この時間(ミリ秒)かかる。 */
    readonly slowProbeMs?: number;
    readonly supported?: boolean;
    /** 生きているプロセスの pid。ほかは、いないものとして答える。 */
    readonly alivePids?: readonly number[];
    readonly uid?: number | undefined;
    /** 足す、存在するフォルダ。 */
    readonly directories?: readonly string[];
    /** 存在するが、書き込めないフォルダ。 */
    readonly unwritable?: readonly string[];
    /** 記号リンク。リンクのパスから、指す先(絶対パス)へ。 */
    readonly links?: Readonly<Record<string, string>>;
    /** ほかのプロセスが、排他の鍵を持っているファイル。 */
    readonly heldLocks?: readonly string[];
    /** 偽の `gh` のログイン。既定はログイン済み。 */
    readonly gh?: FakeLogin;
    /** 偽の `claude` のログイン。既定はログイン済み。 */
    readonly claude?: FakeLogin;
    /** 更新の job の、はじめの状態。 */
    readonly job?: Partial<FakeJobState>;
    /** 更新の job の `launchctl` を、動詞ごとに失敗させる。 */
    readonly failJob?: Readonly<Record<string, LaunchctlResult>>;
    /** `/usr/bin/caffeinate` が、ないか。 */
    readonly noCaffeinate?: boolean;
    /** チェックアウトに、アイコンの画像が、ないか。 */
    readonly noIcon?: boolean;
    /** 通知のアプリを組み立てる道具と、アプリを起こす `open` の答え。 */
    readonly notifierTools?: NotifierTools;
  } = {},
) {
  const events: string[] = [];
  const launchd = fakeLaunchd(
    options.launchd,
    options.fail,
    events,
    options.job,
    options.failJob,
  );
  const tools = ["claude", "gh", "git", "betterleaks", "caffeinate", "ps"]
    .filter((name) => !(options.missingTools ?? []).includes(name))
    .map((name) => `${TOOLS_DIR}/${name}`);
  const toolCalls: ToolCall[] = [];
  const logins = {
    gh: options.gh ?? "logged-in",
    claude: options.claude ?? "logged-in",
  } as const;
  const bun = "bun" in options ? options.bun : BUN;
  const executables = [
    ...tools,
    `${ROOT}/bin/afktory`,
    ...(options.noCaffeinate === true ? [] : [CAFFEINATE]),
    ...(options.extraExecutables ?? []),
    ...(bun !== undefined && options.bunExecutable !== false ? [bun] : []),
  ];
  const git = options.git ?? "directory";
  const initial = {
    ...(options.entryExists === false
      ? {}
      : { [`${ROOT}/src/server/main.ts`]: "// server" }),
    ...(git === "file" ? { [`${ROOT}/.git`]: "gitdir: elsewhere" } : {}),
    ...options.texts,
  };
  const memory = fakeFiles(
    initial,
    executables,
    options.sizes,
    [
      ...(git === "directory" ? [`${ROOT}/.git`] : []),
      ...(options.directories ?? []),
    ],
    events,
    {
      links: options.links ?? {},
      unwritable: options.unwritable ?? [],
      heldLocks: options.heldLocks ?? [],
      bytes: options.noIcon === true ? {} : { [ICON]: ICON_BYTES },
    },
  );
  const backend = createLaunchdBackend({
    run: launchd.run,
    uid: UID,
    home: HOME,
  });
  const probes: number[] = [];
  // 止めてもらった頼みと、やめてもらった頼み。
  const holdRequests: { port: number; seconds: number }[] = [];
  const releases: number[] = [];
  let held = false;
  let afterHoldProbes = 0;
  const holds: number[] = [];
  const locks: string[] = [];
  const attached: (readonly string[])[] = [];
  // サーバーが答えていれば、その答えを返す。
  const answered = <T>(answer: T): T | undefined => {
    const { kind } = launchd.state.started
      ? (options.afterStart ?? FACTORY_IDLE)
      : (options.server ?? { kind: "none" });
    return kind === "factory" ? answer : undefined;
  };
  const sleeps: number[] = [];
  let clock = 0;
  const serverPort = options.serverPort ?? 23500;
  const host: ServiceHost = {
    env: options.env ?? { PATH: `${TOOLS_DIR}:/usr/bin:/bin`, HOME, USER },
    root: ROOT,
    home: HOME,
    uid: "uid" in options ? options.uid : UID,
    pid: 4321,
    isProcessAlive: async (pid) => (options.alivePids ?? []).includes(pid),
    backend: options.supported === false ? undefined : backend,
    files: memory.files,
    resolveBun: async () => bun,
    portHeld: async (port) => {
      holds.push(port);
      return options.portHeld ?? false;
    },
    probeServer: async (port) => {
      probes.push(port);
      if (launchd.state.started) events.push("probe after start");
      if (options.slowProbeMs !== undefined) {
        await new Promise((resolve) =>
          setTimeout(resolve, options.slowProbeMs),
        );
      }
      const other = options.otherServers?.[port];
      if (other !== undefined) return other;
      if (port !== serverPort) return { kind: "none" };
      if (held && !launchd.state.started && options.afterHold !== undefined) {
        const answers = options.afterHold;
        const index = Math.min(afterHoldProbes, answers.length - 1);
        afterHoldProbes += 1;
        return answers[index] ?? FACTORY_IDLE;
      }
      if (launchd.state.started) return options.afterStart ?? FACTORY_IDLE;
      return options.server ?? { kind: "none" };
    },
    holdServer: async (port, seconds) => {
      holdRequests.push({ port, seconds });
      events.push("hold server");
      const result = options.holdResult ?? "held";
      held = result === "held";
      return result;
    },
    releaseServer: async (port) => {
      releases.push(port);
      events.push("release server");
      held = false;
    },
    databaseLock: async (databasePath) => {
      locks.push(databasePath);
      return options.databaseLock ?? { kind: "free" };
    },
    readDocker: async () =>
      options.docker === undefined
        ? answered(NO_SBX)
        : options.docker(attached),
    readPhones: async () =>
      options.phones === undefined
        ? answered(NO_TAILSCALE)
        : options.phones(attached),
    runAttached: async (command) => {
      attached.push(command);
      return options.attachedCode === undefined
        ? 0
        : options.attachedCode(command);
    },
    // 待った時間は、時計を進めるだけで、実際には待たない。ただし、1周だけ、本物の時計を回す。
    // 合図で終わった待ちは、数えない。
    runTool: async (command, toolOptions) => {
      toolCalls.push({ command, ...toolOptions });
      if (isNotifierTool(command[0])) {
        return await fakeNotifierTool(
          command,
          memory.files,
          options.notifierTools ?? {},
        );
      }
      return fakeToolResult(
        basename(command[0] ?? ""),
        logins,
        toolOptions.env,
      );
    },
    sleep: async (ms, signal) => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (signal?.aborted === true) return;
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
  };
  return {
    host,
    backend,
    launchd,
    memory,
    probes,
    holdRequests,
    releases,
    holds,
    locks,
    attached,
    sleeps,
    events,
    toolCalls,
  };
}

const LABEL = "afktory.server";
export const TARGET = `gui/501/${LABEL}`;
export const UNIT = `${HOME}/Library/LaunchAgents/${LABEL}.plist`;
export const LOG = `${HOME}/Library/Logs/afktory/server.log`;
const PATH = `${TOOLS_DIR}:/usr/bin:/bin`;

/** 実行が進行中の、ファクトリーのサーバーの答え。 */
export const FACTORY_BUSY: ServerAnswer = {
  kind: "factory",
  running: true,
  inFlight: true,
  tag: undefined,
  commit: undefined,
};

/** 実行は進行中でないが、確かめや判断のエージェントなどが動いている、ファクトリーのサーバーの答え。 */
export const FACTORY_WORKING: ServerAnswer = {
  kind: "factory",
  running: false,
  inFlight: true,
  tag: undefined,
  commit: undefined,
};

/** インストール済みの plist の見本。`install` が書くものと同じ形で、環境変数を足せる。 */
export function installedPlist(
  environment: Readonly<Record<string, string>> = {},
  workingDirectory: string = ROOT,
): string {
  const backend = createLaunchdBackend({
    run: async () => ({ code: 0, stdout: "", stderr: "" }),
    uid: UID,
    home: HOME,
  });
  return backend.render({
    programArguments: [BUN, "src/server/main.ts"],
    workingDirectory,
    environment: { NODE_ENV: "production", PATH, ...environment },
  });
}

/** 操作の名前。 */
export type Operation = "install" | "uninstall" | "start" | "stop" | "restart";

const NO_FLAGS: InstallFlags = {
  database: undefined,
  dataDir: undefined,
  port: undefined,
};

/**
 * 偽の環境で、操作を1つ動かす。
 *
 * @param operation 動かす操作。
 * @param options 偽の環境の決め方。
 * @param extra `flags` は `install` のオプション、`now` は `--now`。
 * @returns 偽の環境の記録と、操作の結果(`result`)。結果は、待たずに返す。
 */
export function runOperation(
  operation: Operation,
  options: Parameters<typeof fakeHost>[0] = {},
  extra: { flags?: Partial<InstallFlags>; now?: boolean } = {},
) {
  const fake = fakeHost(options);
  const said = fakeSay();
  const deps = { host: fake.host, say: said.say };
  const now = extra.now ?? false;
  const result: Promise<void> = (() => {
    switch (operation) {
      case "install":
        return installService(deps, {
          flags: { ...NO_FLAGS, ...extra.flags },
          now,
        }).then(() => undefined);
      case "uninstall":
        return uninstallService(deps, { now });
      case "start":
        return startService(deps);
      case "stop":
        return stopService(deps, { now });
      case "restart":
        return restartService(deps, { now });
    }
  })();
  return { ...fake, ...said, result };
}
