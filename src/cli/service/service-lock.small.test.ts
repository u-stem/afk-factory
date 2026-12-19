import { describe, expect, test } from "bun:test";

import { refusalOf, rejection } from "@/cli/service/rejection.test-support";
import { installService, serviceStatus, showLogs } from "@/cli/service/service";
import { withServiceLock } from "@/cli/service/service-lock";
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

const LOCK = `${HOME}/Library/Logs/afk-factory/service.lock`;
const LOCK_DB = `${HOME}/Library/Logs/afk-factory/service.lock.db`;
const RUNNING = { loaded: true, running: true } as const;
const BOOTOUT_FAILS = {
  bootout: { code: 5, stdout: "", stderr: "Boot-out failed: 5" },
};

type Scenario = {
  readonly operation: Operation;
  /** 成功する、偽の環境。 */
  readonly works: Parameters<typeof fakeHost>[0];
  /** 鍵を取った後で、失敗する、偽の環境。 */
  readonly fails: Parameters<typeof fakeHost>[0];
};

const SCENARIOS: readonly Scenario[] = [
  {
    operation: "install",
    works: {},
    fails: {
      launchd: RUNNING,
      texts: { [UNIT]: installedPlist({ LANG: "C" }) },
      server: FACTORY_IDLE,
      fail: BOOTOUT_FAILS,
    },
  },
  {
    operation: "uninstall",
    works: {
      launchd: RUNNING,
      texts: { [UNIT]: installedPlist() },
      server: FACTORY_IDLE,
    },
    fails: {
      launchd: RUNNING,
      texts: { [UNIT]: installedPlist() },
      server: FACTORY_IDLE,
      fail: BOOTOUT_FAILS,
    },
  },
  {
    operation: "start",
    works: { texts: { [UNIT]: installedPlist() } },
    fails: {},
  },
  {
    operation: "stop",
    works: {
      launchd: RUNNING,
      texts: { [UNIT]: installedPlist() },
      server: FACTORY_IDLE,
    },
    fails: {},
  },
  {
    operation: "restart",
    works: {
      launchd: RUNNING,
      texts: { [UNIT]: installedPlist() },
      server: FACTORY_IDLE,
    },
    fails: {},
  },
];

describe.each(SCENARIOS)("the lock of $operation", (scenario) => {
  const { operation, works, fails } = scenario;
  const held = { ...works, heldLocks: [LOCK_DB] };

  test("is taken on the file for the lock", async () => {
    const run = runOperation(operation, works);
    await run.result;

    expect(run.memory.lockLog).toContain(`lock ${LOCK_DB}`);
  });

  test("is made in the folder of the log, before it is taken", async () => {
    const run = runOperation(operation, works);
    await run.result;

    expect(run.memory.lockLog.slice(0, 2)).toEqual([
      `mkdir ${HOME}/Library/Logs/afk-factory 700`,
      `lock ${LOCK_DB}`,
    ]);
  });

  test("tells the pid and the name of the operation while it runs", async () => {
    const run = runOperation(operation, works);
    await run.result;

    expect(run.memory.lockLog).toContain(`write ${LOCK} 4321 ${operation}`);
  });

  test("is let go after a success", async () => {
    const run = runOperation(operation, works);
    await run.result;

    expect(run.memory.lockLog.at(-1)).toBe(`unlock ${LOCK_DB}`);
  });

  test("is let go after a failure", async () => {
    const run = runOperation(operation, fails);
    await run.result.catch(() => undefined);

    expect(run.memory.lockLog.at(-1)).toBe(`unlock ${LOCK_DB}`);
  });

  test("deletes the file of the owner when it is let go", async () => {
    const run = runOperation(operation, works);
    await run.result;

    expect(run.memory.texts.has(LOCK)).toBe(false);
  });

  test("refuses while another operation holds it, and says which", async () => {
    const run = runOperation(operation, {
      ...held,
      texts: { ...works?.texts, [LOCK]: "777 update\n" },
      alivePids: [777],
    });

    expect((await refusalOf(run.result)).message).toBe(
      "ほかの afkctl の操作（update）が、サービスを変えています（pid 777）。",
    );
  });

  test("changes nothing while another operation holds it", async () => {
    const run = runOperation(operation, held);
    await refusalOf(run.result);

    expect([run.launchd.calls, run.memory.log]).toEqual([[], []]);
  });

  test("leaves the file of the owner alone when it refuses", async () => {
    const run = runOperation(operation, {
      ...held,
      texts: { ...works?.texts, [LOCK]: "777 update\n" },
      alivePids: [777],
    });
    await refusalOf(run.result);

    expect(run.memory.texts.get(LOCK)).toBe("777 update\n");
  });

  test("goes on when only the file of an owner that is gone is left", async () => {
    const run = runOperation(operation, {
      ...works,
      texts: { ...works?.texts, [LOCK]: "777 update\n" },
    });
    await run.result;

    expect(run.memory.lockLog).toContain(`write ${LOCK} 4321 ${operation}`);
  });
});

describe("a refusal before the lock", () => {
  test.each(SCENARIOS.map((scenario) => scenario.operation))(
    "%s on a system without the service takes no lock",
    async (operation) => {
      const run = runOperation(operation, { supported: false });
      await refusalOf(run.result);

      expect(run.memory.lockLog).toEqual([]);
    },
  );

  test.each(SCENARIOS.map((scenario) => scenario.operation))(
    "%s as root takes no lock",
    async (operation) => {
      const run = runOperation(operation, { uid: 0 });
      await refusalOf(run.result);

      expect(run.memory.lockLog).toEqual([]);
    },
  );
});

