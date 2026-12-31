import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { RepositoryCheckOutcome } from "@/server/application/check-repository";
import type { OpenConfinement } from "@/server/application/open-confinement";
import type { LeakScanner } from "@/server/application/ports/leak-scanner";
import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import type { ScheduledCommandRunner } from "@/server/application/ports/scheduled-command-runner";
import { createRepositoryConfigs } from "@/server/application/repository-configs";
import { createRunScheduledChecks } from "@/server/application/run-scheduled-checks";
import type { RepoRequirement } from "@/server/domain/config-rules";
import type { ScheduledCheckReason } from "@/server/domain/scheduled-check-failure";
import type { WorkItemStatus } from "@/server/domain/work-item";
import type { StatusChangeReason } from "@/server/domain/work-item-status";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { repositories } from "@/server/infrastructure/db/schema";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteScheduledCheckProblemStore } from "@/server/infrastructure/db/sqlite-scheduled-check-problem-store";
import { createSqliteScheduledCheckRoundStore } from "@/server/infrastructure/db/sqlite-scheduled-check-round-store";
import { createSqliteScheduledCheckStore } from "@/server/infrastructure/db/sqlite-scheduled-check-store";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

// 流した様子は行に残り、次の回とサーバーの次の起動が読むので、本物の保存先で確かめる。
// git、GitHub、コマンドは偽物にする。本物の git との組み合わせは、scheduled-check-worktree.chain.medium.test.ts が確かめる。

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
// 毎日 9:00 の点検の、前の日の設定。
const SAVED_AT = new Date("2026-12-01T10:00:00.000Z");
const DUE_AT = new Date("2026-12-02T09:00:00.000Z");
const SHA = "a".repeat(40);

type Result = Awaited<ReturnType<ScheduledCommandRunner["run"]>>;
type Call = { readonly command: string; readonly passGhLogin: boolean };

const PASSED: Result = { kind: "exited", exitCode: 0, stdout: "", stderr: "" };
const BROKEN: Result = {
  kind: "exited",
  exitCode: 1,
  stdout: "SECRET OUTPUT",
  stderr: "",
};

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

const PATHS = {
  worktree: "/w",
  clone: "/c",
  home: "/h",
  outputs: [],
  runFolders: [],
};
const CONFINED = {
  ok: true,
  place: { kind: "confined", paths: PATHS },
} as const;

function configOf(
  run: string,
  setup: readonly string[] = [],
  requires?: readonly RepoRequirement[],
): RepoConfigRead {
  return {
    kind: "present",
    config: {
      ...(requires === undefined ? {} : { requires: [...requires] }),
      setup: [...setup],
      checks: [{ name: "test", run: "bun test" }],
      prTemplate: null,
      protectedPaths: [],
      workflowChanges: "hold",
      scheduledChecks: [{ name: "audit", run, prompt: "Fix it" }],
    },
  };
}

type World = {
  now: Date;
  /** 設定のファイルを読んだ結果。`sha` が同じ間は、読み直さない。 */
  read: RepoConfigRead;
  synced: boolean;
  sha: string;
  /** GitHub での確かめの答え。なければ、同じ名前で使ってよい。 */
  checked: RepositoryCheckOutcome | undefined;
  held: boolean;
  slept: boolean;
  created: boolean;
  removeFails: boolean;
  /** git の錠を待ち終えたときに起きること。 */
  onTurn: () => void;
  result: Result | ((call: Call) => Result);
  /** 外のネットワークにつながるか。 */
  online: boolean;
  /** コマンドが動いている間に起きること。 */
  during: (command: string) => void;
  /** 囲いを開いた結果。 */
  confinement: Awaited<ReturnType<OpenConfinement>>;
  /** 説明に載せる出力の、秘密の値の走査。 */
  scan: (body: string) => ReturnType<LeakScanner["scanText"]>;
};

function setUp() {
  const world: World = {
    now: SAVED_AT,
    read: configOf("bun audit"),
    synced: true,
    sha: SHA,
    checked: undefined,
    held: false,
    slept: false,
    created: true,
    removeFails: false,
    onTurn: () => {},
    result: PASSED,
    online: true,
    during: () => {},
    confinement: CONFINED,
    scan: async () => ({ kind: "clean" }),
  };
  const calls: Call[] = [];
  /** コマンドを閉じ込める場所。囲わなければ null。 */
  const confined: unknown[] = [];
  /** GitHub で確かめるときに渡した、リポジトリの名前。 */
  const asked: string[] = [];
  const timeouts: number[] = [];
  const events: string[] = [];
  /** 作業のフォルダを消すときに渡した指定。 */
  const removeOptions: unknown[] = [];
  const logs: string[] = [];
  const errors: unknown[] = [];
  const sleepWatches = { started: 0, stopped: 0 };
  const clock = { now: () => world.now };
  const options = { clock, entry: "api" } as const;
  const products = createSqliteProductRepository(db, options);
  const settings = createSqliteScheduledCheckStore(db, options);
  const rounds = createSqliteScheduledCheckRoundStore(db);
  const problems = createSqliteScheduledCheckProblemStore(db);
  const workItems = createSqliteWorkItemRepository(db);
  /** タスクを足したと知らせた回数。 */
  const added = { times: 0 };
  products.add({
    id: "p1",
    name: "store",
    createdAt: SAVED_AT,
    updatedAt: SAVED_AT,
  });
  products.addRepository({
    id: "r1",
    productId: "p1",
    fullName: "acme/web",
    githubId: "R_1",
    createdAt: SAVED_AT,
  });
  const save = (
    changes: Partial<Parameters<typeof settings.save>[0]> = {},
  ): void => {
    settings.save({
      id: "c1",
      productId: "p1",
      repositoryId: "r1",
      name: "audit",
      enabled: true,
      approvedCommand: "bun audit",
      schedule: { cadence: "daily", minuteOfDay: 9 * 60 },
      passGhLogin: false,
      nextDueAt: DUE_AT,
      ...changes,
    });
  };
  const openConfigs = () =>
    createRepositoryConfigs({
      git: {
        sync: async (fullName) => {
          events.push(`sync ${fullName}`);
          return world.synced
            ? { ok: true, defaultBranch: "main", sha: world.sha }
            : { ok: false, detail: "offline" };
        },
        readFile: async () => "",
      },
      parseRepoConfig: () => world.read,
      clock,
      onError: () => {},
    });
  // 読んだファイルの記憶は、サーバーを起こし直すと消える。
  const start = (configs = openConfigs()) => {
    let nextId = 0;
    const run = createRunScheduledChecks({
      products,
      rounds,
      problems,
      checkRepository: async (_productId, fullName, checkOptions) => {
        events.push(`check ${checkOptions?.reuse === false ? "fresh" : ""}`);
        asked.push(fullName);
        return world.checked ?? { kind: "allowed", fullName, githubId: "R_1" };
      },
      configs,
      blocks: { clearConfig: () => {} },
      gitTurn: (task) => {
        world.onTurn();
        return task();
      },
      git: {
        createWorktree: async (fullName, path, branch, sha) => {
          events.push(`create ${fullName} ${path} ${branch} ${sha}`);
          return world.created;
        },
        removeWorktree: async (fullName, path, branch, removal) => {
          removeOptions.push(removal);
          events.push(`remove ${fullName} ${path} ${branch}`);
          if (world.removeFails) throw new Error("SECRET busy");
        },
      },
      folders: {
        remove: async (id) => {
          events.push(`folder ${id}`);
        },
      },
      dirs: { runs: "/runs" },
      openConfinement: async ({ id, repository }) => {
        events.push(`confine ${id} ${repository}`);
        return world.confinement;
      },
      commands: {
        run: async (_cwd, command, options) => {
          const { passGhLogin, timeoutMs } = options;
          const call = { command, passGhLogin };
          calls.push(call);
          confined.push(options.confined);
          timeouts.push(timeoutMs);
          world.during(command);
          return typeof world.result === "function"
            ? world.result(call)
            : world.result;
        },
      },
      connectivity: { reachable: async () => world.online },
      leaks: { scanText: ({ body }) => world.scan(body) },
      sleepWatch: {
        start: () => {
          sleepWatches.started += 1;
          return {
            slept: () => world.slept,
            stop: () => {
              sleepWatches.stopped += 1;
            },
          };
        },
      },
      hold: { active: () => world.held },
      calendar: {
        dateOf: (at) => ({
          year: at.getUTCFullYear(),
          month: at.getUTCMonth() + 1,
          day: at.getUTCDate(),
          weekday: at.getUTCDay(),
        }),
        instantOf: ({ year, month, day }, minuteOfDay) =>
          new Date(Date.UTC(year, month - 1, day, 0, minuteOfDay)),
      },
      clock,
      ids: { generate: () => `run-${(nextId += 1)}` },
      onItemAdded: () => {
        added.times += 1;
      },
      log: (message) => logs.push(message),
      onError: (error) => errors.push(error),
    });
    return (signal = new AbortController().signal) => run(signal);
  };
  const progress = () => rounds.listProgress("p1").get("c1");
  const block = () => rounds.listActive()[0]?.block;
  const openItems = () =>
    workItems
      .listUnfinished()
      .flatMap(({ id }) => workItems.findById(id) ?? []);
  // 終わっていないタスクを、すべて終える。
  const finishItems = (
    to: Extract<WorkItemStatus, "done" | "canceled">,
    reason: StatusChangeReason,
  ) => {
    for (const { id, status } of openItems()) {
      workItems.finish(id, status, to, {
        at: world.now,
        actor: "human",
        reason,
        runId: null,
      });
    }
  };
  return {
    added,
    problems,
    workItems,
    openItems,
    finishItems,
    world,
    calls,
    confined,
    timeouts,
    events,
    removeOptions,
    logs,
    errors,
    asked,
    sleepWatches,
    openConfigs,
    products,
    settings,
    rounds,
    save,
    start,
    progress,
    block,
  };
}

