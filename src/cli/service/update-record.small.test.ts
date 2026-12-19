import { describe, expect, test } from "bun:test";

import type { ServiceHost } from "@/cli/service/host";
import { fakeHost } from "@/cli/service/service.test-support";
import {
  createRecorder,
  NO_RECORDER,
  readUpdateRecord,
  UPDATE_RECORD_FORMAT,
  type UpdateRecord,
} from "@/cli/service/update-record";

// 更新の記録(update.json)。書き方と、読み方と、読めない形の扱い。

const PATH = "/Users/example/.local/share/afk-factory/update.json";
const FROM = { tag: "v1.0.0", commit: "a".repeat(40) };
const TO = { tag: "v1.1.0", commit: "b".repeat(40) };

// 時計を決めた偽の環境。`step` 回目の書き込みは、`step` 秒の時刻になる。
function recording(failWrites = false) {
  const fake = fakeHost();
  let seconds = 0;
  const writes: number[] = [];
  const host: ServiceHost = {
    ...fake.host,
    now: () => Date.UTC(2026, 11, 19, 0, 0, seconds),
    files: {
      ...fake.host.files,
      writeText: async (path, text, mode) => {
        if (failWrites) throw new Error("disk is full");
        writes.push(mode);
        await fake.host.files.writeText(path, text, mode);
      },
    },
  };
  const notes: string[] = [];
  const recorder = createRecorder(host, PATH, (text) => notes.push(text));
  return {
    recorder,
    notes,
    writes,
    tick: () => {
      seconds += 1;
    },
    read: () => readUpdateRecord(host, PATH),
    text: () => fake.memory.texts.get(PATH),
  };
}

describe("the recorder", () => {
  test("writes the phase with the pid of the updater", async () => {
    const run = recording();

    await run.recorder.enter("fetch");

    expect(await run.read()).toMatchObject({
      format: UPDATE_RECORD_FORMAT,
      pid: 4321,
      phase: "fetch",
      outcome: null,
      message: null,
      from: null,
      to: null,
    });
  });

  test("writes the file readable by the owner only", async () => {
    const run = recording();

    await run.recorder.enter("fetch");

    expect(run.writes).toEqual([0o600]);
  });

  test("keeps the time it began and moves the time of the last write", async () => {
    const run = recording();
    await run.recorder.enter("fetch");
    run.tick();

    await run.recorder.enter("hold");

    expect(await run.read()).toMatchObject({
      startedAt: "2026-12-19T00:00:00.000Z",
      updatedAt: "2026-12-19T00:00:01.000Z",
    });
  });

  test("writes the versions with the next phase", async () => {
    const run = recording();
    await run.recorder.enter("fetch");

    run.recorder.versions(FROM, TO);
    await run.recorder.enter("hold");

    expect(await run.read()).toMatchObject({ from: FROM, to: TO });
  });

  test("ends the record with the outcome and the message", async () => {
    const run = recording();
    await run.recorder.enter("verify");

    await run.recorder.finish("updated", "更新しました");

    expect(await run.read()).toMatchObject({
      phase: "verify",
      outcome: "updated",
      message: "更新しました",
    });
  });

  test("keeps the first outcome when it is finished twice", async () => {
    const run = recording();
    await run.recorder.enter("rollback");
    await run.recorder.finish("rolled-back", "first");

    await run.recorder.finish("unconfirmed", "second");

    expect(await run.read()).toMatchObject({ outcome: "rolled-back" });
  });

  test("writes the outcome even when no phase was entered", async () => {
    const run = recording();

    await run.recorder.finish("refused", "no");

    expect(await run.read()).toMatchObject({
      phase: "fetch",
      outcome: "refused",
    });
  });

  test("makes the message one line and short", async () => {
    const run = recording();

    await run.recorder.finish("refused", `a\nb${"x".repeat(1000)}`);

    expect((await run.read())?.message?.length).toBeLessThanOrEqual(300);
  });

  test.each([
    ["fetch", false],
    ["hold", false],
    ["stop", true],
    ["swap", true],
    ["tools", true],
    ["start", true],
    ["verify", true],
    ["rollback", true],
  ] as const)(
    "knows that the service was touched when the phase is %s",
    async (phase, touched) => {
      const run = recording();

      await run.recorder.enter(phase);

      expect(run.recorder.touched()).toBe(touched);
    },
  );

  test("goes on when the file cannot be written", async () => {
    const run = recording(true);

    await run.recorder.enter("swap");

    expect(run.recorder.touched()).toBe(true);
  });

  test("says once that the file cannot be written", async () => {
    const run = recording(true);

    await run.recorder.enter("fetch");
    await run.recorder.enter("hold");
    await run.recorder.finish("refused", "no");

    expect(run.notes).toEqual([
      `更新の記録を書けませんでした: ${PATH}（Error: disk is full）`,
    ]);
  });

  test("makes the folder of the file before it writes", async () => {
    const fake = fakeHost();
    const recorder = createRecorder(fake.host, PATH, () => {});

    await recorder.enter("fetch");

    expect(fake.memory.log).toContain(
      "mkdir /Users/example/.local/share/afk-factory 700",
    );
  });
});

describe("the no-op recorder", () => {
  test("writes nothing", async () => {
    await NO_RECORDER.enter("stop");
    await NO_RECORDER.finish("updated", "x");

    expect(NO_RECORDER.touched()).toBe(false);
  });
});

describe("reading the record", () => {
  const valid: UpdateRecord = {
    format: 1,
    pid: 10,
    from: FROM,
    to: null,
    phase: "swap",
    outcome: null,
    message: null,
    startedAt: "2026-12-19T00:00:00.000Z",
    updatedAt: "2026-12-19T00:00:01.000Z",
  };

  function readOf(text: string | undefined) {
    const fake = fakeHost({
      texts: text === undefined ? {} : { [PATH]: text },
    });
    return readUpdateRecord(fake.host, PATH);
  }

  test("reads what a writer of this format wrote", async () => {
    expect(await readOf(JSON.stringify(valid))).toEqual(valid);
  });

  test("reads nothing from a file that is not there", async () => {
    expect(await readOf(undefined)).toBeUndefined();
  });

  test("reads nothing from a text that is not JSON", async () => {
    expect(await readOf("{")).toBeUndefined();
  });

  test("reads nothing from a format that it does not know", async () => {
    expect(
      await readOf(JSON.stringify({ ...valid, format: 2 })),
    ).toBeUndefined();
  });

  test("reads nothing from a phase that it does not know", async () => {
    expect(
      await readOf(JSON.stringify({ ...valid, phase: "polishing" })),
    ).toBeUndefined();
  });

  test("reads nothing from an outcome that it does not know", async () => {
    expect(
      await readOf(JSON.stringify({ ...valid, outcome: "exploded" })),
    ).toBeUndefined();
  });

  test("reads nothing from a record without the pid", async () => {
    const withoutPid = Object.fromEntries(
      Object.entries(valid).filter(([name]) => name !== "pid"),
    );

    expect(await readOf(JSON.stringify(withoutPid))).toBeUndefined();
  });

  test("ignores a field that a newer writer added", async () => {
    expect(await readOf(JSON.stringify({ ...valid, extra: "later" }))).toEqual(
      valid,
    );
  });
});