describe("the commands that only read", () => {
  test("status takes no lock", async () => {
    const fake = fakeHost({ texts: { [UNIT]: installedPlist() } });
    await serviceStatus(fake.host);

    expect(fake.memory.lockLog).toEqual([]);
  });

  test("logs takes no lock", async () => {
    const fake = fakeHost();
    const said = fakeSay();
    await showLogs(
      { host: fake.host, say: said.say },
      { lines: 10, follow: false },
    ).catch(() => undefined);

    expect(fake.memory.lockLog).toEqual([]);
  });
});

describe("withServiceLock", () => {
  test("holds the lock while the action runs", async () => {
    const fake = fakeHost();
    let seen: string | undefined;
    await withServiceLock(fake.host, fake.backend, "stop", async () => {
      seen = fake.memory.texts.get(LOCK);
    });

    expect(seen).toBe("4321 stop\n");
  });

  test("returns what the action returns", async () => {
    const fake = fakeHost();
    const result = await withServiceLock(
      fake.host,
      fake.backend,
      "stop",
      async () => 42,
    );

    expect(result).toBe(42);
  });

  test("lets go of the lock when the action throws", async () => {
    const fake = fakeHost();
    await withServiceLock(fake.host, fake.backend, "stop", async () => {
      throw new Error("failed");
    }).catch(() => undefined);

    expect(fake.memory.lockLog.at(-1)).toBe(`unlock ${LOCK_DB}`);
  });

  test("passes the error of the action on", async () => {
    const fake = fakeHost();
    const error = await rejection(
      withServiceLock(fake.host, fake.backend, "stop", async () => {
        throw new Error("failed");
      }),
    );

    expect(error.message).toBe("failed");
  });

  test("lets go of the lock when the owner cannot be written", async () => {
    const fake = fakeHost();
    const files = {
      ...fake.host.files,
      writeText: async () => {
        throw new Error("disk full");
      },
    };
    await withServiceLock(
      { ...fake.host, files },
      fake.backend,
      "stop",
      async () => {},
    ).catch(() => undefined);

    expect(fake.memory.lockLog.at(-1)).toBe(`unlock ${LOCK_DB}`);
  });

  test("lets go of the lock even when the owner cannot be deleted", async () => {
    const fake = fakeHost();
    const files = {
      ...fake.host.files,
      remove: async () => {
        throw new Error("denied");
      },
    };
    await withServiceLock(
      { ...fake.host, files },
      fake.backend,
      "stop",
      async () => {},
    ).catch(() => undefined);

    expect(fake.memory.lockLog.at(-1)).toBe(`unlock ${LOCK_DB}`);
  });

  test("refuses a second lock in the same process while the first is held", async () => {
    const fake = fakeHost({ alivePids: [4321] });
    let inner: string | undefined;
    await withServiceLock(fake.host, fake.backend, "stop", async () => {
      inner = (
        await refusalOf(
          withServiceLock(fake.host, fake.backend, "start", async () => {}),
        )
      ).message;
    });

    expect(inner).toBe(
      "ほかの afkctl の操作（stop）が、サービスを変えています（pid 4321）。",
    );
  });

  test.each([
    ["is not there", undefined, [777]],
    ["cannot be read", "not a pid\n", [777]],
    ["is of a process that is gone", "777 install\n", []],
  ] as const)(
    "does not name an owner when the file of the owner %s",
    async (_name, text, alive) => {
      const fake = fakeHost({
        heldLocks: [LOCK_DB],
        alivePids: alive,
        ...(text === undefined ? {} : { texts: { [LOCK]: text } }),
      });
      const error = await refusalOf(
        withServiceLock(fake.host, fake.backend, "stop", async () => {}),
      );

      expect(error.message).toBe(
        "ほかの afkctl の操作が、サービスを変えています。",
      );
    },
  );

  test("does not name an operation it does not know", async () => {
    const fake = fakeHost({
      heldLocks: [LOCK_DB],
      texts: { [LOCK]: "777 something\n" },
      alivePids: [777],
    });
    const error = await refusalOf(
      withServiceLock(fake.host, fake.backend, "stop", async () => {}),
    );

    expect(error.message).toBe(
      "ほかの afkctl の操作が、サービスを変えています（pid 777）。",
    );
  });

  test("asks to wait, and does not ask to delete a file", async () => {
    const fake = fakeHost({ heldLocks: [LOCK_DB] });
    const error = await refusalOf(
      withServiceLock(fake.host, fake.backend, "stop", async () => {}),
    );

    expect(error.hint).toBe("終わるのを待ってから、もう一度実行してください。");
  });
});

describe("the definition that install writes", () => {
  const NO_FLAGS = { database: undefined, dataDir: undefined, port: undefined };

  test("is decided after the lock is taken", async () => {
    const fake = fakeHost();
    const seen: boolean[] = [];
    const host = {
      ...fake.host,
      resolveBun: async (root: string) => {
        seen.push(fake.memory.texts.has(LOCK));
        return await fake.host.resolveBun(root);
      },
    };
    await installService(
      { host, say: fakeSay().say },
      { flags: NO_FLAGS, now: false },
    );

    expect(seen).toEqual([true]);
  });

  test("is not decided while another operation holds the lock", async () => {
    const fake = fakeHost({ heldLocks: [LOCK_DB] });
    let resolved = 0;
    const host = {
      ...fake.host,
      resolveBun: async (root: string) => {
        resolved += 1;
        return await fake.host.resolveBun(root);
      },
    };
    await refusalOf(
      installService(
        { host, say: fakeSay().say },
        { flags: NO_FLAGS, now: false },
      ),
    );

    expect(resolved).toBe(0);
  });
});
