import { describe, expect, test } from "bun:test";

import type { ServiceHost } from "@/cli/service/host";
import { serviceStatus, statusLines } from "@/cli/service/service";
import {
  fakeHost,
  HOME,
  installedPlist,
  ROOT,
  UNIT,
} from "@/cli/service/service.test-support";
import type { UpdateRecord } from "@/cli/service/update-record";

// `afkctl service status` が伝える、更新の状態。更新の job と記録の、組み合わせごとに確かめる。

const REPORT = `${HOME}/.local/share/afk-factory/update.json`;
const JOB_LOG = `${HOME}/Library/Logs/afk-factory/update.log`;
const OLD = "a".repeat(40);
const NEW = "b".repeat(40);
const JOB_PID = 5151;

const RUNNING = { loaded: true, state: "running", pid: JOB_PID } as const;
const FINISHED = {
  loaded: true,
  state: "not running",
  runs: 1,
  lastExit: "0",
} as const;

// 合図などで、終了コード 0 で終わらなかった job。
const KILLED = { ...FINISHED, lastExit: "9" } as const;

function record(overrides: Partial<UpdateRecord> = {}): string {
  const base: UpdateRecord = {
    format: 1,
    pid: JOB_PID,
    from: { tag: "v1.0.0", commit: OLD },
    to: { tag: "v1.1.0", commit: NEW },
    phase: "swap",
    outcome: null,
    message: null,
    startedAt: "2026-12-19T00:00:00.000Z",
    updatedAt: "2026-12-19T00:00:05.000Z",
  };
  return JSON.stringify({ ...base, ...overrides });
}

type HostOptions = Parameters<typeof fakeHost>[0];

// サービスが外れていて、サーバーが答えない。
const DOWN: HostOptions = {
  launchd: { loaded: false },
  server: { kind: "none" },
};

// サービスは動いていて、サーバーは `OLD` の版を名乗る。
function statusOf(options: HostOptions = {}, report?: string) {
  const fake = fakeHost({
    launchd: { loaded: true, running: true, pid: 4242 },
    server: {
      kind: "factory",
      running: false,
      inFlight: false,
      tag: "v1.0.0",
      commit: OLD.slice(0, 7),
    },
    ...options,
    texts: {
      [UNIT]: installedPlist(),
      ...(report === undefined ? {} : { [REPORT]: report }),
      ...options.texts,
    },
  });
  return { ...fake, report: serviceStatus(fake.host) };
}

async function updateOf(options: HostOptions = {}, report?: string) {
  return (await statusOf(options, report).report).update;
}

async function problemsOf(options: HostOptions = {}, report?: string) {
  return (await statusOf(options, report).report).problems;
}

describe("an update that is running", () => {
  test("reports the phase that the update wrote", async () => {
    expect(await updateOf({ job: RUNNING }, record())).toEqual({
      state: "running",
      phase: "swap",
    });
  });

  test("shows it in the table, with the phase", async () => {
    const lines = statusLines(
      await statusOf({ job: RUNNING }, record()).report,
    );

    expect(lines.join("\n")).toMatch(
      /更新\s+動いています（チェックアウトを進める）/,
    );
  });

  test("says that it has just begun when it wrote no record yet", async () => {
    expect(await updateOf({ job: RUNNING })).toEqual({
      state: "running",
      phase: null,
    });
  });

  test("does not take the record of an update with another pid for its own", async () => {
    expect(await updateOf({ job: RUNNING }, record({ pid: 9999 }))).toEqual({
      state: "running",
      phase: null,
    });
  });

  test("does not take the old end of another update for its own", async () => {
    expect(
      await updateOf(
        { job: RUNNING },
        record({ pid: 9999, outcome: "rolled-back", message: "old" }),
      ),
    ).toEqual({ state: "running", phase: null });
  });

  test("says that it has just begun in the table", async () => {
    const lines = statusLines(await statusOf({ job: RUNNING }).report);

    expect(lines.join("\n")).toContain("動いています（始まったところです）");
  });

  test("treats an update that has written its end, but not yet gone, as ended", async () => {
    expect(
      await updateOf(
        { job: RUNNING },
        record({ outcome: "updated", message: "done" }),
      ),
    ).toBeNull();
  });

  test("tells a failure that the update has written but not yet gone from", async () => {
    expect(
      (
        await updateOf(
          { job: RUNNING },
          record({ outcome: "rolled-back", message: "bun install failed" }),
        )
      )?.state,
    ).toBe("failed");
  });

  test("adds no problem while it runs", async () => {
    expect(await problemsOf({ job: RUNNING }, record())).toEqual([]);
  });

  test("only looks at the job, and never changes it", async () => {
    const run = statusOf({ job: RUNNING }, record());
    await run.report;

    expect(run.launchd.jobCalls).toEqual(["print gui/501/afk-factory.update"]);
  });
});

