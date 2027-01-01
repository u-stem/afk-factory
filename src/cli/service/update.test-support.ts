import { basename } from "node:path";

import type { DataLockState } from "@/cli/service/data-lock";
import type { ServerAnswer, ServiceHost, ToolResult } from "@/cli/service/host";
import { notifierPaths } from "@/cli/service/notifier-app";
import {
  BUN,
  fakeHost,
  type FakeLaunchdState,
  fakeSay,
  HOME,
  installedPlist,
  ROOT,
  TOOLS_DIR,
  UNIT,
} from "@/cli/service/service.test-support";
import { type UpdateOptions, updateService } from "@/cli/service/update";

/**
 * `afktory update` のテストが使う、偽の環境。
 *
 * 本番のコードからは import しない。
 * git、gh、mise、bun は、状態を持つ偽物で動く。本物の git、gh、ネットワーク、launchd には触れない。
 */

/** 偽のコミットの名前。番号ごとに、40桁の16進で、短い形も違う。 */
export function sha(number: number): string {
  return number.toString(16).padStart(2, "0").repeat(20);
}

/** 偽のコミットの短い形。 */
export function short(number: number): string {
  return sha(number).slice(0, 7);
}

/** 更新の後に使う、別の Bun。 */
export const NEW_BUN = "/Users/example/.mise/installs/bun/2/bin/bun";

/** 通知のアプリと印の場所。 */
const NOTIFIER = notifierPaths(HOME);

/** 偽のサービスが使う、DB の退避のフォルダ。 */
export const BACKUPS = `${HOME}/.local/share/afktory/backups`;

/** サービスの操作の持ち主を書くファイル。 */
export const LOCK = `${HOME}/Library/Logs/afktory/service.lock`;

/** サービスの操作の排他の鍵に使うファイル。 */
export const LOCK_DB = `${HOME}/Library/Logs/afktory/service.lock.db`;

/** 偽のサービスが使う DB。 */
export const DATABASE = `${HOME}/.local/share/afktory/afktory.db`;

/** 偽の `origin` の URL。 */
const ORIGIN = "git@github.com:example-owner/example-repo.git";