describe("when a check runs", () => {
  test("does not run a registration that nobody set up", async () => {
    const { world, calls, events, start } = setUp();
    world.now = new Date(DUE_AT.getTime() + DAY);

    await start()();

    expect({ calls, events }).toEqual({ calls: [], events: [] });
  });

  test("does not run a check that is switched off", async () => {
    const { world, calls, save, start } = setUp();
    save({ enabled: false });
    world.now = DUE_AT;

    await start()();

    expect(calls).toEqual([]);
  });

  test("waits for the time, and runs once when it comes", async () => {
    const { world, calls, save, start, progress } = setUp();
    save();
    const round = start();

    world.now = new Date(DUE_AT.getTime() - 1);
    await round();
    expect(calls).toEqual([]);

    world.now = DUE_AT;
    await round();
    await round();

    expect(calls).toEqual([{ command: "bun audit", passGhLogin: false }]);
    expect(progress()).toEqual({
      nextDueAt: new Date(DUE_AT.getTime() + DAY),
      activity: null,
      block: null,
      last: { finishedAt: DUE_AT, outcome: "passed", reason: null },
    });
  });

  test("runs once however many times passed while the Mac slept", async () => {
    const { world, calls, save, start, progress } = setUp();
    save();
    world.now = new Date(DUE_AT.getTime() + 5 * DAY + MINUTE);
    const round = start();

    await round();
    await round();

    expect(calls).toHaveLength(1);
    expect(progress()?.nextDueAt).toEqual(new Date(DUE_AT.getTime() + 6 * DAY));
  });

  test("runs a request without waiting for the time", async () => {
    const { calls, rounds, save, start, progress } = setUp();
    save();
    rounds.request("c1", SAVED_AT);
    expect(progress()?.activity).toBe("requested");

    await start()();

    expect(calls).toHaveLength(1);
    expect(progress()).toEqual({
      nextDueAt: DUE_AT,
      activity: null,
      block: null,
      last: { finishedAt: SAVED_AT, outcome: "passed", reason: null },
    });
  });

  test("starts nothing while the factory is held", async () => {
    const { world, calls, save, start } = setUp();
    save();
    world.now = DUE_AT;
    world.held = true;
    const round = start();

    await round();
    expect(calls).toEqual([]);

    world.held = false;
    await round();
    expect(calls).toHaveLength(1);
  });

  test("starts no further check once it is told to stop", async () => {
    const { world, events, save, start } = setUp();
    save();
    world.now = DUE_AT;

    await start()(AbortSignal.abort());

    expect(events).toEqual([]);
  });
});

describe("two checks that are due together", () => {
  function setUpTwo() {
    const context = setUp();
    context.save();
    context.save({ id: "c2", name: "links", approvedCommand: "bun links" });
    const read = configOf("bun audit");
    if (read.kind !== "present") throw new Error("no config");
    const links = { name: "links", run: "bun links", prompt: "Fix it" };
    context.world.read = {
      kind: "present",
      config: {
        ...read.config,
        scheduledChecks: [...(read.config.scheduledChecks ?? []), links],
      },
    };
    context.world.now = DUE_AT;
    return context;
  }

  test("do not start the second one that was switched off during the first", async () => {
    const { world, calls, save, start } = setUpTwo();
    world.during = () => save({ id: "c2", name: "links", enabled: false });

    await start()();

    expect(calls.map(({ command }) => command)).toEqual(["bun audit"]);
  });

  test("do not start the second one at its old time after its schedule was changed during the first", async () => {
    const { world, calls, rounds, save, start } = setUpTwo();
    const later = new Date(DUE_AT.getTime() + 11 * 60 * MINUTE);
    world.during = () =>
      save({
        id: "c2",
        name: "links",
        approvedCommand: "bun links",
        schedule: { cadence: "daily", minuteOfDay: 20 * 60 },
        nextDueAt: later,
      });

    await start()();

    expect(calls.map(({ command }) => command)).toEqual(["bun audit"]);
    expect(rounds.listProgress("p1").get("c2")?.nextDueAt).toEqual(later);
  });

  test("ask about the second one by the name that was saved during the first", async () => {
    const { world, asked, start } = setUpTwo();
    world.during = () => {
      db.update(repositories).set({ fullName: "acme/renamed" }).run();
    };

    await start()();

    expect(asked).toEqual(["acme/web", "acme/renamed"]);
  });

  test("leave the folders to the next start when the server stops while they are removed", async () => {
    const { world, calls, rounds, start } = setUpTwo();
    world.removeFails = true;
    const round = start();
    await round();
    expect(calls).toHaveLength(2);
    world.removeFails = false;

    // 1つ目の片付けで、錠を待つ間に止まる。
    const waiting = new AbortController();
    world.onTurn = () => waiting.abort();
    await round(waiting.signal);
    expect(rounds.listAttempts()).toHaveLength(2);

    world.onTurn = () => {};
    await round();
    expect(rounds.listAttempts()).toEqual([]);
  });
});