describe("a failed update that is over", () => {
  const ROLLED_BACK = record({
    outcome: "rolled-back",
    phase: "rollback",
    message: "更新に失敗しました: bun install が失敗しました。",
  });

  test("reports the failure with its reason", async () => {
    expect(await updateOf({ job: FINISHED }, ROLLED_BACK)).toEqual({
      state: "failed",
      outcome: "rolled-back",
      message: "更新に失敗しました: bun install が失敗しました。",
      updatedAt: "2026-12-19T00:00:05.000Z",
    });
  });

  test("tells the reason and the place of the log", async () => {
    expect(await problemsOf({ job: FINISHED }, ROLLED_BACK)).toEqual([
      `最後の更新: 元のバージョンに戻しました。更新に失敗しました: bun install が失敗しました。（ログ: ${JOB_LOG}）`,
    ]);
  });

  test.each([
    ["refused", "何も変えずに終了しました"],
    ["left-stopped", "サービスを止めたままにしました"],
    ["unconfirmed", "サービスの状態を確認できていません"],
  ] as const)("says what %s means", async (outcome, text) => {
    const problems = await problemsOf(
      { ...DOWN, job: FINISHED },
      record({ outcome, message: "x" }),
    );

    expect(problems.join("\n")).toContain(text);
  });

  test.each(["updated", "current"] as const)(
    "says nothing about an update that ended with %s",
    async (outcome) => {
      expect(
        await updateOf({ job: FINISHED }, record({ outcome, message: "x" })),
      ).toBeNull();
    },
  );

  test("says nothing once the version of the server is no longer the one it started from", async () => {
    expect(
      await updateOf(
        {
          job: FINISHED,
          server: {
            kind: "factory",
            running: false,
            inFlight: false,
            tag: "v1.1.0",
            commit: NEW.slice(0, 7),
          },
        },
        ROLLED_BACK,
      ),
    ).toBeNull();
  });

  test("still tells it while the server runs the version it started from", async () => {
    expect((await updateOf({ job: FINISHED }, ROLLED_BACK))?.state).toBe(
      "failed",
    );
  });

  test("still tells a service that was left stopped, which has no version to compare", async () => {
    expect(
      (
        await updateOf(
          {
            job: FINISHED,
            launchd: { loaded: false },
            server: { kind: "none" },
          },
          record({ outcome: "left-stopped", message: "x" }),
        )
      )?.state,
    ).toBe("failed");
  });

  test("still tells a failure of which the starting version is not known", async () => {
    expect(
      (
        await updateOf(
          { job: FINISHED },
          record({ outcome: "refused", from: null, to: null, message: "x" }),
        )
      )?.state,
    ).toBe("failed");
  });

  test("works when the registration of the job is gone, as after a login", async () => {
    expect((await updateOf({}, ROLLED_BACK))?.state).toBe("failed");
  });

  test("leaves out the reason when the record has none", async () => {
    expect(
      await problemsOf(
        { job: FINISHED },
        record({ outcome: "unconfirmed", message: null }),
      ),
    ).toEqual([
      `最後の更新: サービスの状態を確認できていません。（ログ: ${JOB_LOG}）`,
    ]);
  });
});

