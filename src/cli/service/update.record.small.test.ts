import { describe, expect, test } from "bun:test";

import type { ServiceHost } from "@/cli/service/host";
import { refusalOf } from "@/cli/service/rejection.test-support";
import { FACTORY_BUSY, fakeSay } from "@/cli/service/service.test-support";
import { updateService } from "@/cli/service/update";
import {
  parseUpdateRecord,
  type UpdateRecord,
} from "@/cli/service/update-record";
import {
  fakeUpdate,
  sha,
  short,
  type UpdateFakeOptions,
  WRONG_VERSION_AFTER_START,
} from "@/cli/service/update.test-support";

// `--report` を付けた更新が、経過と終わりの形を、記録に書くこと。

const REPORT = "/Users/example/.local/share/afk-factory/update.json";
const NO_ANSWER = { answerAfterStart: () => ({ kind: "none" as const }) };
const SIGNALS = ["SIGINT", "SIGHUP", "SIGTERM"] as const;

// 更新を動かして、記録に書かれた中身を、書かれた順に集める。
async function recorded(
  options: UpdateFakeOptions = {},
  report: string | null = REPORT,
) {
  const fake = fakeUpdate(options);
  const said = fakeSay();
  const writes: UpdateRecord[] = [];
  const host: ServiceHost = {
    ...fake.host,
    files: {
      ...fake.host.files,
      writeText: async (path, text, mode) => {
        if (path === REPORT) {
          const record = parseUpdateRecord(text);
          if (record !== undefined) writes.push(record);
        }
        await fake.host.files.writeText(path, text, mode);
      },
    },
  };
  const result = updateService(
    { host, say: said.say },
    { check: false, now: false, report: report ?? undefined },
  ).then(
    () => undefined,
    (error: unknown) => error,
  );
  const error = await result;
  return { fake, said, writes, error, last: writes.at(-1) };
}

describe("the record of a successful update", () => {
  test("goes through the phases in order", async () => {
    const run = await recorded();

    expect([...new Set(run.writes.map((record) => record.phase))]).toEqual([
      "fetch",
      "hold",
      "stop",
      "swap",
      "tools",
      "start",
      "verify",
    ]);
  });

  test("is not ended before the last write", async () => {
    const run = await recorded();

    expect(run.writes.slice(0, -1).map((record) => record.outcome)).toEqual(
      run.writes.slice(0, -1).map(() => null),
    );
  });

  test("ends with the outcome updated and the versions", async () => {
    const run = await recorded();

    expect(run.last).toMatchObject({
      outcome: "updated",
      message: `更新しました: v1.0.0 (${short(1)}) → v1.1.0 (${short(2)})`,
      from: { tag: "v1.0.0", commit: sha(1) },
      to: { tag: "v1.1.0", commit: sha(2) },
    });
  });

  test("names the process that updates", async () => {
    const run = await recorded();

    expect(run.last?.pid).toBe(4321);
  });

  test("ends with updated when the service was not loaded and is left stopped", async () => {
    const run = await recorded({ stopped: true });

    expect(run.last?.outcome).toBe("updated");
  });
});

describe("the record of an update that finds nothing to do", () => {
  test("ends with current when the checkout has the newest release", async () => {
    const run = await recorded({ head: 2 });

    expect(run.last).toMatchObject({
      outcome: "current",
      message: `最新です: v1.1.0 (${short(2)})`,
    });
  });

  test("ends with current when the checkout is ahead of the newest release", async () => {
    const run = await recorded({ head: 3, history: [1, 2, 3] });

    expect(run.last?.outcome).toBe("current");
  });

  test("ends with refused when there is no release", async () => {
    const run = await recorded({ tags: {} });

    expect(run.last).toMatchObject({
      outcome: "refused",
      phase: "fetch",
      message: "リリースのタグが見つかりません。",
    });
  });
});

describe("the record of a refusal before any change", () => {
  test("ends with refused when the checkout has changes", async () => {
    const run = await recorded({ dirty: true });

    expect(run.last).toMatchObject({ outcome: "refused", phase: "fetch" });
  });

  test("ends with refused when the fetch fails", async () => {
    const run = await recorded({ fetchFails: true });

    expect(run.last?.outcome).toBe("refused");
  });

  test("ends with refused in the phase of the hold when a run is in progress", async () => {
    const run = await recorded({ server: FACTORY_BUSY });

    expect(run.last).toMatchObject({
      outcome: "refused",
      phase: "hold",
      message: expect.stringContaining("実行が進行中です"),
    });
  });

  test("ends with refused when another operation holds the lock", async () => {
    const run = await recorded({ lockHeld: true });

    expect(run.last).toMatchObject({
      outcome: "refused",
      message: expect.stringContaining("サービスを変えています"),
    });
  });

  test("changes nothing but the record", async () => {
    const run = await recorded({ dirty: true });

    expect(
      run.fake.launchd.calls.filter((call) => call.startsWith("boot")),
    ).toEqual([]);
  });

  test("still throws the refusal that the person would have seen", async () => {
    const run = await recorded({ dirty: true });

    expect((await refusalOf(Promise.reject(run.error))).message).toContain(
      "コミットしていない変更",
    );
  });
});

