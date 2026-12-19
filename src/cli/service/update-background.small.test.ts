import { describe, expect, test } from "bun:test";

import type { ServiceHost } from "@/cli/service/host";
import { readInstalled } from "@/cli/service/plist";
import { refusalOf, rejection } from "@/cli/service/rejection.test-support";
import {
  fakeHost,
  fakeSay,
  HOME,
  installedPlist,
  ROOT,
  UNIT,
} from "@/cli/service/service.test-support";
import {
  CAFFEINATE,
  startBackgroundUpdate,
} from "@/cli/service/update-background";

// `afkctl update --background`。更新の job を登録して、すぐ返ること。

const LOGS = `${HOME}/Library/Logs/afk-factory`;
const JOB_PLIST = `${LOGS}/update.plist`;
const JOB_LOG = `${LOGS}/update.log`;
const JOB_LOCK_DB = `${LOGS}/update.lock.db`;
const SERVICE_LOCK_DB = `${LOGS}/service.lock.db`;
const REPORT = `${HOME}/.local/share/afk-factory/update.json`;
const SERVICE_PID = 4242;

type HostOptions = Parameters<typeof fakeHost>[0];

// サービスは入っていて、動いている。`plist` は、入っている定義の本文。
function launch(
  options: HostOptions = {},
  flags: { serverPid?: number } = {},
  extra: {
    /** 入っている定義の本文。null なら、サービスは入っていない。 */
    plist?: string | null;
    wrap?: (host: ServiceHost) => ServiceHost;
  } = {},
) {
  const fake = fakeHost({
    launchd: { loaded: true, running: true, pid: SERVICE_PID },
    ...options,
    texts: {
      ...(extra.plist === null
        ? {}
        : { [UNIT]: extra.plist ?? installedPlist() }),
      ...options.texts,
    },
  });
  const said = fakeSay();
  const host = extra.wrap === undefined ? fake.host : extra.wrap(fake.host);
  const result = startBackgroundUpdate(
    { host, say: said.say },
    { serverPid: flags.serverPid },
  );
  return { ...fake, ...said, result };
}

function jobText(run: ReturnType<typeof launch>): string {
  return run.memory.texts.get(JOB_PLIST) ?? "";
}