describe("a service that is up again", () => {
  test("does not say that an update stopped midway when the server answers", async () => {
    expect(
      await updateOf({ job: FINISHED }, record({ phase: "stop" })),
    ).toBeNull();
  });

  test("does not say that a job ended without a record when it ended with 0 and the server answers", async () => {
    expect(await updateOf({ job: FINISHED })).toBeNull();
  });

  test("still says that a job ended without a record when it ended with an error, as the afkctl does before it can write one", async () => {
    expect(await updateOf({ job: { ...FINISHED, lastExit: "1" } })).toEqual({
      state: "no-record",
      exit: "1",
    });
  });

  test("still says it when launchd does not print the exit code, which is not 0", async () => {
    expect(await updateOf({ job: { ...FINISHED, lastExit: "" } })).toEqual({
      state: "no-record",
      exit: null,
    });
  });

  test("says nothing when a job ended with an error but the record has an end that is not a failure", async () => {
    expect(
      await updateOf(
        { job: { ...FINISHED, lastExit: "1" } },
        record({ outcome: "updated", message: "x" }),
      ),
    ).toBeNull();
  });

  test("does not say that the service was left stopped when the server answers", async () => {
    expect(
      await updateOf(
        { job: FINISHED },
        record({ outcome: "left-stopped", message: "x" }),
      ),
    ).toBeNull();
  });

  test("still says it when the service is loaded but the server does not answer", async () => {
    expect(
      (
        await updateOf(
          { job: KILLED, server: { kind: "none" } },
          record({ phase: "stop" }),
        )
      )?.state,
    ).toBe("stopped-midway");
  });

  test("still says it when another server answers on the port of a service that is not loaded", async () => {
    expect(
      (
        await updateOf(
          { job: KILLED, launchd: { loaded: false } },
          record({ phase: "stop" }),
        )
      )?.state,
    ).toBe("stopped-midway");
  });

  test("still tells a failure that rolled back, however the server answers", async () => {
    expect(
      (
        await updateOf(
          { job: FINISHED },
          record({ outcome: "rolled-back", message: "x" }),
        )
      )?.state,
    ).toBe("failed");
  });
});

describe("an update that was cut off", () => {
  test("reports the phase when the job is over and the record has no end", async () => {
    expect(
      await updateOf({ ...DOWN, job: KILLED }, record({ phase: "tools" })),
    ).toEqual({
      state: "stopped-midway",
      phase: "tools",
      from: { tag: "v1.0.0", commit: OLD },
      updatedAt: "2026-12-19T00:00:05.000Z",
    });
  });

  test("reports it also when the registration of the job is gone", async () => {
    expect((await updateOf(DOWN, record()))?.state).toBe("stopped-midway");
  });

  test("tells where the way to mend it is, with the phase and the log", async () => {
    expect(
      await problemsOf({ ...DOWN, job: KILLED }, record({ phase: "stop" })),
    ).toEqual([
      `更新が、途中で止まりました（段階: サービスを外す）。サービスが外れたままのことがあります。ログ: ${JOB_LOG}`,
      `直し方は、${ROOT}/docs/reference/upgrading.md の「更新する側が止まったとき」にあります。`,
    ]);
  });

  test("does not take a pid that another process has taken for a running update", async () => {
    // 記録の pid を、別のプロセスが使っていても、launchd の job が動いていなければ、動いているとは言わない。
    expect(
      (await updateOf({ ...DOWN, job: KILLED }, record({ pid: process.pid })))
        ?.state,
    ).toBe("stopped-midway");
  });

  test("takes a clean exit with no end in the record for a record that could not be written", async () => {
    expect(
      await updateOf({ ...DOWN, job: FINISHED }, record({ phase: "verify" })),
    ).toEqual({ state: "no-record", exit: "0" });
  });

  test("does not look at the process of the pid at all", async () => {
    const run = statusOf(
      { ...DOWN, job: KILLED, alivePids: [JOB_PID] },
      record(),
    );

    expect((await run.report).update?.state).toBe("stopped-midway");
  });
});