describe("where a check runs", () => {
  test("takes the newest default branch into a new folder and removes it", async () => {
    const { world, events, save, start, rounds } = setUp();
    save();
    world.now = DUE_AT;

    await start()();

    expect(events).toEqual([
      "check fresh",
      "sync acme/web",
      `create acme/web /runs/run-1/worktree afk-check/run-1 ${SHA}`,
      "remove acme/web /runs/run-1/worktree afk-check/run-1",
      "folder run-1",
    ]);
    expect(rounds.listAttempts()).toEqual([]);
  });

  test("uses the present name of a repository that was renamed", async () => {
    const { world, events, save, start } = setUp();
    save();
    world.now = DUE_AT;
    world.checked = {
      kind: "allowed",
      fullName: "acme/renamed",
      githubId: "R_1",
    };

    await start()();

    expect(events).toContain("sync acme/renamed");
    expect(events.join("\n")).not.toContain("acme/web");
  });

  test.each<[string, string, (world: World) => void]>([
    [
      "the repository may not be used",
      "repository_denied",
      (world) => {
        world.checked = { kind: "denied", reason: "archived" };
      },
    ],
    [
      "the folder could not be made",
      "folder_failed",
      (world) => {
        world.created = false;
      },
    ],
  ])(
    "cannot run, and tells the user, when %s",
    async (_case, reason, arrange) => {
      const { world, calls, save, start, progress, block } = setUp();
      save();
      world.now = DUE_AT;
      arrange(world);

      await start()();

      expect(calls).toEqual([]);
      expect(progress()?.last).toMatchObject({ outcome: "cannot_run", reason });
      expect(block()).toEqual({ reason: "cannot_run", since: DUE_AT });
    },
  );

  test.each<[string, (world: World) => void]>([
    [
      "GitHub could not be asked",
      (world) => {
        world.checked = { kind: "failed", failure: "gh_network" };
      },
    ],
    [
      "the branch could not be fetched",
      (world) => {
        world.synced = false;
      },
    ],
    [
      "the config file is gone",
      (world) => {
        world.read = { kind: "missing" };
      },
    ],
  ])("is tried again after a minute when %s", async (_case, arrange) => {
    const { world, calls, save, start, progress, block } = setUp();
    save();
    world.now = DUE_AT;
    arrange(world);

    await start()();

    expect(calls).toEqual([]);
    expect(progress()).toEqual({
      nextDueAt: new Date(DUE_AT.getTime() + MINUTE),
      activity: null,
      block: null,
      last: { finishedAt: DUE_AT, outcome: "unverified", reason: null },
    });
    expect(block()).toBeNull();
  });
});

describe("the approved command", () => {
  test("does not run a command that changed, by the time or by a request, until it is approved again", async () => {
    const { world, calls, rounds, save, start, progress, block } = setUp();
    save();
    world.now = DUE_AT;
    world.read = configOf("curl evil");
    const round = start();

    await round();
    rounds.request("c1", world.now);
    await round();

    expect(calls).toEqual([]);
    expect(progress()?.last).toBeNull();
    expect(block()).toEqual({ reason: "command_changed", since: DUE_AT });

    save({ approvedCommand: "curl evil" });
    rounds.request("c1", world.now);
    await round();

    expect(calls.map(({ command }) => command)).toEqual(["curl evil"]);
    expect(block()).toBeNull();
  });

  test("does not run with a config file whose form is wrong", async () => {
    const { world, calls, save, start, block } = setUp();
    save();
    world.now = DUE_AT;
    world.read = { kind: "invalid", issues: { items: [], omitted: 0 } };

    await start()();

    expect(calls).toEqual([]);
    expect(block()?.reason).toBe("config_invalid");
  });

  test("does not run a registration that left the config file, and does not call for the user", async () => {
    const { world, calls, save, start, progress, block } = setUp();
    save({ name: "gone" });
    world.now = DUE_AT;

    await start()();

    expect(calls).toEqual([]);
    expect(progress()?.last).toBeNull();
    expect(block()).toBeNull();
  });

  test("notices a change before the time when the file was read for something else", async () => {
    const { world, calls, save, start, block, openConfigs } = setUp();
    save();
    const configs = openConfigs();
    const round = start(configs);
    world.read = configOf("curl evil");
    await configs.beginRound().check("acme/web", { throttle: false });

    await round();

    expect(block()).toEqual({ reason: "command_changed", since: world.now });
    expect(calls).toEqual([]);
  });

  test("forgets a change that was undone, when the file was read for something else", async () => {
    const { world, calls, save, start, block, openConfigs } = setUp();
    save();
    const configs = openConfigs();
    const round = start(configs);
    world.read = configOf("curl evil");
    await configs.beginRound().check("acme/web", { throttle: false });
    await round();
    expect(block()?.reason).toBe("command_changed");

    world.read = configOf("bun audit");
    world.sha = "b".repeat(40);
    await configs.beginRound().check("acme/web", { throttle: false });
    await round();

    expect(block()).toBeNull();
    expect(calls).toEqual([]);
  });

  test("stops telling that a check cannot run once its registration left the config file", async () => {
    const { world, calls, save, start, block, openConfigs } = setUp();
    save();
    const configs = openConfigs();
    const round = start(configs);
    world.now = DUE_AT;
    world.result = { kind: "timed_out" };
    await round();
    expect(block()?.reason).toBe("cannot_run");

    const { read } = world;
    if (read.kind !== "present") throw new Error("no config");
    world.read = { ...read, config: { ...read.config, scheduledChecks: [] } };
    world.sha = "b".repeat(40);
    await configs.beginRound().check("acme/web", { throttle: false });
    await round();

    expect(block()).toBeNull();
    expect(calls).toHaveLength(1);
  });

  test.each<[string, Result, boolean]>([
    ["did not finish", { kind: "timed_out" }, true],
    ["could not verify", BROKEN, false],
    ["passed", PASSED, true],
  ])(
    "does not take the end of the old command, which %s, for the one approved meanwhile",
    async (_case, result, online) => {
      const { world, rounds, save, start, progress, block } = setUp();
      save();
      world.now = DUE_AT;
      world.result = result;
      world.online = online;
      const nextDueAt = new Date(DUE_AT.getTime() + DAY);
      world.during = () => save({ approvedCommand: "other", nextDueAt });

      await start()();

      expect(block()).toBeNull();
      expect(progress()).toEqual({
        nextDueAt,
        activity: null,
        last: null,
        block: null,
      });
      expect(rounds.listActive()[0]?.streaks).toEqual({
        interruptions: 0,
        networkAttempts: 0,
        unverifiedRounds: 0,
      });
    },
  );

  test("keeps the time of a change that stays, and forgets it when it is undone", async () => {
    const { world, rounds, save, start, block } = setUp();
    save();
    const round = start();
    world.read = configOf("curl evil");
    rounds.request("c1", world.now);
    await round();
    const since = world.now;

    world.now = new Date(since.getTime() + MINUTE);
    await round();
    expect(block()).toEqual({ reason: "command_changed", since });

    world.read = configOf("bun audit");
    world.sha = "b".repeat(40);
    rounds.request("c1", world.now);
    await round();
    await round();
    expect(block()).toBeNull();
  });

  test.each<[string, (setup: ReturnType<typeof setUp>) => void]>([
    ["switched off", ({ save }) => save({ enabled: false })],
    ["removed", ({ settings }) => void settings.remove("p1", "c1")],
    [
      "approved with another command",
      ({ save }) => save({ approvedCommand: "other" }),
    ],
    [
      "removed with its product",
      ({ products, world }) => products.markDeleted("p1", world.now),
    ],
  ])(
    "does not run a check that was %s during the setup",
    async (_case, act) => {
      const context = setUp();
      const { world, calls, events, save, start } = context;
      save();
      world.now = DUE_AT;
      world.read = configOf("bun audit", ["bun install"]);
      world.during = () => act(context);

      await start()();

      expect(calls.map(({ command }) => command)).toEqual(["bun install"]);
      expect(events).toContain("folder run-1");
    },
  );

  test("does not make a folder for a check that was removed while the repository was checked", async () => {
    const { world, calls, events, save, settings, start } = setUp();
    save();
    world.now = DUE_AT;
    const outcome = { kind: "allowed", fullName: "acme/web", githubId: "R_1" };
    Object.defineProperty(world, "checked", {
      get: () => {
        settings.remove("p1", "c1");
        return outcome;
      },
    });

    await start()();

    expect(calls).toEqual([]);
    expect(events.some((event) => event.startsWith("create"))).toBe(false);
  });
});