/** 偽の世界の、決め方。コミットは番号で書く。 */
export type WorldOptions = {
  /** `origin/main` の履歴。古い順に、コミットの番号。 */
  readonly history?: readonly number[];
  /** HEAD のコミットの番号。履歴にない番号は、履歴の先頭の子としての、ローカルのコミット。 */
  readonly head?: number;
  /** 今いるブランチ。undefined なら、HEAD は切り離されている。 */
  readonly branch?: string | undefined;
  /** タグと、指すコミットの番号。 */
  readonly tags?: Readonly<Record<string, number>>;
  /** コミットごとの、`check` ジョブの結果。ないコミットは、結果がない。 */
  readonly checks?: Readonly<Record<number, string | null>>;
  /** コミットしていない変更があるか。 */
  readonly dirty?: boolean;
  /** 取得を失敗させるか。 */
  readonly fetchFails?: boolean;
  /** `check` のチェックを報告したアプリの slug。null なら、アプリがない。既定は GitHub Actions。 */
  readonly checkApp?: string | null;
  /** `gh` の答え。`ok` は、結果を返す。 */
  readonly gh?: "ok" | "fails" | "garbled" | "unlisted";
  /** `origin` の URL。 */
  readonly origin?: string;
  /** 元に戻した後も、作業のフォルダにコミットしていない変更が残るか。 */
  readonly rewindLeavesDirty?: boolean;
  /** 元に戻す操作が成功と答えても、HEAD を動かさないか。 */
  readonly rewindKeepsHead?: boolean;
  /** 早送りの `merge` を失敗させるか。 */
  readonly mergeFails?: boolean;
  /** `mise install` の、何回目かを失敗させる(1 から数える)。 */
  readonly miseFailsOn?: readonly number[];
  /** `bun install` の、何回目かを失敗させる(1 から数える)。 */
  readonly bunInstallFailsOn?: readonly number[];
  /** 進めた後の、チェックアウトの Bun。既定は、前と同じ。 */
  readonly bunAfterUpdate?: string;
  /** 入っている定義の PATH。既定は、mise のフォルダを含まないもの。null なら、PATH のない定義にする。 */
  readonly installedPath?: string | null;
  /** `mise bin-paths` が答える、道具のフォルダ。既定は、なし。`fails` なら、失敗する。 */
  readonly binPaths?: readonly string[] | "fails";
  /** `git reset` と `git checkout` の、戻す操作を失敗させるか。 */
  readonly rewindFails?: boolean;
  /** 指すコミットを読めない、タグ。 */
  readonly unreadableTags?: readonly string[];
  /** 新しい版が、マイグレーションのファイルを足しているか。 */
  readonly migrationsAdded?: boolean;
  /** `git diff` を失敗させるか。 */
  readonly diffFails?: boolean;
  /** チェックアウトの `mise.toml` の中身。省くと、ファイルがない。 */
  readonly miseToml?: string;
  /** `mise install` の途中で、Ctrl-C(SIGINT)を受けたことにするか。 */
  readonly signalOnMise?: boolean;
  /** チェックアウトを進める途中で、Ctrl-C(SIGINT)を受けたことにするか。 */
  readonly signalOnMerge?: boolean;
  /** 取得の途中で、終了の合図(SIGTERM)を受けたことにするか。 */
  readonly signalOnFetch?: boolean;
  /** `mise install` が、`CliError` でない例外を投げるか。 */
  readonly miseThrows?: boolean;
  /**
   * 偽の `osascript` の答え。既定は `shown`(終了コード 0)。
   * `denied` は終了コード 1、`missing` は起動できないか時間切れ(undefined)、`throws` は例外。
   */
  readonly notifier?: "shown" | "denied" | "missing" | "throws";
  /**
   * 偽の `open` の答え。既定は `shown`(終了コード 0)。
   * `denied` は終了コード 1、`missing` は起動できないか時間切れ(undefined)、`throws` は例外。
   */
  readonly opener?: "shown" | "denied" | "missing" | "throws";
};

/** 偽の環境の、決め方。 */
export type UpdateFakeOptions = WorldOptions & {
  /** 更新の前の、サーバーの答え。既定は、チェックアウトの版を名乗る。 */
  readonly server?: ServerAnswer;
  /** 起こした後の、サーバーの答え。何回目の起動か(1 から)と、そのときのチェックアウトのコミットを受ける。 */
  readonly answerAfterStart?: (start: {
    readonly index: number;
    readonly head: string;
  }) => ServerAnswer;
  /** 新しい版を起こしたときに、DB の退避が増えるか。 */
  readonly backupOnNewStart?: boolean;
  /** 持ち主を書くファイルの中身。なければ、ファイルはない。 */
  readonly lock?: string;
  /** ほかのプロセスが、排他の鍵を持っているか。 */
  readonly lockHeld?: boolean;
  /**
   * 通知のアプリ。ない(undefined)のが既定。
   * `usable` は、印とアプリのフォルダの両方がある。`unreadable` は、アプリのフォルダはあるが、印を読むと失敗する。
   */
  readonly notifierApp?: "usable" | "unreadable";
  /** 更新の前に、DB のファイルがないか。 */
  readonly noDatabase?: boolean;
  /** `drizzle.config.ts` の状態。既定は、マイグレーションのフォルダを書いたもの。 */
  readonly drizzleConfig?: "missing" | "unparsable";
  /** DB の退避のフォルダが、ないか。 */
  readonly noBackupsFolder?: boolean;
  /** ログの退避(名前の変更)を失敗させるか。 */
  readonly logRotateFails?: boolean;
  /** 何回目の `unload` を失敗させるか(1 から数える)。 */
  readonly unloadFailsOn?: readonly number[];
  /** 止める(`stop`)ときに、DB の退避が増えるか。止める間に、サーバーが退避を書き終えた、という状況。 */
  readonly backupOnStop?: boolean;
  /** 新しい版を起こしたとき、退避が2つ増えるか。 */
  readonly secondBackupOnStart?: boolean;
  /** 定義の2回目の書き込み(元の本文を戻す書き込み)を失敗させるか。 */
  readonly restoreWriteFails?: boolean;
  /** 起こすたびに、DB の退避が増えるか。 */
  readonly backupOnEveryStart?: boolean;
  /** はじめからある、DB の退避の名前。 */
  readonly backups?: readonly string[];
  /** サービスが、読み込まれていないか。 */
  readonly stopped?: boolean;
  /** launchd の偽物の状態を、上書きする。 */
  readonly launchdState?: Partial<FakeLaunchdState>;
  /** サービスが、読み込まれているが、止まっているか。 */
  readonly loadedButStopped?: boolean;
  /** サービスの定義が入っていないか。 */
  readonly notInstalled?: boolean;
  /** DB の退避のフォルダを読むのを、失敗させる時期。 */
  readonly listFails?: "before" | "after";
  readonly withoutMise?: boolean;
  readonly missingTools?: readonly string[];
  readonly databaseLock?: DataLockState;
  readonly fakeOptions?: Parameters<typeof fakeHost>[0];
};