describe("registering the job", () => {
  test("looks at the label of the job and bootstraps its plist", async () => {
    const run = launch();
    await run.result;

    expect(run.launchd.jobCalls).toEqual([
      "print gui/501/afk-factory.update",
      `bootstrap gui/501 ${JOB_PLIST}`,
    ]);
  });

  test("does not touch the service", async () => {
    const run = launch();
    await run.result;

    expect(run.launchd.calls).toEqual([]);
  });

  test("does not ask the server, fetch, or run a tool", async () => {
    const run = launch();
    await run.result;

    expect([run.probes, run.holdRequests, run.toolCalls]).toEqual([[], [], []]);
  });

  test("tells that the update began, where the log and the record are, and how to look", async () => {
    const run = launch();
    await run.result;

    expect(run.out).toEqual([
      "更新を、裏で始めました。",
      `  ログ: ${JOB_LOG}`,
      `  記録: ${REPORT}`,
      "経過は afkctl service status で見られます。",
    ]);
  });

  test("starts the update of the checkout of the service under caffeinate", async () => {
    const run = launch();
    await run.result;

    expect(readInstalled(jobText(run))).toMatchObject({
      label: "afk-factory.update",
      programArguments: [
        CAFFEINATE,
        "-i",
        `${ROOT}/bin/afkctl`,
        "update",
        "--report",
        REPORT,
      ],
      workingDirectory: ROOT,
      logPath: JOB_LOG,
    });
  });

  test("puts the default report in the data folder of the service", async () => {
    const run = launch(
      {},
      {},
      {
        plist: installedPlist({
          DATABASE_PATH: "/data/x/a.db",
          AFK_FACTORY_DATA_DIR: "/data/x",
        }),
      },
    );
    await run.result;

    expect(readInstalled(jobText(run))?.programArguments.at(-1)).toBe(
      "/data/x/update.json",
    );
  });

  test("writes the plist readable by the owner only", async () => {
    const run = launch();
    await run.result;

    expect(run.memory.modes.get(JOB_PLIST)).toBe(0o600);
  });

  test("never writes a plist in LaunchAgents, where the next login would start it", async () => {
    const run = launch();
    await run.result;

    expect(
      run.memory.log.filter(
        (entry) => entry.startsWith("write ") && entry.includes("LaunchAgents"),
      ),
    ).toEqual([]);
  });

  test("runs the job once: RunAtLoad without KeepAlive", async () => {
    const run = launch();
    await run.result;

    expect([
      jobText(run).includes("<key>RunAtLoad</key>"),
      jobText(run).includes("KeepAlive"),
    ]).toEqual([true, false]);
  });

  test("does nothing after the bootstrap, so that the job is the only thing that goes on", async () => {
    const run = launch();
    await run.result;

    expect(run.events.slice(run.events.indexOf("job bootstrap") + 1)).toEqual(
      [],
    );
  });

  test("moves the previous log of the job aside before it starts", async () => {
    const run = launch({ texts: { [JOB_LOG]: "old output\n" } });
    await run.result;

    expect([
      run.memory.texts.get(`${JOB_LOG}.1`),
      run.events.indexOf("rotate") < run.events.indexOf("job bootstrap"),
    ]).toEqual(["old output\n", true]);
  });

  test("does not move a log that is not there", async () => {
    const run = launch();
    await run.result;

    expect(run.events).not.toContain("rotate");
  });

  test("takes away the previous record before it starts, so that no old end is read as this one", async () => {
    const run = launch({ texts: { [REPORT]: "{}" } });
    await run.result;

    expect([
      run.memory.texts.has(REPORT),
      run.events.indexOf("remove") < run.events.indexOf("job bootstrap"),
    ]).toEqual([false, true]);
  });

  test("writes no record itself, so that none looks like a running update", async () => {
    const run = launch();
    await run.result;

    expect(run.memory.log).not.toContain(`write ${REPORT}`);
  });

  test("holds the lock of the job and lets it go, but never the lock of the service", async () => {
    const run = launch();
    await run.result;

    expect(
      run.memory.lockLog.filter((entry) => entry.includes("lock ")),
    ).toEqual([`lock ${JOB_LOCK_DB}`, `unlock ${JOB_LOCK_DB}`]);
  });
});

describe("the environment of the job", () => {
  const SECRET_PLIST = installedPlist({
    LANG: "ja_JP.UTF-8",
    XDG_DATA_HOME: "/Users/example/data",
    XDG_CONFIG_HOME: "/Users/example/config",
    GH_CONFIG_DIR: "/Users/example/gh",
    DATABASE_PATH: "/Users/example/afk.db",
    AFK_FACTORY_DATA_DIR: "/Users/example/afk",
    PORT: "23999",
    GH_TOKEN: "secret-token-value",
    GITHUB_TOKEN: "secret-token-value",
    ANTHROPIC_API_KEY: "secret-key-value",
  });

  test("carries the path, the language and the places that the service carries", async () => {
    const run = launch({}, {}, { plist: SECRET_PLIST });
    await run.result;

    expect(readInstalled(jobText(run))?.environment).toEqual({
      PATH: "/Users/example/bin:/usr/bin:/bin",
      LANG: "ja_JP.UTF-8",
      XDG_DATA_HOME: "/Users/example/data",
      XDG_CONFIG_HOME: "/Users/example/config",
      GH_CONFIG_DIR: "/Users/example/gh",
    });
  });

  test("never writes a secret, even when the definition holds one", async () => {
    const run = launch({}, {}, { plist: SECRET_PLIST });
    await run.result;

    expect(jobText(run)).not.toMatch(/secret|TOKEN|API_KEY/);
  });

  test.each(["NODE_ENV", "PORT", "DATABASE_PATH", "AFK_FACTORY_DATA_DIR"])(
    "does not carry %s",
    async (name) => {
      const run = launch({}, {}, { plist: SECRET_PLIST });
      await run.result;

      expect(jobText(run)).not.toContain(`<key>${name}</key>`);
    },
  );
});