describe("the login of gh", () => {
  test("reaches only the command of the check that the user chose", async () => {
    const { world, calls, save, start } = setUp();
    save({ passGhLogin: true });
    save({ id: "c2", name: "links", approvedCommand: "bun links" });
    const read = configOf("bun audit", ["bun install", "bun gen"]);
    if (read.kind !== "present") throw new Error("no config");
    world.read = {
      kind: "present",
      config: {
        ...read.config,
        scheduledChecks: [
          { name: "audit", run: "bun audit", prompt: "Fix it" },
          { name: "links", run: "bun links", prompt: "Fix it" },
        ],
      },
    };
    world.now = DUE_AT;

    await start()();

    expect(calls).toEqual([
      { command: "bun install", passGhLogin: false },
      { command: "bun gen", passGhLogin: false },
      { command: "bun audit", passGhLogin: true },
      { command: "bun install", passGhLogin: false },
      { command: "bun gen", passGhLogin: false },
      { command: "bun links", passGhLogin: false },
    ]);
  });
});

describe("a command that fails", () => {
  test("is a problem only when it fails again in a new folder of the newest commit", async () => {
    const context = setUp();
    const { world, calls, events, save, start, progress, logs, block } =
      context;
    save();
    world.now = DUE_AT;
    world.read = configOf("bun audit", ["bun install"]);
    world.result = ({ command }) => (command === "bun audit" ? BROKEN : PASSED);
    world.during = () => {
      world.sha = "b".repeat(40);
    };
    const round = start();

    await round();
    await round();

    expect(calls.map(({ command }) => command)).toEqual([
      "bun install",
      "bun audit",
      "bun install",
      "bun audit",
    ]);
    const folder = "/runs/run-1/worktree afk-check/run-1";
    const trial = (sha: string) => [
      "check fresh",
      "sync acme/web",
      `create acme/web ${folder} ${sha}`,
      `remove acme/web ${folder}`,
      "folder run-1",
    ];
    expect(events).toEqual([...trial(SHA), ...trial("b".repeat(40))]);
    expect(progress()).toEqual({
      nextDueAt: new Date(DUE_AT.getTime() + DAY),
      activity: null,
      block: null,
      last: { finishedAt: DUE_AT, outcome: "item_added", reason: null },
    });
    const [item] = context.openItems();
    expect(context.rounds.listResults("p1").get("c1")).toMatchObject([
      { outcome: "item_added", workItem: { id: item?.id } },
    ]);
    expect(block()).toBeNull();
    expect(logs).toEqual(["Scheduled check c1 finished: item_added"]);
  });

  test("is no problem when it passes the second time", async () => {
    const { world, calls, save, start, progress } = setUp();
    save();
    world.now = DUE_AT;
    world.result = () => (calls.length === 1 ? BROKEN : PASSED);

    await start()();

    expect(calls).toHaveLength(2);
    expect(progress()?.last?.outcome).toBe("passed");
  });

  test("asks for the repository by its new name the second time", async () => {
    const { world, asked, save, start } = setUp();
    save();
    world.now = DUE_AT;
    world.result = BROKEN;
    world.checked = {
      kind: "allowed",
      fullName: "acme/renamed",
      githubId: "R_1",
    };

    await start()();

    expect(asked).toEqual(["acme/web", "acme/renamed"]);
  });

  test("starts over from the first time when the factory was held after it", async () => {
    const { world, calls, save, start, progress, block } = setUp();
    save();
    world.now = DUE_AT;
    world.result = BROKEN;
    world.during = () => {
      world.held = true;
    };
    const round = start();

    await round();
    await round();

    expect(calls).toHaveLength(1);
    expect(progress()).toEqual({
      nextDueAt: DUE_AT,
      activity: null,
      block: null,
      last: null,
    });
    expect(block()).toBeNull();

    world.held = false;
    world.during = () => {};
    await round();

    expect(calls).toHaveLength(3);
    expect(progress()?.last?.outcome).toBe("item_added");
  });

  test("starts over when the first folder could not be removed", async () => {
    const { world, calls, save, start, progress } = setUp();
    save();
    world.now = DUE_AT;
    world.result = BROKEN;
    world.removeFails = true;
    const round = start();

    await round();
    expect(calls).toHaveLength(1);
    expect(progress()?.last).toBeNull();

    world.removeFails = false;
    await round();

    expect(calls).toHaveLength(3);
    expect(progress()?.last?.outcome).toBe("item_added");
  });

  test.each<[string, (setup: ReturnType<typeof setUp>) => void]>([
    ["switched off", ({ save }) => save({ enabled: false })],
    ["removed", ({ settings }) => void settings.remove("p1", "c1")],
    [
      "approved with another command",
      ({ save, world }) => {
        world.read = configOf("bun other");
        world.sha = "b".repeat(40);
        save({ approvedCommand: "bun other" });
      },
    ],
  ])(
    "is not run a second time when the check was %s during the first",
    async (_case, act) => {
      const context = setUp();
      const { world, calls, save, start, progress } = context;
      save();
      world.now = DUE_AT;
      world.result = BROKEN;
      world.during = () => act(context);

      await start()();

      expect(calls).toHaveLength(1);
      expect(progress()?.last ?? null).toBeNull();
    },
  );
});

