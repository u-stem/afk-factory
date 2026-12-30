import { describe, expect, test } from "bun:test";

import type { DataLockState } from "@/cli/service/data-lock";
import type { ServiceHost } from "@/cli/service/host";
import { refusalOf } from "@/cli/service/rejection.test-support";
import {
  FACTORY_IDLE,
  fakeHost,
  fakeSay,
  HOME,
  installedPlist,
  type Operation,
  runOperation,
  UNIT,
} from "@/cli/service/service.test-support";
import { markingStop } from "@/cli/service/stop-mark";
import { updateService } from "@/cli/service/update";
import { fakeUpdate } from "@/cli/service/update.test-support";
import { serverStartReason } from "@/server/domain/server-start";
import { parseStopMarks } from "@/server/infrastructure/stop-mark";

const DATABASE = `${HOME}/.local/share/afk-factory/afk-factory.db`;
const MARKS = `${DATABASE}.stop.json`;
const PID = 4242;

function heldBy(pid: number): DataLockState {
  return {
    kind: "held",
    holder: {
      pid,
      startedAt: "2026-12-18T01:02:03.000Z",
      port: 23500,
      checkout: "/Users/example/afk-factory",
      tag: null,
      commit: null,
    },
  };
}

type Written = {
  readonly pid: number;
  readonly by: string;
  readonly at: string;
  readonly confirmed: boolean;
};

function marksIn(texts: ReadonlyMap<string, string>): readonly Written[] {
  const text = texts.get(MARKS);
  return text === undefined ? [] : JSON.parse(text).marks;
}

const MANUAL = { database: DATABASE, servicePid: PID, by: "manual" } as const;

function setUp(options: Parameters<typeof fakeHost>[0] = {}) {
  const fake = fakeHost({ databaseLock: heldBy(PID), ...options });
  const notes: string[] = [];
  const mark = (
    stop: () => Promise<unknown>,
    change: Partial<ServiceHost> = {},
    target: Partial<Parameters<typeof markingStop>[1]> = {},
  ) =>
    markingStop(
      { ...fake.host, ...change },
      { ...MANUAL, ...target },
      (text) => notes.push(text),
      stop,
    );
  return { fake, notes, mark, marks: () => marksIn(fake.memory.texts) };
}

describe("markingStop", () => {
  test("puts the mark before it stops, and confirms it after the server is gone", async () => {
    const { fake, mark, marks } = setUp();
    let during: readonly Written[] = [];
    const result = await mark(async () => {
      during = marks();
      return "stopped";
    });
    const written = { pid: PID, by: "manual", at: new Date(0).toISOString() };

    expect([result, during, marks(), fake.memory.modes.get(MARKS)]).toEqual([
      "stopped",
      [{ ...written, confirmed: false }],
      [{ ...written, confirmed: true }],
      0o600,
    ]);
  });

  test("waits for the process to go before it confirms", async () => {
    const { fake, mark, marks } = setUp();
    let checks = 0;
    await mark(async () => undefined, {
      isProcessAlive: async () => {
        checks += 1;
        return checks < 3;
      },
    });

    expect([fake.sleeps.length, marks()[0]?.confirmed]).toEqual([2, true]);
  });

  test("removes the mark when the process does not go", async () => {
    const { mark, marks } = setUp({ alivePids: [PID] });
    await mark(async () => undefined);

    expect(marks()).toEqual([]);
  });

  test("removes the mark when the stop fails, and throws what it threw", async () => {
    const { mark, marks } = setUp();
    const failed = mark(async () => {
      throw new Error("launchd is busy");
    });

    await expect(failed).rejects.toThrow("launchd is busy");
    expect(marks()).toEqual([]);
  });

  test("keeps the confirmed marks of other servers, and drops the rest", async () => {
    const other = { by: "update", at: "2026-12-25T00:00:00.000Z" };
    const { mark, marks } = setUp({
      texts: {
        [MARKS]: JSON.stringify({
          marks: [
            { ...other, pid: 1, confirmed: true },
            { ...other, pid: 2, confirmed: false },
            { ...other, pid: PID, confirmed: true },
            "garbled",
          ],
        }),
      },
    });
    await mark(async () => undefined);

    expect(marks().map(({ pid, by }) => [pid, by])).toEqual([
      [1, "update"],
      [PID, "manual"],
    ]);
  });

  test.each(["not JSON", "[]"])(
    "replaces a file that holds %s",
    async (text) => {
      const { mark, marks } = setUp({ texts: { [MARKS]: text } });
      await mark(async () => undefined);

      expect(marks()).toHaveLength(1);
    },
  );

  test("puts the mark next to the file that a link of the database names", async () => {
    const { fake, mark } = setUp({
      links: { [DATABASE]: "/Users/example/real/a.db" },
      texts: { "/Users/example/real/a.db": "db" },
    });
    await mark(async () => undefined);

    expect([...fake.memory.texts.keys()]).toContain(
      "/Users/example/real/a.db.stop.json",
    );
  });

  test.each<[string, DataLockState, number | undefined]>([
    ["no server holds the database", { kind: "free" }, PID],
    ["the holder is unknown", { kind: "held", holder: undefined }, undefined],
    ["the lock cannot be read", { kind: "unknown" }, PID],
    ["another server than the service holds it", heldBy(777), PID],
  ])("only stops when %s", async (_case, databaseLock, servicePid) => {
    const { fake, mark } = setUp({ databaseLock });
    const result = await mark(async () => "stopped", {}, { servicePid });

    expect([result, fake.memory.log]).toEqual(["stopped", []]);
  });

  test("marks the holder when the pid of the service is unknown", async () => {
    const { mark, marks } = setUp();
    await mark(async () => undefined, {}, { servicePid: undefined });

    expect(marks()).toHaveLength(1);
  });

  test("stops even when the mark cannot be written, and says so once", async () => {
    const { fake, notes, mark } = setUp();
    const files = {
      ...fake.host.files,
      writeText: async () => {
        throw new Error("read-only");
      },
    };

    expect([await mark(async () => "stopped", { files }), notes]).toEqual([
      "stopped",
      ["サーバーを止めた理由を書けませんでした: Error: read-only"],
    ]);
  });

  test("says once that the mark cannot be changed after the stop", async () => {
    const { fake, notes, mark } = setUp();
    const files = {
      ...fake.host.files,
      remove: async () => {
        throw new Error("read-only");
      },
    };
    const isProcessAlive = async () => {
      throw new Error("no answer");
    };
    await mark(async () => undefined, { files, isProcessAlive });

    expect(notes).toHaveLength(1);
  });
});