describe("a checkout with a strange path", () => {
  const ODD_ROOT = "/Users/example/My Tools/a&b <repo>";

  test("writes a plist that reads back as the same arguments", async () => {
    const run = launch(
      { extraExecutables: [`${ODD_ROOT}/bin/afkctl`] },
      {},
      {
        plist: installedPlist(
          { XDG_DATA_HOME: "/Users/example/a & b/<data>" },
          ODD_ROOT,
        ),
      },
    );
    await run.result;

    expect(readInstalled(jobText(run))).toMatchObject({
      programArguments: [
        CAFFEINATE,
        "-i",
        `${ODD_ROOT}/bin/afkctl`,
        "update",
        "--report",
        "/Users/example/a & b/<data>/afk-factory/update.json",
      ],
      workingDirectory: ODD_ROOT,
    });
  });

  test("refuses a report path that XML cannot carry, and writes nothing", async () => {
    // 記録のパスは、ホームから求める。ホームに、書けない文字があるとする。
    const run = launch(
      {},
      {},
      { wrap: (host) => ({ ...host, home: "/Users/bad\u0001" }) },
    );

    expect([
      (await refusalOf(run.result)).message,
      run.memory.texts.has(JOB_PLIST),
    ]).toEqual([
      "更新の job の定義に書けない文字が、パスに含まれています。",
      false,
    ]);
  });
});

describe("refusing before anything is written", () => {
  function untouched(run: ReturnType<typeof launch>) {
    return [
      run.launchd.jobCalls,
      run.memory.texts.has(JOB_PLIST),
      run.toolCalls,
    ];
  }

  test("refuses a pid that is not the server of the service, and touches nothing", async () => {
    const run = launch({}, { serverPid: 9999 });
    const refusal = await refusalOf(run.result);

    expect([refusal.message, untouched(run)]).toEqual([
      "pid 9999 は、サービスのサーバーではありません。",
      [[], false, []],
    ]);
  });

  test("refuses when the service is not loaded", async () => {
    const run = launch(
      { launchd: { loaded: false } },
      { serverPid: SERVICE_PID },
    );

    expect((await refusalOf(run.result)).message).toContain(
      "サービスのサーバーではありません",
    );
  });

  test("goes on when the pid is the server of the service", async () => {
    const run = launch({}, { serverPid: SERVICE_PID });
    await run.result;

    expect(run.launchd.state.loaded).toBe(true);
  });

  test("refuses when the service is not installed", async () => {
    const run = launch({}, {}, { plist: null });

    expect((await refusalOf(run.result)).message).toBe(
      "サービスは、入っていません。",
    );
  });

  test("refuses when caffeinate is missing", async () => {
    const run = launch({ noCaffeinate: true });

    expect([(await refusalOf(run.result)).message, untouched(run)]).toEqual([
      `${CAFFEINATE} を実行できません。`,
      [[], false, []],
    ]);
  });

  test("refuses when the checkout of the service has no afkctl", async () => {
    const run = launch(
      { extraExecutables: [] },
      {},
      {
        plist: installedPlist({}, "/Users/example/elsewhere"),
      },
    );

    expect((await refusalOf(run.result)).message).toBe(
      "/Users/example/elsewhere/bin/afkctl を実行できません。",
    );
  });

  test("refuses to run as root", async () => {
    const run = launch({ uid: 0 });

    expect((await refusalOf(run.result)).message).toContain("root");
  });

  test("refuses off macOS", async () => {
    const run = launch({ supported: false });

    expect((await refusalOf(run.result)).message).toContain("macOS");
  });
});