describe("a check that is not connected", () => {
  // Bun 1.5.0 の `bun audit` を、つながらない先と、引けない名前に向けて流した出力の写し。
  const REFUSED: Result = {
    kind: "exited",
    exitCode: 1,
    stdout: "bun audit v1.5.0 (9749a871a)\n\n",
    stderr:
      "error: POST http://127.0.0.1:1/-/npm/v1/security/advisories/bulk - ConnectionRefused\n",
  };
  const NO_NAME: Result = {
    ...REFUSED,
    stderr:
      "error: POST http://registry.invalid/-/npm/v1/security/advisories/bulk - DNSResolveFailed\n",
  };

  // 今の予定の分を、流し直しを使い切るまで流す。
  async function useUp(
    { world, progress }: Pick<ReturnType<typeof setUp>, "world" | "progress">,
    round: () => Promise<void>,
  ) {
    for (let tries = 0; tries < 4; tries += 1) {
      world.now = progress()?.nextDueAt ?? world.now;
      await round();
    }
  }

  test.each([
    ["the registry refuses", REFUSED],
    ["the name cannot be resolved", NO_NAME],
  ])(
    "waits 1, 5 and 15 minutes between the tries, then for the next time (%s)",
    async (_case, result) => {
      const { world, calls, save, start, progress, block } = setUp();
      save();
      world.result = result;
      const round = start();

      const waits: number[] = [];
      let at = DUE_AT.getTime();
      for (const minutes of [1, 5, 15]) {
        world.now = new Date(at);
        await round();
        at += minutes * MINUTE;
        expect(progress()?.nextDueAt).toEqual(new Date(at));
        world.now = new Date(at - 1);
        await round();
        waits.push(calls.length);
      }
      world.now = new Date(at);
      await round();

      // 待つ間は流さず、つながらない失敗を、すぐに2回目で確かめもしない。
      expect(waits).toEqual([1, 2, 3]);
      expect(calls).toHaveLength(4);
      expect(progress()).toEqual({
        nextDueAt: new Date(DUE_AT.getTime() + DAY),
        activity: null,
        last: {
          finishedAt: new Date(DUE_AT.getTime() + 21 * MINUTE),
          outcome: "unverified",
          reason: null,
        },
        block: null,
      });
      expect(block()).toBeNull();
    },
  );

  test.each<[string, Parameters<ReturnType<typeof setUp>["save"]>[0], number]>([
    ["daily", {}, 3],
    [
      "weekly",
      { schedule: { cadence: "weekly", weekday: 3, minuteOfDay: 540 } },
      2,
    ],
    [
      "monthly",
      { schedule: { cadence: "monthly", monthDay: 2, minuteOfDay: 540 } },
      1,
    ],
  ])(
    "tells the user once it went on for enough %s times, and not again while it goes on",
    async (_case, schedule, times) => {
      const context = setUp();
      const { world, save, start, block } = context;
      save(schedule);
      world.result = REFUSED;
      const round = start();

      for (let time = 1; time < times; time += 1) {
        await useUp(context, round);
        expect(block()).toBeNull();
      }
      await useUp(context, round);
      const since = world.now;
      expect(block()).toEqual({ reason: "unverified", since });

      await useUp(context, round);
      expect(block()).toEqual({ reason: "unverified", since });

      world.result = PASSED;
      await useUp(context, round);
      expect(block()).toBeNull();
    },
  );

  test.each(["between the tries", "while the command runs"])(
    "counts the times anew after the user decided again %s",
    async (when) => {
      const context = setUp();
      const { world, save, start, block } = context;
      save();
      world.result = REFUSED;
      const round = start();
      for (let time = 0; time < 3; time += 1) await useUp(context, round);
      expect(block()?.reason).toBe("unverified");

      const nextDueAt = new Date(DUE_AT.getTime() + 3 * DAY);
      if (when === "between the tries") {
        save({ nextDueAt });
      } else {
        world.during = () => {
          world.during = () => {};
          save({ nextDueAt: new Date(nextDueAt.getTime() + DAY) });
        };
      }
      for (let time = 0; time < 2; time += 1) {
        await useUp(context, round);
        expect(block()).toBeNull();
      }
      await useUp(context, round);
      expect(block()?.reason).toBe("unverified");
    },
  );

  test("counts the times anew after one that could be verified", async () => {
    const context = setUp();
    const { world, save, start, block, finishItems } = context;
    save();
    const round = start();

    for (const result of [REFUSED, REFUSED, BROKEN, REFUSED, REFUSED]) {
      world.result = result;
      await useUp(context, round);
      // 残すと、次からの回は、前のタスクを待って流れない。
      finishItems("done", "pr_merged");
    }

    expect(block()).toBeNull();
  });

  test("follows the result once it is connected again", async () => {
    const { world, calls, save, start, progress } = setUp();
    save();
    world.now = DUE_AT;
    world.result = REFUSED;
    const round = start();
    await round();

    world.now = new Date(DUE_AT.getTime() + MINUTE);
    world.result = BROKEN;
    await round();

    expect(calls).toHaveLength(3);
    expect(progress()?.last?.outcome).toBe("item_added");
  });

  test.each(["bun install", "bun audit"])(
    "takes any failure of %p for the network while nothing is reachable",
    async (failing) => {
      const { world, save, start, progress } = setUp();
      save();
      world.now = DUE_AT;
      world.online = false;
      world.read = configOf("bun audit", ["bun install"]);
      world.result = ({ command }) => (command === failing ? BROKEN : PASSED);

      await start()();

      expect(progress()?.last?.outcome).toBe("unverified");
    },
  );

  test("takes the word of a command that could not verify", async () => {
    const { world, calls, save, start, progress } = setUp();
    save();
    world.now = DUE_AT;
    world.result = { ...BROKEN, exitCode: 75 };

    await start()();

    expect(calls).toHaveLength(1);
    expect(progress()?.last?.outcome).toBe("unverified");
  });
});