const RUNNING = { loaded: true, running: true } as const;

describe.each<[Operation, object]>([
  ["stop", {}],
  ["restart", {}],
  ["uninstall", {}],
  ["install", { flags: { port: 23600 } }],
])("afktory service %s", (operation, extra) => {
  const texts = { [UNIT]: installedPlist() };

  test("leaves the mark of a person for the next start", async () => {
    const run = runOperation(
      operation,
      {
        launchd: RUNNING,
        texts,
        server: FACTORY_IDLE,
        databaseLock: heldBy(PID),
      },
      extra,
    );
    await run.result;

    expect(
      marksIn(run.memory.texts).map(({ pid, by, confirmed }) => [
        pid,
        by,
        confirmed,
      ]),
    ).toEqual([[PID, "manual", true]]);
  });

  test("leaves no mark when the service cannot be stopped", async () => {
    const run = runOperation(
      operation,
      {
        launchd: RUNNING,
        texts,
        server: FACTORY_IDLE,
        databaseLock: heldBy(PID),
        fail: { bootout: { code: 5, stdout: "", stderr: "busy" } },
      },
      extra,
    );
    await refusalOf(run.result);

    expect(marksIn(run.memory.texts)).toEqual([]);
  });

  test("leaves no mark when the service is not running", async () => {
    const run = runOperation(
      operation,
      { launchd: { loaded: true, running: false }, texts },
      extra,
    );
    await run.result;

    expect(marksIn(run.memory.texts)).toEqual([]);
  });
});

// 止まっているサービスを止めても、手で起動した別のサーバーは止まらない。
// restart と install は、ほかのサーバーがデータベースを使っていると、止める前に断る。
test.each<Operation>(["stop", "uninstall"])(
  "%s leaves no mark on another server when the service is not running",
  async (operation) => {
    const run = runOperation(operation, {
      launchd: { loaded: true, running: false },
      texts: { [UNIT]: installedPlist() },
      databaseLock: heldBy(PID),
    });
    await run.result;

    expect(marksIn(run.memory.texts)).toEqual([]);
  },
);

test("the mark is next to the usual database when the definition cannot be read", async () => {
  const run = runOperation("stop", {
    launchd: RUNNING,
    texts: { [UNIT]: "garbled" },
    server: FACTORY_IDLE,
    databaseLock: heldBy(PID),
  });
  await run.result;

  expect(marksIn(run.memory.texts)).toHaveLength(1);
});

describe("afktory update", () => {
  // 起こすたびに、サーバーの pid が変わる。
  async function updated(options: Parameters<typeof fakeUpdate>[0]) {
    const fake = fakeUpdate(options);
    const host: ServiceHost = {
      ...fake.host,
      databaseLock: async () =>
        fake.launchd.state.running
          ? heldBy(PID + fake.starts.length)
          : { kind: "free" },
    };
    const error = await updateService(
      { host, say: fakeSay().say },
      { check: false, now: false },
    ).then(
      () => undefined,
      (thrown: unknown) => thrown,
    );
    const text = fake.memory.texts.get(MARKS) ?? "";
    return {
      failed: error !== undefined,
      // 元のサーバーが、終わりの記録を書かずに強制終了されたときの、次の起動の理由。
      reason: serverStartReason(
        { pid: PID, startedAt: new Date(0), end: null },
        parseStopMarks(text),
      ),
      marks: marksIn(fake.memory.texts).map(({ pid, by, confirmed }) => [
        pid,
        by,
        confirmed,
      ]),
    };
  }

  test("leaves the mark of the update", async () => {
    expect(await updated({})).toEqual({
      failed: false,
      reason: "update",
      marks: [[PID, "update", true]],
    });
  });

  test("keeps the first mark when it stops the new server to roll back", async () => {
    const run = await updated({
      answerAfterStart: ({ index }) =>
        index === 1
          ? {
              kind: "factory",
              running: false,
              inFlight: false,
              tag: "v0.9.0",
              commit: "abcdef0",
            }
          : {
              kind: "factory",
              running: false,
              inFlight: false,
              tag: undefined,
              commit: undefined,
            },
    });

    expect(run).toEqual({
      failed: true,
      reason: "update",
      marks: [
        [PID, "update", true],
        [PID + 1, "update", true],
      ],
    });
  });

  test("leaves no mark when the service cannot be stopped", async () => {
    const run = await updated({ unloadFailsOn: [1] });

    expect(run).toEqual({ failed: true, reason: "unexpected", marks: [] });
  });
});