describe("a job that is already there", () => {
  test("does not stop a job that is running", async () => {
    const run = launch({ job: { loaded: true, state: "running" } });
    await refusalOf(run.result);

    expect(run.launchd.job.bootouts).toEqual([]);
  });

  test("refuses a job that is running, with its pid", async () => {
    const run = launch({ job: { loaded: true, state: "running", pid: 777 } });

    expect((await refusalOf(run.result)).message).toBe(
      "更新は、すでに動いています。（pid 777）",
    );
  });

  test("changes nothing when it refuses a running job", async () => {
    const run = launch({
      job: { loaded: true, state: "running" },
      texts: { [REPORT]: "{}", [JOB_LOG]: "log" },
    });
    await refusalOf(run.result);

    expect([
      run.launchd.jobCalls,
      run.memory.texts.get(REPORT),
      run.memory.texts.get(JOB_LOG),
      run.memory.texts.has(JOB_PLIST),
    ]).toEqual([["print gui/501/afk-factory.update"], "{}", "log", false]);
  });

  test("does not stop a job that has not started yet, which it cannot tell from a finished one", async () => {
    const run = launch({
      job: { loaded: true, state: "spawn scheduled", runs: 0 },
    });
    await refusalOf(run.result);

    expect(run.launchd.job.bootouts).toEqual([]);
  });

  test("tells how to boot the registration out by hand when it cannot tell whether the job runs", async () => {
    const run = launch({
      job: { loaded: true, state: "spawn scheduled", runs: 0 },
    });

    expect((await refusalOf(run.result)).hint).toContain(
      "  launchctl bootout gui/501/afk-factory.update",
    );
  });

  test("does not tell how to boot out a job that is running", async () => {
    const run = launch({ job: { loaded: true, state: "running" } });

    expect((await refusalOf(run.result)).hint).not.toContain("bootout");
  });

  test("says that it cannot tell whether the job runs", async () => {
    const run = launch({
      job: { loaded: true, state: "spawn scheduled", runs: 0 },
    });

    expect((await refusalOf(run.result)).hint).toContain(
      "始まるところか、状態を読めません",
    );
  });

  test("boots out a job that finished, waits until it is gone, and registers again", async () => {
    const run = launch({
      job: { loaded: true, state: "not running", runs: 1, lastExit: "0" },
    });
    await run.result;

    expect(run.launchd.jobCalls).toEqual([
      "print gui/501/afk-factory.update",
      "bootout gui/501/afk-factory.update",
      "print gui/501/afk-factory.update",
      `bootstrap gui/501 ${JOB_PLIST}`,
    ]);
  });

  test("waits while the registration of a finished job is still there", async () => {
    const run = launch({
      job: {
        loaded: true,
        state: "not running",
        runs: 1,
        lastExit: "0",
        slowUnload: 3,
      },
    });
    await run.result;

    expect(run.launchd.job.bootstraps).toBe(1);
  });

  test("gives up when the registration of a finished job does not go away", async () => {
    const run = launch({
      job: {
        loaded: true,
        state: "not running",
        runs: 1,
        lastExit: "0",
        slowUnload: 100_000,
      },
    });

    expect((await refusalOf(run.result)).message).toBe(
      "終わった更新の登録が、消えませんでした。",
    );
  });

  test("writes no plist when the registration of a finished job does not go away", async () => {
    const run = launch({
      job: {
        loaded: true,
        state: "not running",
        runs: 1,
        lastExit: "0",
        slowUnload: 100_000,
      },
    });
    await refusalOf(run.result);

    expect(run.memory.texts.has(JOB_PLIST)).toBe(false);
  });

  test("overwrites the plist that a finished job left", async () => {
    const run = launch({
      job: { loaded: true, state: "not running", runs: 1, lastExit: "0" },
      texts: { [JOB_PLIST]: "old plist" },
    });
    await run.result;

    expect(jobText(run)).toContain("afk-factory.update");
  });

  test("starts a job when only an old plist is left and nothing is registered", async () => {
    const run = launch({ texts: { [JOB_PLIST]: "old plist" } });
    await run.result;

    expect(run.launchd.job.bootstraps).toBe(1);
  });
});