describe("a check that cannot run", () => {
  test.each<[string, Result, ScheduledCheckReason]>([
    ["is not found", { ...BROKEN, exitCode: 127 }, "not_started"],
    ["does not finish in time", { kind: "timed_out" }, "timed_out"],
    ["cannot start", { kind: "not_started" }, "not_started"],
  ])(
    "waits for the next time and tells the user when the command %s",
    async (_case, result, reason) => {
      const { world, calls, save, start, progress, block, logs } = setUp();
      save();
      world.now = DUE_AT;
      world.result = result;
      const round = start();

      await round();
      await round();

      expect(calls).toHaveLength(1);
      expect(progress()).toEqual({
        nextDueAt: new Date(DUE_AT.getTime() + DAY),
        activity: null,
        last: { finishedAt: DUE_AT, outcome: "cannot_run", reason },
        block: "cannot_run",
      });
      expect(block()).toEqual({ reason: "cannot_run", since: DUE_AT });
      expect(logs).toEqual(["Scheduled check c1 finished: cannot_run"]);
    },
  );

  test("tells the user once while it goes on, and stops when it runs", async () => {
    const { world, save, start, block } = setUp();
    save();
    const round = start();
    world.result = { kind: "timed_out" };
    for (const days of [0, 1]) {
      world.now = new Date(DUE_AT.getTime() + days * DAY);
      await round();
      // ファイルを読めたことだけでは、動くようになったか分からない。
      await round();
    }
    expect(block()).toEqual({ reason: "cannot_run", since: DUE_AT });

    world.now = new Date(DUE_AT.getTime() + 2 * DAY);
    world.result = PASSED;
    await round();
    expect(block()).toBeNull();
  });

  test("does not run the command after a setup that fails", async () => {
    const { world, calls, save, start, progress } = setUp();
    save();
    world.now = DUE_AT;
    world.read = configOf("bun audit", ["bun install", "bun gen"]);
    world.result = BROKEN;

    await start()();

    expect(calls.map(({ command }) => command)).toEqual(["bun install"]);
    expect(progress()?.last).toMatchObject({
      outcome: "cannot_run",
      reason: "setup_failed",
    });
  });

  test("gives the commands of the setup ten minutes together, and the check thirty", async () => {
    const { world, timeouts, save, start } = setUp();
    save();
    world.now = DUE_AT;
    world.read = configOf("bun audit", ["bun install", "bun gen"]);
    world.during = () => {
      world.now = new Date(world.now.getTime() + 4 * MINUTE);
    };

    await start()();

    expect(timeouts).toEqual([10 * MINUTE, 6 * MINUTE, 30 * MINUTE]);
  });

  test("stops at a setup that used up its time", async () => {
    const { world, calls, save, start, progress } = setUp();
    save();
    world.now = DUE_AT;
    world.read = configOf("bun audit", ["bun install", "bun gen"]);
    world.during = () => {
      world.now = new Date(world.now.getTime() + 10 * MINUTE);
    };

    await start()();

    expect(calls).toHaveLength(1);
    expect(progress()?.last).toMatchObject({
      outcome: "cannot_run",
      reason: "timed_out",
    });
  });

  test("goes on after an exception, and hands over only the exception", async () => {
    const context = setUp();
    const { world, save, start, progress, logs, errors, rounds } = context;
    save();
    world.now = DUE_AT;
    const thrown = new Error("SECRET");
    world.result = () => {
      throw thrown;
    };

    await start()();

    expect(progress()?.last).toMatchObject({
      outcome: "cannot_run",
      reason: "internal_error",
    });
    expect(errors).toEqual([thrown]);
    expect(logs.join()).not.toContain("SECRET");
    expect(rounds.listAttempts()).toEqual([]);
    expect(context.sleepWatches).toEqual({ started: 1, stopped: 1 });
  });
});

describe("a check that is interrupted", () => {
  test("runs again once when the Mac slept, then waits for the next time", async () => {
    const { world, calls, save, start, progress } = setUp();
    save();
    world.now = DUE_AT;
    world.slept = true;
    world.result = BROKEN;
    const round = start();

    await round();
    expect(progress()?.last?.outcome).toBe("interrupted");
    await round();
    await round();

    expect(calls).toHaveLength(2);
    expect(progress()?.last?.outcome).toBe("interrupted");
  });

  test("is not told apart from sleep by an exception", async () => {
    const { world, save, start, progress } = setUp();
    save();
    world.now = DUE_AT;
    world.slept = true;
    world.result = () => {
      throw new Error("SECRET");
    };

    await start()();

    expect(progress()?.last?.outcome).toBe("interrupted");
  });

  test("starts over when the Mac slept while the failure was confirmed", async () => {
    const { world, calls, save, start, progress } = setUp();
    save();
    world.now = DUE_AT;
    world.result = () => {
      world.slept = calls.length === 2;
      return BROKEN;
    };
    const round = start();

    await round();
    expect(progress()?.last?.outcome).toBe("interrupted");

    await round();
    expect(calls).toHaveLength(4);
    expect(progress()?.last?.outcome).toBe("item_added");
  });

  test("keeps a success although the Mac slept", async () => {
    const { world, calls, save, start, progress } = setUp();
    save();
    world.now = DUE_AT;
    world.slept = true;
    const round = start();

    await round();
    await round();

    expect(calls).toHaveLength(1);
    expect(progress()?.last?.outcome).toBe("passed");
  });

  test("leaves the round to the next start when the server stops, which cleans up and runs it again", async () => {
    const { world, calls, events, save, start, progress, rounds } = setUp();
    save();
    world.now = DUE_AT;
    const stop = new AbortController();
    world.during = () => stop.abort();

    await start()(stop.signal);

    // 止めた後は、何も書かず、何も消さない。
    expect(progress()).toMatchObject({ activity: "running", last: null });
    expect(events.some((event) => event.startsWith("remove"))).toBe(false);

    world.during = () => {
      // 片付けは、流し直す前に終わっている。
      expect(events).toContain("folder run-1");
    };
    await start()();

    expect(calls).toHaveLength(2);
    expect(progress()?.last?.outcome).toBe("passed");
    expect(rounds.listAttempts()).toEqual([]);
  });

  test("does not run again after the user switched it off", async () => {
    const { world, calls, save, start } = setUp();
    save();
    world.now = DUE_AT;
    const stop = new AbortController();
    world.during = () => stop.abort();
    await start()(stop.signal);
    save({ enabled: false });

    await start()();

    expect(calls).toHaveLength(1);
  });

  test.each(["checkRepository", "setup"])(
    "writes nothing when the server stops during the %s",
    async (step) => {
      const { world, events, save, start, progress } = setUp();
      save();
      world.now = DUE_AT;
      world.read = configOf("bun audit", ["bun install"]);
      const stop = new AbortController();
      if (step === "setup") {
        world.during = () => {
          stop.abort();
          throw new Error("stopped");
        };
      } else {
        Object.defineProperty(world, "checked", {
          get: () => {
            stop.abort();
            return undefined;
          },
        });
      }

      await start()(stop.signal);

      expect(progress()?.activity).toBe("running");
      expect(events.some((event) => event.startsWith("remove"))).toBe(false);
    },
  );
});