const DEFAULT_TAGS = { "v1.0.0": 1, "v1.1.0": 2 } as const;

/** 偽の GitHub の、コミットごとの `check` の結果から、`gh api` の出力を作る。 */
function checkRunsOf(
  conclusion: string | null | undefined,
  app: string | null,
): string {
  if (conclusion === undefined) return "[]";
  return JSON.stringify([
    { name: "lint", conclusion: "success", app: "github-actions" },
    { name: "check", conclusion, app },
  ]);
}

/**
 * 偽の世界の、道具の答え。
 *
 * 道具は、実行ファイルの名前(`git`、`gh`、`mise`、bun)で見分ける。
 */
function createWorld(options: WorldOptions) {
  const history = options.history ?? [1, 2, 3];
  const tags = options.tags ?? DEFAULT_TAGS;
  const checks = options.checks ?? { 2: "success", 3: "success" };
  const parents = new Map<string, string | undefined>();
  history.forEach((number, index) => {
    const parent = history[index - 1];
    parents.set(sha(number), parent === undefined ? undefined : sha(parent));
  });
  const initialHead = options.head ?? history[0] ?? 1;
  // 履歴にないコミットは、履歴の先頭の子とする。
  if (!parents.has(sha(initialHead))) {
    parents.set(sha(initialHead), sha(history[0] ?? 1));
  }
  const state = {
    head: sha(initialHead),
    branch: "branch" in options ? options.branch : "main",
    rewound: false,
    miseCalls: 0,
    bunInstallCalls: 0,
  };
  const originMain = sha(history.at(-1) ?? 1);
  const tagShas = new Map(
    Object.entries(tags).map(([tag, number]) => [tag, sha(number)] as const),
  );
  const calls: string[] = [];
  const toolCalls: {
    readonly command: readonly string[];
    readonly env: Readonly<Record<string, string>>;
    readonly cwd: string | undefined;
    readonly killGroup: boolean | undefined;
    readonly timeoutMs: number;
  }[] = [];

  const isAncestor = (ancestor: string, descendant: string): boolean => {
    let current: string | undefined = descendant;
    while (current !== undefined) {
      if (current === ancestor) return true;
      current = parents.get(current);
    }
    return false;
  };
  const resolve = (ref: string): string =>
    ref === "refs/remotes/origin/main" ? originMain : ref;

  const ok = (stdout = ""): ToolResult => ({ code: 0, stdout });
  const fail = (code = 1): ToolResult => ({ code, stdout: "" });

  const git = (all: readonly string[]): ToolResult => {
    // 先頭の `-c <設定>` は、この1回のコマンドだけの設定。動詞は、その後ろにある。
    let args = all;
    while (args[0] === "-c") args = args.slice(2);
    const [verb, ...rest] = args;
    switch (verb) {
      case "fetch":
        if (options.signalOnFetch === true) process.emit("SIGTERM");
        return options.fetchFails === true ? fail(128) : ok();
      case "remote":
        return ok(`${options.origin ?? ORIGIN}\n`);
      case "tag":
        if (rest[0] === "--list") {
          return ok([...tagShas.keys()].map((tag) => `${tag}\n`).join(""));
        }
        return ok(
          [...tagShas]
            .filter(([, commit]) => commit === state.head)
            .map(([tag]) => `${tag}\n`)
            .join(""),
        );
      case "rev-parse": {
        if (rest[0] === "HEAD") return ok(`${state.head}\n`);
        const ref = rest.at(-1) ?? "";
        const tag = ref.replace("refs/tags/", "").replace("^{commit}", "");
        const commit = tagShas.get(tag);
        return commit === undefined || options.unreadableTags?.includes(tag)
          ? fail()
          : ok(`${commit}\n`);
      }
      case "merge-base":
        return isAncestor(resolve(rest[1] ?? ""), resolve(rest[2] ?? ""))
          ? ok()
          : fail(1);
      case "symbolic-ref":
        return state.branch === undefined ? fail() : ok(`${state.branch}\n`);
      case "status":
        return ok(
          options.dirty === true ||
            (state.rewound && options.rewindLeavesDirty === true)
            ? " M README.md\n"
            : "",
        );
      case "merge":
        if (options.signalOnMerge === true) process.emit("SIGINT");
        if (options.mergeFails === true) return fail();
        state.head = rest.at(-1) ?? state.head;
        return ok();
      case "checkout":
      case "reset": {
        const target = rest.at(-1) ?? state.head;
        if (target === sha(initialHead)) {
          if (options.rewindFails === true) return fail();
          state.rewound = true;
          if (options.rewindKeepsHead === true) return ok();
        }
        state.head = target;
        return ok();
      }
      case "diff":
        if (options.diffFails === true) return fail(128);
        return ok(
          options.migrationsAdded === true
            ? "src/server/infrastructure/db/migrations/0042_next.sql\n"
            : "",
        );
      default:
        return fail(129);
    }
  };

  const gh = (args: readonly string[]): ToolResult => {
    if (options.gh === "fails") return fail(1);
    if (options.gh === "garbled") return ok("not json");
    const path = args.find((arg) => arg.includes("/check-runs")) ?? "";
    const commit = /commits\/([0-9a-f]+)\/check-runs/.exec(path)?.[1] ?? "";
    const entry = Object.entries(checks).find(
      ([key]) => sha(Number(key)) === commit,
    );
    if (options.gh === "unlisted") return ok(JSON.stringify({ oops: 1 }));
    return ok(
      checkRunsOf(
        entry === undefined ? undefined : entry[1],
        "checkApp" in options ? (options.checkApp ?? null) : "github-actions",
      ),
    );
  };

  const run: ServiceHost["runTool"] = async (command, toolOptions) => {
    const [path = "", ...args] = command;
    const name = basename(path);
    calls.push(command.join(" "));
    toolCalls.push({
      command,
      env: toolOptions.env,
      cwd: toolOptions.cwd,
      killGroup: toolOptions.killGroup,
      timeoutMs: toolOptions.timeoutMs,
    });
    if (name === "git") return git(args.slice(2));
    if (name === "gh") return gh(args);
    if (name === "osascript") {
      // 本物の `osascript` は、動かさない。呼ばれた引数は、`calls` と `toolCalls` に残る。
      if (options.notifier === "throws") throw new Error("notifier exploded");
      if (options.notifier === "missing") return undefined;
      return options.notifier === "denied" ? fail(1) : ok();
    }
    if (name === "open") {
      // 本物の `open` は、動かさない。呼ばれた引数は、`calls` と `toolCalls` に残る。
      if (options.opener === "throws") throw new Error("opener exploded");
      if (options.opener === "missing") return undefined;
      return options.opener === "denied" ? fail(1) : ok();
    }
    if (name === "mise" && args[0] === "bin-paths") {
      return options.binPaths === "fails"
        ? fail()
        : ok(`${(options.binPaths ?? []).join("\n")}\n`);
    }
    if (name === "mise") {
      state.miseCalls += 1;
      if (options.miseThrows === true) throw new Error("mise exploded");
      if (options.signalOnMise === true) process.emit("SIGINT");
      return options.miseFailsOn?.includes(state.miseCalls) === true
        ? fail()
        : ok();
    }
    if (args[0] === "install") {
      state.bunInstallCalls += 1;
      return options.bunInstallFailsOn?.includes(state.bunInstallCalls) === true
        ? fail()
        : ok();
    }
    return undefined;
  };

  return { state, run, calls, toolCalls, initialHead: sha(initialHead) };
}