describe("two launches", () => {
  test("lets the second one find the first one running, and never stops it", async () => {
    const first = launch();
    await first.result;
    const second = startBackgroundUpdate(
      { host: first.host, say: fakeSay().say },
      { serverPid: undefined },
    );
    await refusalOf(second);

    expect([first.launchd.job.bootouts, first.launchd.job.bootstraps]).toEqual([
      [],
      1,
    ]);
  });

  test("refuses at once when another launch holds the lock of the job", async () => {
    const run = launch({ heldLocks: [JOB_LOCK_DB] });

    expect([
      (await refusalOf(run.result)).message,
      run.launchd.jobCalls,
    ]).toEqual(["ほかの afkctl が、更新の job を登録しているところです。", []]);
  });

  test("does not mind a lock of the service, which the update itself will take", async () => {
    const run = launch({ heldLocks: [SERVICE_LOCK_DB] });
    await run.result;

    expect(run.launchd.job.bootstraps).toBe(1);
  });

  test("lets go of the lock of the job when it refuses", async () => {
    const run = launch({ job: { loaded: true, state: "running" } });
    await refusalOf(run.result);

    expect(run.memory.lockLog).toContain(`unlock ${JOB_LOCK_DB}`);
  });
});

describe("a race between the look and the registration", () => {
  test("does not stop the update that a rival registered in between", async () => {
    const run = launch({ job: { rivalRegistersFirst: true } });
    await refusalOf(run.result);

    expect(run.launchd.job.bootouts).toEqual([]);
  });

  test("tells that the update is already running", async () => {
    const run = launch({ job: { rivalRegistersFirst: true } });

    expect((await refusalOf(run.result)).message).toBe(
      "更新は、すでに動いています。（pid 5151）",
    );
  });

  test("takes its own plist away, because it did not start", async () => {
    const run = launch({ job: { rivalRegistersFirst: true } });
    await refusalOf(run.result);

    expect(run.memory.texts.has(JOB_PLIST)).toBe(false);
  });
});

describe("a registration that fails", () => {
  const BROKEN = {
    failJob: { bootstrap: { code: 1, stdout: "", stderr: "launchd is busy" } },
  } as const;

  test("fails with what launchctl said", async () => {
    const run = launch(BROKEN);

    expect((await refusalOf(run.result)).message).toContain("launchd is busy");
  });

  test("leaves no plist", async () => {
    const run = launch(BROKEN);
    await refusalOf(run.result);

    expect(run.memory.texts.has(JOB_PLIST)).toBe(false);
  });

  test("leaves no record that looks like a running update", async () => {
    const run = launch({ ...BROKEN, texts: { [REPORT]: "{}" } });
    await refusalOf(run.result);

    expect(run.memory.texts.has(REPORT)).toBe(false);
  });

  test("still fails with what launchctl said when the plist cannot be taken away", async () => {
    const run = launch(
      BROKEN,
      {},
      {
        wrap: (host) => ({
          ...host,
          files: {
            ...host.files,
            remove: async (path) => {
              if (path === JOB_PLIST) throw new Error("read-only");
              await host.files.remove(path);
            },
          },
        }),
      },
    );

    expect((await refusalOf(run.result)).message).toContain("launchd is busy");
  });

  test("tells nothing about a start that did not happen", async () => {
    const run = launch(BROKEN);
    await refusalOf(run.result);

    expect(run.out).toEqual([]);
  });

  test("leaves no plist and no start when the log cannot be moved aside", async () => {
    const run = launch(
      { texts: { [JOB_LOG]: "old" } },
      {},
      {
        wrap: (host) => ({
          ...host,
          files: {
            ...host.files,
            rename: async () => {
              throw new Error("busy");
            },
          },
        }),
      },
    );
    await rejection(run.result);

    expect([
      run.memory.texts.has(JOB_PLIST),
      run.launchd.job.bootstraps,
    ]).toEqual([false, 0]);
  });
});