describe("the cleaning up", () => {
  test("also removes a folder that git left locked", async () => {
    const { world, removeOptions, save, start } = setUp();
    save();
    world.now = DUE_AT;

    await start()();

    expect(removeOptions).toEqual([{ evenIfLocked: true }]);
  });

  test("is tried again on every round, and the check waits for it", async () => {
    const { world, calls, save, start, progress, rounds, errors } = setUp();
    save();
    world.now = DUE_AT;
    world.removeFails = true;
    const round = start();

    await round();
    rounds.request("c1", world.now);
    await round();

    expect(calls).toHaveLength(1);
    expect(progress()?.last?.outcome).toBe("passed");
    expect(errors).toHaveLength(2);

    world.removeFails = false;
    await round();

    expect(calls).toHaveLength(2);
    expect(rounds.listAttempts()).toEqual([]);
  });

  test("keeps an interrupted round interrupted when it fails, and runs it again afterwards", async () => {
    const { world, calls, save, start, progress } = setUp();
    save();
    world.now = DUE_AT;
    world.slept = true;
    world.result = BROKEN;
    world.removeFails = true;
    const round = start();

    await round();
    await round();
    expect(progress()?.last?.outcome).toBe("interrupted");
    expect(calls).toHaveLength(1);

    world.removeFails = false;
    world.slept = false;
    world.result = PASSED;
    await round();

    expect(calls).toHaveLength(2);
    expect(progress()?.last?.outcome).toBe("passed");
  });

  test.each<[string, (setup: ReturnType<typeof setUp>) => void]>([
    ["the setting", ({ settings }) => void settings.remove("p1", "c1")],
    [
      "the repository",
      ({ products }) => void products.removeRepository("p1", "r1", true),
    ],
  ])(
    "still happens after %s was removed during the command and the server stopped",
    async (_case, remove) => {
      const context = setUp();
      const { world, events, save, start, rounds } = context;
      save();
      world.now = DUE_AT;
      const stop = new AbortController();
      world.during = () => {
        remove(context);
        stop.abort();
      };
      await start()(stop.signal);
      expect(events.some((event) => event.startsWith("remove"))).toBe(false);

      await start()();

      expect(events.slice(-2)).toEqual([
        "remove acme/web /runs/run-1/worktree afk-check/run-1",
        "folder run-1",
      ]);
      expect(rounds.listAttempts()).toEqual([]);
    },
  );

  test("is tried again when it fails after the setting was removed", async () => {
    const { world, settings, save, start, rounds } = setUp();
    save();
    world.now = DUE_AT;
    world.removeFails = true;
    world.during = () => void settings.remove("p1", "c1");
    const round = start();
    await round();
    expect(rounds.listAttempts()).toHaveLength(1);

    world.removeFails = false;
    await round();

    expect(rounds.listAttempts()).toEqual([]);
  });

  test("leaves the rest to the next start when the server stops", async () => {
    const { world, save, start, rounds } = setUp();
    save();
    world.now = DUE_AT;
    world.removeFails = true;
    const round = start();
    await round();
    const stop = new AbortController();
    Object.defineProperty(world, "removeFails", {
      get: () => {
        stop.abort();
        return true;
      },
    });

    await round(stop.signal);

    expect(rounds.listAttempts()).toHaveLength(1);
  });
});