/**
 * 更新の偽の環境を作る。
 *
 * サービスは、はじめ、読み込まれて動いている。サーバーは、チェックアウトの版を名乗る。
 * 起こした後のサーバーは、そのときのチェックアウトのコミットを名乗る。
 */
export function fakeUpdate(options: UpdateFakeOptions = {}) {
  const world = createWorld(options);
  const tags = options.tags ?? DEFAULT_TAGS;
  const tagOf = (commit: string): string | undefined =>
    Object.entries(tags).find(([, number]) => sha(number) === commit)?.[0];
  const idle = (commit: string): ServerAnswer => ({
    kind: "factory",
    running: false,
    inFlight: false,
    tag: tagOf(commit),
    commit: commit.slice(0, 7),
  });
  const bunFor = (): string =>
    world.state.head === world.initialHead
      ? BUN
      : (options.bunAfterUpdate ?? BUN);
  const base = fakeHost({
    ...options.fakeOptions,
    ...(options.lockHeld === true ? { heldLocks: [LOCK_DB] } : {}),
    launchd:
      options.stopped === true
        ? {}
        : {
            loaded: true,
            running: options.loadedButStopped !== true,
            pid: 4242,
            ...options.launchdState,
          },
    texts: {
      ...(options.notInstalled === true
        ? {}
        : {
            [UNIT]:
              options.installedPath === null
                ? installedPlist().replace(
                    /\s*<key>PATH<\/key>\s*<string>[^<]*<\/string>/,
                    "",
                  )
                : installedPlist(
                    options.installedPath === undefined
                      ? {}
                      : { PATH: options.installedPath },
                  ),
          }),
      ...(options.noDatabase === true ? {} : { [DATABASE]: "db" }),
      ...(options.miseToml === undefined
        ? {}
        : { [`${ROOT}/mise.toml`]: options.miseToml }),
      ...(options.notifierApp === undefined
        ? {}
        : {
            [NOTIFIER.marker]: `${JSON.stringify({ format: 1, build: "abc" })}\n`,
          }),
      ...(options.lock === undefined ? {} : { [LOCK]: options.lock }),
      ...(options.drizzleConfig === "missing"
        ? {}
        : {
            [`${ROOT}/drizzle.config.ts`]:
              options.drizzleConfig === "unparsable"
                ? "export default {};\n"
                : 'export default { out: "./src/server/infrastructure/db/migrations" };\n',
          }),
      ...Object.fromEntries(
        (options.backups ?? []).map((name) => [`${BACKUPS}/${name}`, "db"]),
      ),
    },
    extraExecutables: [
      ...(options.withoutMise === true ? [] : [`${TOOLS_DIR}/mise`]),
      ...(options.bunAfterUpdate === undefined ? [] : [options.bunAfterUpdate]),
    ],
    missingTools: options.missingTools ?? [],
    directories: [
      ...(options.noBackupsFolder === true ? [] : [BACKUPS]),
      ...(options.notifierApp === undefined ? [] : [NOTIFIER.app]),
    ],
    server: options.server ?? idle(world.initialHead),
    ...(options.databaseLock === undefined
      ? {}
      : { databaseLock: options.databaseLock }),
  });
  const starts: string[] = [];
  let listCalls = 0;
  let unloads = 0;
  let unitWrites = 0;
  const backend = {
    ...base.backend,
    unload: async () => {
      unloads += 1;
      if (options.unloadFailsOn?.includes(unloads) === true) {
        throw new Error("launchd is busy");
      }
      await base.backend.unload();
    },
    start: async () => {
      starts.push(world.state.head);
      await base.backend.start();
      const isNew = world.state.head !== world.initialHead;
      if (
        options.backupOnEveryStart === true ||
        (options.backupOnNewStart === true && isNew)
      ) {
        base.memory.texts.set(
          `${BACKUPS}/2026-12-19T00-00-0${starts.length}.db`,
          "db",
        );
        if (options.secondBackupOnStart === true) {
          base.memory.texts.set(
            `${BACKUPS}/2026-12-19T00-00-0${starts.length}-second.db`,
            "db",
          );
        }
      }
    },
    stop: async () => {
      await base.backend.stop();
      if (options.backupOnStop === true) {
        base.memory.texts.set(`${BACKUPS}/2026-12-19T00-00-09-late.db`, "db");
      }
    },
  };
  const host: ServiceHost = {
    ...base.host,
    backend: base.host.backend === undefined ? undefined : backend,
    files: {
      ...base.host.files,
      writeText: async (path, text, mode) => {
        if (path === UNIT) {
          unitWrites += 1;
          if (options.restoreWriteFails === true && unitWrites >= 2) {
            throw new Error("read-only");
          }
        }
        await base.host.files.writeText(path, text, mode);
      },
      rename: async (from, to) => {
        if (options.logRotateFails === true) throw new Error("busy");
        await base.host.files.rename(from, to);
      },
      readText: async (path) => {
        if (path === NOTIFIER.marker && options.notifierApp === "unreadable") {
          throw new Error("denied");
        }
        return await base.host.files.readText(path);
      },
      listDirectory: async (path) => {
        listCalls += 1;
        const fails = options.listFails;
        if (fails === "before" && listCalls === 1) throw new Error("denied");
        if (fails === "after" && listCalls > 1) throw new Error("denied");
        return await base.host.files.listDirectory(path);
      },
    },
    runTool: async (command, toolOptions) => {
      const name = basename(command[0] ?? "");
      base.events.push(
        `${name} ${command.slice(name === "git" ? 3 : 1).join(" ")}`,
      );
      return await world.run(command, toolOptions);
    },
    resolveBun: async () => bunFor(),
    probeServer: async (port) => {
      if (!base.launchd.state.started) return await base.host.probeServer(port);
      base.probes.push(port);
      const head = starts.at(-1) ?? world.state.head;
      return (
        options.answerAfterStart?.({ index: starts.length, head }) ?? idle(head)
      );
    },
  };
  return { ...base, host, world, starts };
}

/**
 * 偽の環境で、更新を動かす。
 *
 * @param options 偽の環境の決め方。
 * @param flags `afktory update` のオプション。
 */
export function runUpdate(
  options: UpdateFakeOptions = {},
  flags: Partial<UpdateOptions> = {},
) {
  const fake = fakeUpdate(options);
  const said = fakeSay();
  const result: Promise<void> = updateService(
    { host: fake.host, say: said.say },
    { check: false, now: false, ...flags },
  );
  return { ...fake, ...said, result };
}

/** 起こした後のサーバーが、更新先と違う版を名乗る。起動が終わっての、版の食い違い。 */
export const WRONG_VERSION_AFTER_START: Pick<
  UpdateFakeOptions,
  "answerAfterStart"
> = {
  answerAfterStart: () => ({
    kind: "factory",
    running: false,
    inFlight: false,
    tag: "v0.9.0",
    commit: "abcdef0",
  }),
};