describe("a job that ended without a record", () => {
  test("reports the exit code", async () => {
    expect(await updateOf({ ...DOWN, job: FINISHED })).toEqual({
      state: "no-record",
      exit: "0",
    });
  });

  test("says that the exit code is not known when launchd does not print one", async () => {
    expect(
      await problemsOf({ ...DOWN, job: { ...FINISHED, lastExit: "" } }),
    ).toEqual([
      `更新の job が、記録を書かずに終わりました（終了コード 不明）。ログ: ${JOB_LOG}`,
    ]);
  });

  test("tells it with the place of the log", async () => {
    expect(await problemsOf({ ...DOWN, job: FINISHED })).toEqual([
      `更新の job が、記録を書かずに終わりました（終了コード 0）。ログ: ${JOB_LOG}`,
    ]);
  });

  test("says that the exit code is not known when launchd does not tell it", async () => {
    const run = statusOf({
      ...DOWN,
      job: { ...FINISHED, lastExit: "(never exited)" },
    });
    const report = await run.report;

    expect(report.update).toEqual({
      state: "no-record",
      exit: "(never exited)",
    });
  });

  test("says nothing when there is no job and no record", async () => {
    expect(await updateOf(DOWN)).toBeNull();
  });

  test("treats a record of a format that it does not know as none", async () => {
    expect(
      await updateOf({ ...DOWN, job: FINISHED }, JSON.stringify({ format: 2 })),
    ).toEqual({ state: "no-record", exit: "0" });
  });

  test("treats a record that is not JSON as none", async () => {
    expect(await updateOf(DOWN, "{")).toBeNull();
  });
});

describe("a record that cannot be read", () => {
  test("does not fail the status, and tells it as no record", async () => {
    const fake = fakeHost({
      launchd: { loaded: true, running: true, pid: 4242 },
      job: FINISHED,
      texts: { [UNIT]: installedPlist() },
    });
    const host: ServiceHost = {
      ...fake.host,
      files: {
        ...fake.host.files,
        readText: async (path) => {
          if (path === REPORT) throw new Error("permission denied");
          return await fake.host.files.readText(path);
        },
      },
    };

    expect((await serviceStatus(host)).update).toEqual({
      state: "no-record",
      exit: "0",
    });
  });
});

describe("a job that cannot be read", () => {
  test("says so, when it is registered but is neither running nor finished", async () => {
    expect(
      await updateOf({
        job: { loaded: true, state: "spawn scheduled", runs: 0 },
      }),
    ).toEqual({ state: "unreadable" });
  });

  test("says so, when launchctl fails for the label of the job", async () => {
    const problems = await problemsOf({
      failJob: { print: { code: 1, stdout: "", stderr: "launchd is busy" } },
    });

    expect(problems).toEqual([
      `更新の job が、動いているのか、終わったのか、読めません。ログ: ${JOB_LOG}`,
    ]);
  });

  test("does not fail the whole status", async () => {
    const report = await statusOf({
      failJob: { print: { code: 1, stdout: "", stderr: "launchd is busy" } },
    }).report;

    expect(report.running).toBe(true);
  });
});

describe("status without the service", () => {
  test("does not look at the job when the service is not installed", async () => {
    const fake = fakeHost();
    await serviceStatus(fake.host);

    expect(fake.launchd.jobCalls).toEqual([]);
  });

  test("reports no update", async () => {
    const fake = fakeHost();

    expect((await serviceStatus(fake.host)).update).toBeNull();
  });

  test("always says where the log of the job is", async () => {
    const fake = fakeHost();

    expect((await serviceStatus(fake.host)).updateLog).toBe(JOB_LOG);
  });

  test("reads a record that is in another data folder", async () => {
    const run = statusOf(
      {
        texts: {
          [UNIT]: installedPlist({
            DATABASE_PATH: "/data/x/a.db",
            AFK_FACTORY_DATA_DIR: "/data/x",
          }),
          "/data/x/update.json": record({
            outcome: "refused",
            message: "no",
          }),
        },
        job: FINISHED,
      },
      undefined,
    );

    expect((await run.report).update?.state).toBe("failed");
  });

  test("takes no lock, as before", async () => {
    const run = statusOf({ job: FINISHED }, record());
    await run.report;

    expect(
      run.memory.lockLog.filter((entry) => entry.startsWith("lock")),
    ).toEqual([]);
  });
});