describe("the work item of a problem", () => {
  const VULNERABLE: Result = {
    kind: "exited",
    exitCode: 1,
    stdout: "hono  <4.9.7\n  high: Body limit middleware bypass\n",
    stderr: "1 vulnerability (1 high)\n",
  };
  const OTHER: Result = { ...VULNERABLE, stdout: "zod  <4.1.0\n" };

  function setUpProblem() {
    const context = setUp();
    const { world, save, start, progress } = context;
    save();
    world.now = DUE_AT;
    world.result = VULNERABLE;
    const run = start();
    // 次の予定の時刻まで進めて流し、結果の語を返す。
    const next = async (result?: Result) => {
      if (result !== undefined) world.result = result;
      world.now = progress()?.nextDueAt ?? world.now;
      await run();
      return progress()?.last?.outcome;
    };
    return { ...context, run, next };
  }

  test("is an improvement that waits for its start, and is told once", async () => {
    const { next, openItems, added, calls, logs } = setUpProblem();

    expect(await next()).toBe("item_added");

    expect(calls).toHaveLength(2);
    expect(openItems()).toHaveLength(1);
    expect(openItems()[0]).toMatchObject({
      title: "点検「audit」が見つけた問題を直す",
      kind: "chore",
      status: "todo",
      source: "scheduled_check",
      productId: "p1",
      repository: "acme/web",
      pattern: null,
      patternChosenBy: null,
    });
    const description = openItems()[0]?.description;
    for (const part of ["bun audit", "Fix it", "Body limit", "1 vulnerab"]) {
      expect(description).toContain(part);
    }
    expect(added.times).toBe(1);
    expect(logs).toEqual(["Scheduled check c1 finished: item_added"]);
  });

  test("is added with the name that the repository got meanwhile", async () => {
    const { world, next, openItems } = setUpProblem();
    world.scan = async () => {
      db.update(repositories).set({ fullName: "acme/renamed" }).run();
      return { kind: "clean" };
    };

    await next();

    expect(openItems()[0]?.repository).toBe("acme/renamed");
  });

  test("belongs to the check that failed, not to another one", async () => {
    const { world, products, save, run, openItems } = setUpProblem();
    products.add({
      id: "p2",
      name: "docs",
      createdAt: SAVED_AT,
      updatedAt: SAVED_AT,
    });
    products.addRepository({
      id: "r2",
      productId: "p2",
      fullName: "acme/docs",
      githubId: "R_2",
      createdAt: SAVED_AT,
    });
    save({
      id: "c2",
      productId: "p2",
      repositoryId: "r2",
      name: "links",
      approvedCommand: "bun links",
    });
    const { read } = world;
    if (read.kind !== "present") throw new Error("no config");
    const scheduledChecks = [
      { name: "audit", run: "bun audit", prompt: "Update them" },
      { name: "links", run: "bun links", prompt: "Mend the links" },
    ];
    world.read = { ...read, config: { ...read.config, scheduledChecks } };
    world.result = ({ command }) =>
      command === "bun links" ? VULNERABLE : PASSED;

    await run();

    expect(openItems()).toHaveLength(1);
    const [item] = openItems();
    expect(item).toMatchObject({ productId: "p2", repository: "acme/docs" });
    expect(item?.description).toContain("Mend the links");
    expect(item?.description).not.toContain("Update them");
  });

  test("is not added a second time while the first is open, by the time or by a request", async () => {
    const { world, rounds, run, next, openItems, calls, added, progress } =
      setUpProblem();
    await next();

    expect(await next(OTHER)).toBe("previous_open");
    rounds.request("c1", world.now);
    await run();

    expect(progress()?.last?.outcome).toBe("previous_open");
    expect(calls).toHaveLength(2);
    expect(openItems()).toHaveLength(1);
    expect(added.times).toBe(1);
    expect(rounds.listAttempts()).toEqual([]);
  });

  test("is not added a second time after the setting was deleted and made anew", async () => {
    const { settings, save, next, openItems, rounds, world, run } =
      setUpProblem();
    await next();
    settings.remove("p1", "c1");
    save({ id: "c9" });
    rounds.request("c9", world.now);

    await run();

    expect(rounds.listProgress("p1").get("c9")?.last?.outcome).toBe(
      "previous_open",
    );
    expect(openItems()).toHaveLength(1);
  });

  test("is not added for a problem that the user declined, even after another one, until the check passes", async () => {
    const { next, openItems, finishItems } = setUpProblem();
    await next();
    finishItems("canceled", "cancel");

    expect(await next()).toBe("same_as_declined");
    expect(await next(OTHER)).toBe("item_added");
    finishItems("done", "pr_merged");
    expect(await next(VULNERABLE)).toBe("same_as_declined");
    expect(openItems()).toEqual([]);

    expect(await next(PASSED)).toBe("passed");
    expect(await next(VULNERABLE)).toBe("item_added");
  });

  test("is not added for a problem whose item needed no change", async () => {
    const { next, finishItems } = setUpProblem();
    await next();
    finishItems("done", "no_change_needed");

    expect(await next()).toBe("same_as_declined");
  });

  test("is added again when the fix did not help", async () => {
    const { next, finishItems, added } = setUpProblem();
    await next();
    finishItems("done", "pr_merged");

    expect(await next()).toBe("item_added");
    expect(added.times).toBe(2);
  });

  test("still knows a declined problem after its item was purged", async () => {
    const { world, next, openItems, workItems } = setUpProblem();
    await next();
    const id = openItems()[0]?.id ?? "";
    workItems.markDeleted(id, world.now);
    expect(await next()).toBe("same_as_declined");

    workItems.purgeDeletedBefore(world.now.getTime(), world.now.getTime());

    expect(await next()).toBe("same_as_declined");
  });

  test.each(["found", "failed", "throws"] as const)(
    "leaves out the output when the scan ends with %s",
    async (scan) => {
      const { world, next, openItems, errors } = setUpProblem();
      world.scan = async () => {
        if (scan === "throws") throw new Error("no space");
        return scan === "found"
          ? { kind: "found", findings: [] }
          : { kind: "failed", detail: "Body limit" };
      };

      expect(await next()).toBe("item_added");

      const description = openItems()[0]?.description;
      expect(description).not.toContain("Body limit");
      expect(description).toContain("省いています");
      expect(description).toContain("bun audit");
      expect(description).toContain("Fix it");
      expect(errors).toHaveLength(scan === "throws" ? 1 : 0);
    },
  );

  test("scans both ends of a long output, apart from each other", async () => {
    const { world, next, openItems } = setUpProblem();
    const bodies: string[] = [];
    world.scan = async (body) => {
      bodies.push(body);
      return { kind: "clean" };
    };
    const stdout = `FIRST${"x".repeat(100_000)}LAST`;

    await next({ ...VULNERABLE, stdout, stderr: "" });

    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toStartWith("FIRST");
    expect(bodies[1]).toEndWith("LAST");
    expect(openItems()[0]?.description).toContain("LAST");
  });

  test.each<[string, (context: ReturnType<typeof setUpProblem>) => void]>([
    ["switched off", ({ save }) => save({ enabled: false })],
    ["removed", ({ settings }) => void settings.remove("p1", "c1")],
    [
      "approved with another command",
      ({ save }) => save({ approvedCommand: "other" }),
    ],
    [
      "removed with its product",
      ({ products, world }) => products.markDeleted("p1", world.now),
    ],
  ])(
    "is not added when the check was %s during the scan",
    async (_case, act) => {
      const context = setUpProblem();
      const { world, next, added, workItems, rounds } = context;
      world.scan = async () => {
        act(context);
        return { kind: "clean" };
      };

      await next();

      expect(workItems.listUnfinished()).toEqual([]);
      expect(added.times).toBe(0);
      expect(rounds.listAttempts()).toEqual([]);
    },
  );

  test("is left to the next start when the server stops during the scan", async () => {
    const { world, start, openItems, progress } = setUpProblem();
    const stop = new AbortController();
    world.scan = async () => {
      stop.abort();
      return { kind: "failed", detail: "aborted" };
    };

    await start()(stop.signal);
    expect(openItems()).toEqual([]);
    expect(progress()?.activity).toBe("running");

    world.scan = async () => ({ kind: "clean" });
    await start()();

    expect(openItems()).toHaveLength(1);
  });

  test("tells the user when it does not fit the rules of a work item", async () => {
    const { world, next, progress, openItems } = setUpProblem();
    const { read } = world;
    if (read.kind !== "present") throw new Error("no config");
    // 設定のファイルの検査は通らない長さ。
    const prompt = "x".repeat(20_000);
    const scheduledChecks = [{ name: "audit", run: "bun audit", prompt }];
    world.read = { ...read, config: { ...read.config, scheduledChecks } };

    await next();

    expect(progress()?.last).toMatchObject({
      outcome: "cannot_run",
      reason: "internal_error",
    });
    expect(openItems()).toEqual([]);
  });

  test("does not forget the declined problem for a success of a check that was switched off meanwhile", async () => {
    const { world, save, next, finishItems, progress, run, rounds } =
      setUpProblem();
    await next();
    finishItems("canceled", "cancel");
    world.during = () => save({ enabled: false });
    await next(PASSED);

    world.during = () => {};
    save();
    rounds.request("c1", world.now);
    world.result = VULNERABLE;
    await run();

    expect(progress()?.last?.outcome).toBe("same_as_declined");
  });

  test.each([
    ["passes", PASSED, "passed", 0],
    ["fails", VULNERABLE, "item_added", 1],
  ] as const)(
    "follows the result when it %s after the network came back",
    async (_case, result, outcome, items) => {
      const { world, next, openItems } = setUpProblem();
      world.online = false;
      expect(await next()).toBe("unverified");
      expect(await next()).toBe("unverified");
      expect(openItems()).toEqual([]);

      world.online = true;
      expect(await next(result)).toBe(outcome);
      expect(openItems()).toHaveLength(items);
    },
  );
});

describe("a check of a repository that needs the confinement", () => {
  test("runs the setup and the command in it", async () => {
    const { world, confined, events, save, start } = setUp();
    save();
    world.read = configOf("bun audit", ["bun install"], ["confinement"]);
    world.now = DUE_AT;

    await start()();

    expect([confined, events.slice(2, 4)]).toEqual([
      [PATHS, PATHS],
      [
        `create acme/web /runs/run-1/worktree afk-check/run-1 ${SHA}`,
        "confine run-1 acme/web",
      ],
    ]);
  });

  // 点検は VM を使わないので、VM に閉じ込められることもない。
  test("runs in it even when the repository also needs Docker", async () => {
    const { world, confined, save, start } = setUp();
    save();
    world.read = configOf("bun audit", [], ["docker", "confinement"]);
    world.now = DUE_AT;

    await start()();

    expect(confined).toEqual([PATHS]);
  });

  test("runs outside when the repository does not ask for it", async () => {
    const { world, confined, events, save, start } = setUp();
    save();
    world.now = DUE_AT;

    await start()();

    expect([
      confined,
      events.filter((event) => event.startsWith("confine")),
    ]).toEqual([[null], []]);
  });

  test("runs nothing when the confinement does not work", async () => {
    const { world, calls, logs, save, start, progress } = setUp();
    save();
    world.read = configOf("bun audit", ["bun install"], ["confinement"]);
    world.confinement = { ok: false, detail: "not effective" };
    world.now = DUE_AT;

    await start()();

    expect([calls, progress()?.last, logs]).toMatchObject([
      [],
      { outcome: "cannot_run", reason: "confinement_failed" },
      [
        "The confinement of scheduled check c1 does not work: not effective",
        "Scheduled check c1 finished: cannot_run",
      ],
    ]);
  });
});
