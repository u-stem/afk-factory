import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { RepositoryCheckOutcome } from "@/server/application/check-repository";
import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import type { ScheduledCommandRunner } from "@/server/application/ports/scheduled-command-runner";
import { createRepositoryConfigs } from "@/server/application/repository-configs";
import { createRunScheduledChecks } from "@/server/application/run-scheduled-checks";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { repositories } from "@/server/infrastructure/db/schema";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteScheduledCheckRoundStore } from "@/server/infrastructure/db/sqlite-scheduled-check-round-store";
import { createSqliteScheduledCheckStore } from "@/server/infrastructure/db/sqlite-scheduled-check-store";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

// 流した様子は行に残り、次の回とサーバーの次の起動が読むので、本物の保存先で確かめる。
// git、GitHub、コマンドは偽物にする。本物の git との組み合わせは、scheduled-check-worktree.chain.medium.test.ts が確かめる。

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
// 毎日 9:00 の確認の、前の日の設定。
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

function configOf(run: string, setup: readonly string[] = []): RepoConfigRead {
  return {
    kind: "present",
    config: {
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
  /** コマンドが動いている間に起きること。 */
  during: (command: string) => void;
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
    during: () => {},
  };
  const calls: Call[] = [];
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
      commands: {
        run: async (_cwd, command, { passGhLogin, timeoutMs }) => {
          const call = { command, passGhLogin };
          calls.push(call);
          timeouts.push(timeoutMs);
          world.during(command);
          return typeof world.result === "function"
            ? world.result(call)
            : world.result;
        },
      },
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
      log: (message) => logs.push(message),
      onError: (error) => errors.push(error),
    });
    return (signal = new AbortController().signal) => run(signal);
  };
  const progress = () => rounds.listProgress("p1").get("c1");
  const block = () => rounds.listActive()[0]?.block;
  return {
    world,
    calls,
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
      last: { finishedAt: DUE_AT, outcome: "passed" },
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
      last: { finishedAt: SAVED_AT, outcome: "passed" },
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

  test.each<[string, (world: World) => void]>([
    [
      "the repository may not be used",
      (world) => {
        world.checked = { kind: "denied", reason: "archived" };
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
    [
      "the folder could not be made",
      (world) => {
        world.created = false;
      },
    ],
  ])("fails without running the command when %s", async (_case, arrange) => {
    const { world, calls, save, start, progress, block } = setUp();
    save();
    world.now = DUE_AT;
    arrange(world);

    await start()();

    expect(calls).toEqual([]);
    expect(progress()?.last?.outcome).toBe("failed");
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

describe("a check that fails", () => {
  test.each<[string, Result]>([
    ["exits with an error", BROKEN],
    ["does not finish in time", { kind: "timed_out" }],
    ["cannot start", { kind: "not_started" }],
  ])("is recorded once when the command %s", async (_case, result) => {
    const { world, calls, save, start, progress, logs } = setUp();
    save();
    world.now = DUE_AT;
    world.result = result;
    const round = start();

    await round();
    await round();

    expect(calls).toHaveLength(1);
    expect(progress()?.last?.outcome).toBe("failed");
    expect(logs).toEqual(["Scheduled check c1 finished: failed"]);
  });

  test("does not run the command after a setup that fails", async () => {
    const { world, calls, save, start, progress } = setUp();
    save();
    world.now = DUE_AT;
    world.read = configOf("bun audit", ["bun install", "bun gen"]);
    world.result = BROKEN;

    await start()();

    expect(calls.map(({ command }) => command)).toEqual(["bun install"]);
    expect(progress()?.last?.outcome).toBe("failed");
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
    expect(progress()?.last?.outcome).toBe("failed");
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

    expect(progress()?.last?.outcome).toBe("failed");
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