describe("the record of a failure after the service was stopped", () => {
  test("ends with rolled-back when the checkout went back", async () => {
    const run = await recorded({ bunInstallFailsOn: [1] });

    expect(run.last).toMatchObject({
      outcome: "rolled-back",
      phase: "rollback",
      message: expect.stringContaining("更新に失敗しました"),
    });
  });

  test("passes through the phase of the rollback", async () => {
    const run = await recorded({ bunInstallFailsOn: [1] });

    expect(run.writes.map((record) => record.phase)).toContain("rollback");
  });

  test("ends with rolled-back when the new server answers with another version", async () => {
    const run = await recorded({
      answerAfterStart: ({ index, head }) => ({
        kind: "factory",
        running: false,
        inFlight: false,
        tag: index === 1 ? "v0.9.0" : "v1.0.0",
        commit: index === 1 ? "abcdef0" : head.slice(0, 7),
      }),
    });

    expect(run.last?.outcome).toBe("rolled-back");
  });

  test("ends with left-stopped when a migration may have started", async () => {
    const run = await recorded({
      ...WRONG_VERSION_AFTER_START,
      backupOnNewStart: true,
    });

    expect(run.last?.outcome).toBe("left-stopped");
  });

  test("ends with left-stopped when the rollback fails and the service is stopped", async () => {
    const run = await recorded({ bunInstallFailsOn: [1], rewindFails: true });

    expect(run.last?.outcome).toBe("left-stopped");
  });

  test("ends with unconfirmed when the service could not be stopped", async () => {
    const run = await recorded({
      ...WRONG_VERSION_AFTER_START,
      backupOnNewStart: true,
      fakeOptions: {
        fail: { disable: { code: 1, stdout: "", stderr: "busy" } },
      },
    });

    expect(run.last?.outcome).toBe("unconfirmed");
  });

  test("ends with unconfirmed when the new server is still starting", async () => {
    const run = await recorded({ ...NO_ANSWER, backupOnNewStart: true });

    expect(run.last).toMatchObject({ outcome: "unconfirmed", phase: "verify" });
  });

  test("ends with left-stopped when a tool throws and the rollback fails the same way", async () => {
    const run = await recorded({ miseThrows: true });

    expect(run.last).toMatchObject({
      outcome: "left-stopped",
      message: expect.stringContaining("mise exploded"),
    });
  });

  test("ends with unconfirmed when the service cannot be unloaded", async () => {
    const run = await recorded({ unloadFailsOn: [1] });

    expect(run.last).toMatchObject({ outcome: "unconfirmed", phase: "stop" });
  });
});

describe("the record of a signal", () => {
  test("ends with refused when the signal comes before the service is touched", async () => {
    const run = await recorded({ signalOnFetch: true });

    expect(run.last).toMatchObject({
      outcome: "refused",
      message: "中断の合図を受けたので、何も変えずに止めました。",
    });
  });

  test("does not stop the service for a signal that came before it was touched", async () => {
    const run = await recorded({ signalOnFetch: true });

    expect(
      run.fake.launchd.calls.filter((call) => call.startsWith("boot")),
    ).toEqual([]);
  });

  test("releases the server hold for a signal that came before the service was touched", async () => {
    const run = await recorded({ signalOnFetch: true });

    expect(run.fake.holdRequests).toEqual([]);
  });

  test("lets go of the hold on the server when the signal comes while it is held", async () => {
    const fake = fakeUpdate();
    const said = fakeSay();
    const host: ServiceHost = {
      ...fake.host,
      holdServer: async (port, seconds) => {
        process.emit("SIGTERM");
        return await fake.host.holdServer(port, seconds);
      },
    };
    const error = await updateService(
      { host, say: said.say },
      { check: false, now: false, report: REPORT },
    ).then(
      () => undefined,
      (thrown: unknown) => thrown,
    );

    expect([
      error instanceof Error,
      fake.releases,
      fake.world.state.head,
    ]).toEqual([true, [23500], sha(1)]);
  });

  test("ends with rolled-back when the signal comes after the service was stopped", async () => {
    const run = await recorded({ signalOnMise: true });

    expect(run.last?.outcome).toBe("rolled-back");
  });

  test("takes the listeners away after every kind of end", async () => {
    const before = SIGNALS.map((signal) => process.listenerCount(signal));
    await recorded({ signalOnFetch: true });
    await recorded({ dirty: true });
    await recorded();

    expect(SIGNALS.map((signal) => process.listenerCount(signal))).toEqual(
      before,
    );
  });
});

describe("a record that cannot be written", () => {
  function unwritable(options: UpdateFakeOptions = {}) {
    const fake = fakeUpdate(options);
    const said = fakeSay();
    const host: ServiceHost = {
      ...fake.host,
      files: {
        ...fake.host.files,
        writeText: async (path, text, mode) => {
          if (path === REPORT) throw new Error("read-only file system");
          await fake.host.files.writeText(path, text, mode);
        },
      },
    };
    return {
      fake,
      said,
      result: updateService(
        { host, say: said.say },
        { check: false, now: false, report: REPORT },
      ),
    };
  }

  test("does not stop the update", async () => {
    const run = unwritable();
    await run.result;

    expect(run.fake.world.state.head).toBe(sha(2));
  });

  test("says once on the standard error that it could not write", async () => {
    const run = unwritable();
    await run.result;

    expect(run.said.notes).toEqual([
      `更新の記録を書けませんでした: ${REPORT}（Error: read-only file system）`,
    ]);
  });

  test("still rolls back a failed update", async () => {
    const run = unwritable({ bunInstallFailsOn: [1] });
    await refusalOf(run.result);

    expect(run.fake.world.state.head).toBe(sha(1));
  });

  test("still throws the refusal", async () => {
    const run = unwritable({ dirty: true });

    expect((await refusalOf(run.result)).message).toContain(
      "コミットしていない変更",
    );
  });
});

describe("an update without a report", () => {
  test("writes no record", async () => {
    const run = await recorded({}, null);

    expect(run.fake.memory.texts.has(REPORT)).toBe(false);
  });

  test("is not stopped by a signal before the service is stopped, as before", async () => {
    const run = await recorded({ signalOnFetch: true }, null);

    expect(run.fake.world.state.head).toBe(sha(2));
  });
});
