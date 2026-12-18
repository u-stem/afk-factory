import type {
  ServerFacts,
  ServiceFiles,
  ServiceHost,
} from "@/cli/service/host";
import type { LaunchctlResult } from "@/cli/service/launchctl-print";
/**
 * サービスのコマンドのテストが使う、偽の環境。
 *
 * 本番のコードからは import しない。
 * ファイルはメモリの上にあり、`launchctl` は、状態を持つ偽物である。本物の `launchctl`、ホームフォルダ、ポートには触れない。
 */
import { createLaunchdBackend } from "@/cli/service/launchd";
import type { LaunchctlRun } from "@/cli/service/launchd";
import type { Say } from "@/cli/service/service";

export const ROOT = "/Users/example/afk-factory";
export const HOME = "/Users/example";
export const BUN = "/Users/example/.mise/bin/bun";
export const TOOLS_DIR = "/Users/example/bin";
const UID = 501;

/** 偽の launchd の、サービス1つの状態。 */
export type FakeLaunchdState = {
  loaded: boolean;
  running: boolean;
  pid: number;
  lastExit: string;
  /** 起こした(`bootstrap` か `kickstart`)後の `print` を、失敗させる。 */
  breakPrintAfterStart: boolean;
  printBroken: boolean;
};

const OK: LaunchctlResult = { code: 0, stdout: "", stderr: "" };

/**
 * 状態を持つ、偽の `launchctl`。呼ばれた引数を、1行にして記録する。
 *
 * `bootstrap` は、読み込んで、起こす(plist の `RunAtLoad`)。`bootout` は、外す。
 * `fail` に動詞を渡すと、その動詞を失敗させる。
 */
function fakeLaunchd(
  initial: Partial<FakeLaunchdState> = {},
  fail: Readonly<Record<string, LaunchctlResult>> = {},
) {
  const state: FakeLaunchdState = {
    loaded: false,
    running: false,
    pid: 4242,
    lastExit: "(never exited)",
    breakPrintAfterStart: false,
    printBroken: false,
    ...initial,
  };
  const calls: string[] = [];
  const run: LaunchctlRun = async (args) => {
    calls.push(args.join(" "));
    const verb = args[0] ?? "";
    const failed = fail[verb];
    if (failed !== undefined) return failed;
    switch (verb) {
      case "print":
        if (state.printBroken) {
          return { code: 1, stdout: "", stderr: "launchd is busy" };
        }
        if (!state.loaded) {
          return {
            code: 113,
            stdout: "",
            stderr: 'Could not find service "afk-factory.server"',
          };
        }
        return {
          code: 0,
          stdout: [
            "gui/501/afk-factory.server = {",
            `\tstate = ${state.running ? "running" : "waiting"}`,
            ...(state.running && state.pid > 0 ? [`\tpid = ${state.pid}`] : []),
            `\tlast exit code = ${state.lastExit}`,
            "}",
          ].join("\n"),
          stderr: "",
        };
      case "bootstrap":
        state.loaded = true;
        state.running = true;
        state.printBroken = state.breakPrintAfterStart;
        return OK;
      case "bootout":
        state.loaded = false;
        state.running = false;
        return OK;
      case "kickstart":
        state.running = true;
        state.printBroken = state.breakPrintAfterStart;
        return OK;
      default:
        return OK;
    }
  };
  return { run, calls, state };
}

/** メモリの上のファイル。操作を記録する。 */
function fakeFiles(
  initial: Readonly<Record<string, string>> = {},
  executables: readonly string[] = [],
  sizes: Readonly<Record<string, number>> = {},
) {
  const texts = new Map(Object.entries(initial));
  const log: string[] = [];
  const modes = new Map<string, number>();
  const files: ServiceFiles = {
    readText: async (path) => texts.get(path),
    writeText: async (path, text, mode) => {
      log.push(`write ${path}`);
      texts.set(path, text);
      modes.set(path, mode);
    },
    makeDir: async (path, mode) => {
      log.push(`mkdir ${path} ${mode.toString(8)}`);
    },
    remove: async (path) => {
      log.push(`remove ${path}`);
      texts.delete(path);
    },
    rename: async (from, to) => {
      log.push(`rename ${from} ${to}`);
      const text = texts.get(from);
      if (text !== undefined) texts.set(to, text);
      texts.delete(from);
    },
    size: async (path) => sizes[path] ?? texts.get(path)?.length,
    isExecutable: async (path) => executables.includes(path),
    isFile: async (path) => texts.has(path) || executables.includes(path),
    tail: async (path, lines) => {
      const text = texts.get(path);
      if (text === undefined) return undefined;
      const all = text.split("\n");
      const last = all.slice(-lines - 1).join("\n");
      return { text: last, end: text.length };
    },
    follow: async (path, from, write) => {
      log.push(`follow ${path} ${from}`);
      write("followed\n");
    },
  };
  return { files, texts, log, modes };
}

/** 出力を集める、`Say`。 */
export function fakeSay() {
  const out: string[] = [];
  const notes: string[] = [];
  const say: Say = {
    line: (text) => out.push(text),
    raw: (text) => out.push(text),
    note: (text) => notes.push(text),
  };
  return { say, out, notes };
}

/** 必要な道具が、すべて `TOOLS_DIR` にある、偽の環境で、サービスの操作を動かす。 */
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
    readonly portHeld?: boolean;
    readonly server?: ServerFacts | undefined;
    readonly supported?: boolean;
  } = {},
) {
  const launchd = fakeLaunchd(options.launchd, options.fail);
  const tools = ["claude", "gh", "git", "gitleaks", "caffeinate", "ps"]
    .filter((name) => !(options.missingTools ?? []).includes(name))
    .map((name) => `${TOOLS_DIR}/${name}`);
  const bun = "bun" in options ? options.bun : BUN;
  const executables = [
    ...tools,
    ...(options.extraExecutables ?? []),
    ...(bun !== undefined && options.bunExecutable !== false ? [bun] : []),
  ];
  const initial = {
    ...(options.entryExists === false
      ? {}
      : { [`${ROOT}/src/server/main.ts`]: "// server" }),
    ...options.texts,
  };
  const memory = fakeFiles(initial, executables, options.sizes);
  const backend = createLaunchdBackend({
    run: launchd.run,
    uid: UID,
    home: HOME,
  });
  const probes: number[] = [];
  const holds: number[] = [];
  const host: ServiceHost = {
    env: options.env ?? { PATH: `${TOOLS_DIR}:/usr/bin:/bin`, HOME },
    root: ROOT,
    home: HOME,
    backend: options.supported === false ? undefined : backend,
    files: memory.files,
    resolveBun: async () => bun,
    portHeld: async (port) => {
      holds.push(port);
      return options.portHeld ?? false;
    },
    probeServer: async (port) => {
      probes.push(port);
      return options.server;
    },
  };
  return { host, backend, launchd, memory, probes, holds };
}
