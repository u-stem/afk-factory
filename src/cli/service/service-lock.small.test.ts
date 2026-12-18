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

  test("is taken with the pid and the name of the operation", async () => {
    const run = runOperation(operation, works);
    await run.result;

    expect(run.memory.lockLog).toContain(`create ${LOCK} 4321 ${operation}`);
  });

  test("is made in the folder of the log, before it is taken", async () => {
    const run = runOperation(operation, works);
    await run.result;

    expect(run.memory.lockLog.slice(0, 2)).toEqual([
      `mkdir ${HOME}/Library/Logs/afk-factory 700`,
      `create ${LOCK} 4321 ${operation}`,
    ]);
  });

  test("is let go after a success", async () => {
    const run = runOperation(operation, works);
    await run.result;

    expect(run.memory.texts.has(LOCK)).toBe(false);
  });

  test("is let go after a failure", async () => {
    const run = runOperation(operation, fails);
    await run.result.catch(() => undefined);

    expect(run.memory.texts.has(LOCK)).toBe(false);
  });

  test("refuses while another operation is alive, and says which", async () => {
    const run = runOperation(operation, {
      ...works,
      texts: { ...works?.texts, [LOCK]: "777 update\n" },
      alivePids: [777],
    });

    expect((await refusalOf(run.result)).message).toBe(
      "ほかの afkctl の操作（update）が、サービスを変えています（pid 777）。",
    );
  });

  test("changes nothing while another operation is alive", async () => {
    const run = runOperation(operation, {
      ...works,
      texts: { ...works?.texts, [LOCK]: "777 update\n" },
      alivePids: [777],
    });
    await refusalOf(run.result);

    expect([run.launchd.calls, run.memory.log]).toEqual([[], []]);
  });

  test("leaves the lock of a living operation alone", async () => {
    const run = runOperation(operation, {
      ...works,
      texts: { ...works?.texts, [LOCK]: "777 update\n" },
      alivePids: [777],
    });
    await refusalOf(run.result);

    expect(run.memory.texts.get(LOCK)).toBe("777 update\n");
  });

  test("takes over the lock of an operation that is gone", async () => {
    const run = runOperation(operation, {
      ...works,
      texts: { ...works?.texts, [LOCK]: "777 update\n" },
    });
    await run.result;

    expect(run.memory.lockLog).toContain(`create ${LOCK} 4321 ${operation}`);
  });

  test("refuses a lock that it cannot read", async () => {
    const run = runOperation(operation, {
      ...works,
      texts: { ...works?.texts, [LOCK]: "" },
    });

    expect((await refusalOf(run.result)).message).toBe(
      "サービスの操作の鍵を読めません。",
    );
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

  test("lets go of the lock when the action throws", async () => {
    const fake = fakeHost();
    await withServiceLock(fake.host, fake.backend, "stop", async () => {
      throw new Error("failed");
    }).catch(() => undefined);

    expect(fake.memory.texts.has(LOCK)).toBe(false);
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

  test("refuses to take a lock that vanishes each time it looks at it", async () => {
    const fake = fakeHost();
    const files = {
      ...fake.host.files,
      createExclusive: async () => false,
      readText: async () => undefined,
    };
    const error = await refusalOf(
      withServiceLock(
        { ...fake.host, files },
        fake.backend,
        "stop",
        async () => {},
      ),
    );

    expect(error.message).toBe("サービスの操作の鍵を取れませんでした。");
  });

  test("does not remove the new lock of another operation that appeared while it took over", async () => {
    const fake = fakeHost({
      texts: { [LOCK]: "777 update\n" },
    });
    const files = {
      ...fake.host.files,
      rename: async (from: string, to: string) => {
        // 見立てて、移すまでの間に、ほかの操作が、新しい鍵を作った。
        fake.memory.texts.set(LOCK, "888 stop\n");
        await fake.host.files.rename(from, to);
      },
    };
    const error = await refusalOf(
      withServiceLock(
        { ...fake.host, files },
        fake.backend,
        "restart",
        async () => {},
      ),
    );

    expect([error.message, fake.memory.texts.get(LOCK)]).toEqual([
      "サービスの操作の鍵を取れませんでした。",
      "888 stop\n",
    ]);
  });

  test("leaves no moved lock behind when it puts a new lock back", async () => {
    const fake = fakeHost({ texts: { [LOCK]: "777 update\n" } });
    const files = {
      ...fake.host.files,
      rename: async (from: string, to: string) => {
        fake.memory.texts.set(LOCK, "888 stop\n");
        await fake.host.files.rename(from, to);
      },
    };
    await refusalOf(
      withServiceLock(
        { ...fake.host, files },
        fake.backend,
        "restart",
        async () => {},
      ),
    );

    expect(
      [...fake.memory.texts.keys()].filter((key) => key.endsWith(".stale")),
    ).toEqual([]);
  });

  test("takes a lock that another operation removed while it took over", async () => {
    const fake = fakeHost({ texts: { [LOCK]: "777 update\n" } });
    const files = {
      ...fake.host.files,
      rename: async (from: string, to: string) => {
        fake.memory.texts.delete(LOCK);
        await fake.host.files.rename(from, to);
      },
    };
    let ran = false;
    await withServiceLock(
      { ...fake.host, files },
      fake.backend,
      "stop",
      async () => {
        ran = true;
      },
    );

    expect(ran).toBe(true);
  });

  test("moves a lock that is gone to a name of its own, then deletes it", async () => {
    const fake = fakeHost({ texts: { [LOCK]: "777 update\n" } });
    await withServiceLock(fake.host, fake.backend, "stop", async () => {});

    expect(fake.memory.lockLog).toContain(`rename ${LOCK} ${LOCK}.4321.stale`);
  });

  test("refuses when the lock cannot be moved", async () => {
    const fake = fakeHost({ texts: { [LOCK]: "777 update\n" } });
    const files = {
      ...fake.host.files,
      rename: async () => {
        throw new Error("denied");
      },
    };
    const error = await refusalOf(
      withServiceLock(
        { ...fake.host, files },
        fake.backend,
        "stop",
        async () => {},
      ),
    );

    expect(error.message).toBe("サービスの操作の鍵を取れませんでした。");
  });

  test("leaves a lock of another owner alone when it lets go", async () => {
    const fake = fakeHost();
    await withServiceLock(fake.host, fake.backend, "stop", async () => {
      fake.memory.texts.set(LOCK, "888 install\n");
    });

    expect(fake.memory.texts.get(LOCK)).toBe("888 install\n");
  });

  test("lets go without a failure when the lock is already gone", async () => {
    const fake = fakeHost();
    const run = withServiceLock(fake.host, fake.backend, "stop", async () => {
      fake.memory.texts.delete(LOCK);
    });

    expect(await run).toBeUndefined();
  });

  test("waits once for a lock that is still empty, and reads it again", async () => {
    const fake = fakeHost({ texts: { [LOCK]: "" }, alivePids: [777] });
    let reads = 0;
    const files = {
      ...fake.host.files,
      readText: async () => {
        reads += 1;
        return reads === 1 ? "" : "777 install\n";
      },
    };
    const error = await refusalOf(
      withServiceLock(
        { ...fake.host, files },
        fake.backend,
        "stop",
        async () => {},
      ),
    );

    expect([error.message, fake.sleeps]).toEqual([
      "ほかの afkctl の操作（install）が、サービスを変えています（pid 777）。",
      [100],
    ]);
  });

  test("refuses a lock that stays empty after the wait", async () => {
    const fake = fakeHost({ texts: { [LOCK]: "" } });
    const error = await refusalOf(
      withServiceLock(fake.host, fake.backend, "stop", async () => {}),
    );

    expect([error.message, fake.sleeps]).toEqual([
      "サービスの操作の鍵を読めません。",
      [100],
    ]);
  });

  test("does not name an operation it does not know", async () => {
    const fake = fakeHost({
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

  test("shows where the lock is and when it may be deleted", async () => {
    const fake = fakeHost({
      texts: { [LOCK]: "777 install\n" },
      alivePids: [777],
    });
    const error = await refusalOf(
      withServiceLock(fake.host, fake.backend, "stop", async () => {}),
    );

    expect(error.hint).toBe(
      [
        "終わるのを待ってから、もう一度実行してください。",
        `鍵のファイル: ${LOCK}`,
        "pid が、別のプロセスに使われているだけで、ほかの afkctl の操作が動いていなければ、このファイルを消してください。",
      ].join("\n"),
    );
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
    const fake = fakeHost({
      texts: { [LOCK]: "777 update\n" },
      alivePids: [777],
    });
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
