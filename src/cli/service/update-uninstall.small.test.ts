import { describe, expect, test } from "bun:test";

import { refusalOf } from "@/cli/service/rejection.test-support";
import { uninstallService } from "@/cli/service/service";
import {
  fakeHost,
  fakeSay,
  HOME,
  installedPlist,
  UNIT,
} from "@/cli/service/service.test-support";

// `afktory service uninstall` が、更新の job の残りを、どう扱うか。

const LOGS = `${HOME}/Library/Logs/afk-factory`;
const JOB_PLIST = `${LOGS}/update.plist`;
const JOB_LOG = `${LOGS}/update.log`;
const JOB_LOCK_DB = `${LOGS}/update.lock.db`;
const SERVICE_LOCK_DB = `${LOGS}/service.lock.db`;
const REPORT = `${HOME}/.local/share/afk-factory/update.json`;
const SERVICE_TARGET = "gui/501/afk-factory.server";
const JOB_TARGET = "gui/501/afk-factory.update";

const FINISHED = {
  loaded: true,
  state: "not running",
  runs: 1,
  lastExit: "0",
} as const;
const IDLE = {
  kind: "factory",
  running: false,
  inFlight: false,
  tag: undefined,
  commit: undefined,
} as const;

function uninstall(options: Parameters<typeof fakeHost>[0] = {}) {
  const fake = fakeHost({
    launchd: { loaded: true, running: true },
    server: IDLE,
    ...options,
    texts: { [UNIT]: installedPlist(), ...options.texts },
  });
  const said = fakeSay();
  const result = uninstallService(
    { host: fake.host, say: said.say },
    { now: false },
  );
  return { ...fake, ...said, result };
}

function untouched(run: ReturnType<typeof uninstall>) {
  return [
    run.launchd.calls.some((call) => call.startsWith("bootout")),
    run.memory.texts.has(UNIT),
  ];
}

describe("an update that is running", () => {
  test("refuses to remove the service", async () => {
    const run = uninstall({ job: { loaded: true, state: "running", pid: 77 } });

    expect((await refusalOf(run.result)).message).toBe(
      "更新が動いているので、サービスを外せません。（pid 77）",
    );
  });

  test("changes nothing, neither the service nor the job", async () => {
    const run = uninstall({
      job: { loaded: true, state: "running" },
      texts: { [JOB_PLIST]: "plist" },
    });
    await refusalOf(run.result);

    expect([
      ...untouched(run),
      run.launchd.job.bootouts,
      run.memory.texts.has(JOB_PLIST),
    ]).toEqual([false, true, [], true]);
  });

  test("refuses a job that may be about to run", async () => {
    const run = uninstall({
      job: { loaded: true, state: "spawn scheduled", runs: 0 },
    });
    await refusalOf(run.result);

    expect([...untouched(run), run.launchd.job.bootouts]).toEqual([
      false,
      true,
      [],
    ]);
  });

  test("tells how to boot the registration out by hand when it cannot tell", async () => {
    const run = uninstall({
      job: { loaded: true, state: "spawn scheduled", runs: 0 },
    });

    expect((await refusalOf(run.result)).hint).toContain(
      "  launchctl bootout gui/501/afk-factory.update",
    );
  });

  test("refuses by the lock of the service, which the running update holds", async () => {
    const run = uninstall({
      job: { loaded: true, state: "running" },
      heldLocks: [SERVICE_LOCK_DB],
    });

    expect((await refusalOf(run.result)).message).toContain(
      "サービスを変えています",
    );
  });

  test("refuses while a launch holds the lock of the job", async () => {
    const run = uninstall({ heldLocks: [JOB_LOCK_DB] });
    await refusalOf(run.result);

    expect(untouched(run)).toEqual([false, true]);
  });
});

describe("an update that is over", () => {
  test("boots out the registration that it left, and the service", async () => {
    const run = uninstall({ job: FINISHED });
    await run.result;

    expect(run.launchd.jobCalls).toEqual([
      `print ${JOB_TARGET}`,
      `bootout ${JOB_TARGET}`,
      `print ${JOB_TARGET}`,
    ]);
  });

  test("still removes the service", async () => {
    const run = uninstall({ job: FINISHED });
    await run.result;

    expect(run.launchd.calls).toContain(`bootout ${SERVICE_TARGET}`);
  });

  test("deletes the plist of the job", async () => {
    const run = uninstall({
      job: FINISHED,
      texts: { [JOB_PLIST]: "plist" },
    });
    await run.result;

    expect(run.memory.texts.has(JOB_PLIST)).toBe(false);
  });

  test("tells that it cleaned up", async () => {
    const run = uninstall({ job: FINISHED });
    await run.result;

    expect(run.out).toEqual([
      "サービスを外しました。ログとデータは、残しています。",
      `  ログ: ${LOGS}/server.log`,
      "終わった更新の登録と定義を、片づけました。",
    ]);
  });

  test("keeps the log and the record of the update", async () => {
    const run = uninstall({
      job: FINISHED,
      texts: { [JOB_LOG]: "log", [REPORT]: "{}" },
    });
    await run.result;

    expect([
      run.memory.texts.get(JOB_LOG),
      run.memory.texts.get(REPORT),
    ]).toEqual(["log", "{}"]);
  });

  test("deletes the plist that a restart of the login left, when nothing is registered", async () => {
    const run = uninstall({ texts: { [JOB_PLIST]: "plist" } });
    await run.result;

    expect([run.memory.texts.has(JOB_PLIST), run.launchd.job.bootouts]).toEqual(
      [false, []],
    );
  });

  test("waits until the registration is gone", async () => {
    const run = uninstall({ job: { ...FINISHED, slowUnload: 3 } });
    await run.result;

    expect(run.launchd.calls).toContain(`bootout ${SERVICE_TARGET}`);
  });

  test("cleans up even when the service is not installed", async () => {
    const run = uninstall({
      job: FINISHED,
      launchd: { loaded: false },
      texts: { [JOB_PLIST]: "plist" },
    });
    run.memory.texts.delete(UNIT);
    await run.result;

    expect(run.out).toEqual([
      "サービスは、入っていません。",
      "終わった更新の登録と定義を、片づけました。",
    ]);
  });
});

describe("nothing of an update is left", () => {
  test("says only what it said before", async () => {
    const run = uninstall();
    await run.result;

    expect(run.out).toEqual([
      "サービスを外しました。ログとデータは、残しています。",
      `  ログ: ${LOGS}/server.log`,
    ]);
  });

  test("only looks at the job", async () => {
    const run = uninstall();
    await run.result;

    expect(run.launchd.jobCalls).toEqual([`print ${JOB_TARGET}`]);
  });

  test("holds the lock of the service and the lock of the job, and lets both go", async () => {
    const run = uninstall();
    await run.result;

    expect(
      run.memory.lockLog.filter((entry) => /^(un)?lock /.test(entry)),
    ).toEqual([
      `lock ${SERVICE_LOCK_DB}`,
      `lock ${JOB_LOCK_DB}`,
      `unlock ${JOB_LOCK_DB}`,
      `unlock ${SERVICE_LOCK_DB}`,
    ]);
  });
});
