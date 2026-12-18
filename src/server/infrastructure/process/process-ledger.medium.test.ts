import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createProcessLedger,
  readStartTimes,
  readStartTimesAsync,
} from "@/server/infrastructure/process/process-ledger";
import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";
import {
  killProcessGroup,
  runCommandResult,
  startCommand,
} from "@/server/infrastructure/process/spawn-command";

// 実際の子のプロセス(眠るだけの `sleep`)を、自分のプロセスグループで起動し、サーバーが強制終了で消えた後の姿を作る。
// 「消えた」は、記録を消す関数(`record` の戻り値)を呼ばないことで作る。

const ENV = { PATH: process.env["PATH"] ?? "" };

let folder: string;
let dir: string;
const started: ReturnType<typeof startCommand>[] = [];

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "process-ledger-"));
  dir = join(folder, "children");
});

afterEach(() => {
  // テストが止めそこねた子を、残さない。
  for (const child of started.splice(0)) {
    if (child !== undefined) killProcessGroup(child.pid);
  }
  rmSync(folder, { recursive: true, force: true });
});

function sleeper() {
  const child = startCommand(["sleep", "60"], { cwd: folder, env: ENV });
  if (child === undefined) throw new Error("sleep did not start");
  started.push(child);
  return child;
}

// 記録を書き終えるまで待ってから、記録を消す関数を返す。
async function record(
  ledger: ReturnType<typeof createProcessLedger>,
  pid: number,
): Promise<() => void> {
  const forget = ledger.record(pid);
  await ledger.settled();
  return forget;
}

// 終わって回収されたプロセスの pid。動いていない pid の見本にする。
async function deadPid(): Promise<number> {
  const child = Bun.spawn(["true"]);
  await child.exited;
  return child.pid;
}

// 子が、最長 `waitMs` ミリ秒のうちに終わるか。
async function exitsWithin(
  child: ReturnType<typeof sleeper>,
  waitMs: number,
): Promise<boolean> {
  return (
    (await Promise.race([
      child.exited.then(() => true),
      Bun.sleep(waitMs).then(() => false),
    ])) === true
  );
}

describe("readStartTimes", () => {
  test("reads the start time of a running process", () => {
    expect(readStartTimes([process.pid])?.get(process.pid)).toMatch(
      /^[A-Z][a-z]{2} [A-Z][a-z]{2} +\d+ \d\d:\d\d:\d\d \d{4}$/,
    );
  });

  test("reads the same text every time for the same process", () => {
    expect(readStartTimes([process.pid])?.get(process.pid)).toBe(
      readStartTimes([process.pid])?.get(process.pid),
    );
  });

  test("leaves out a pid that is not running, and reads the others in one call", async () => {
    const times = readStartTimes([process.pid, await deadPid()]);

    expect([...(times?.keys() ?? [])]).toEqual([process.pid]);
  });

  test("tells that it could not ask when ps is not found", () => {
    const path = process.env["PATH"];
    process.env["PATH"] = folder;
    try {
      expect(readStartTimes([process.pid])).toBeUndefined();
    } finally {
      if (path === undefined) delete process.env["PATH"];
      else process.env["PATH"] = path;
    }
  });

  test("reads nothing for no pids", () => {
    expect(readStartTimes([])?.size).toBe(0);
  });
});

describe("readStartTimesAsync", () => {
  test("reads the same text as the synchronous read", async () => {
    expect(await readStartTimesAsync([process.pid])).toEqual(
      readStartTimes([process.pid]),
    );
  });

  test("reads nothing for no pids", async () => {
    expect((await readStartTimesAsync([]))?.size).toBe(0);
  });

  test("tells that it could not ask when ps is not found", async () => {
    const path = process.env["PATH"];
    process.env["PATH"] = folder;
    try {
      expect(await readStartTimesAsync([process.pid])).toBeUndefined();
    } finally {
      if (path === undefined) delete process.env["PATH"];
      else process.env["PATH"] = path;
    }
  });
});

describe("createProcessLedger", () => {
  test("stops a child that survived the death of the server", async () => {
    const child = sleeper();
    await record(createProcessLedger({ dir }), child.pid);

    createProcessLedger({ dir }).reap();

    expect(await exitsWithin(child, 3000)).toBe(true);
  });

  test("counts the process groups that it stopped", async () => {
    const child = sleeper();
    await record(createProcessLedger({ dir }), child.pid);

    expect(createProcessLedger({ dir }).reap()).toBe(1);
  });

  test("deletes the record after it stopped the child", async () => {
    const child = sleeper();
    await record(createProcessLedger({ dir }), child.pid);

    createProcessLedger({ dir }).reap();

    expect(readdirSync(dir)).toEqual([]);
  });

  test("keeps no record of a child that ended and was forgotten", async () => {
    const child = sleeper();
    const forget = await record(createProcessLedger({ dir }), child.pid);

    forget();

    expect(readdirSync(dir)).toEqual([]);
  });

  test("stops nothing when the process of the record is not the one that it started", async () => {
    const child = sleeper();
    const gone = await deadPid();
    // 起動時刻が違う記録。pid が別のプロセスに使い回されたときの姿である。
    mkdirIfMissing(dir);
    writeFileSync(
      join(dir, `${child.pid}.json`),
      JSON.stringify({
        pid: child.pid,
        startedAt: "Mon Jan  1 00:00:00 2001",
        owner: { pid: gone, startedAt: "Mon Jan  1 00:00:00 2001" },
      }),
    );

    createProcessLedger({ dir }).reap();

    expect(await exitsWithin(child, 300)).toBe(false);
  });

  test("deletes the record of a process that does not match", async () => {
    const child = sleeper();
    const gone = await deadPid();
    mkdirIfMissing(dir);
    writeFileSync(
      join(dir, `${child.pid}.json`),
      JSON.stringify({
        pid: child.pid,
        startedAt: "Mon Jan  1 00:00:00 2001",
        owner: { pid: gone, startedAt: "Mon Jan  1 00:00:00 2001" },
      }),
    );

    createProcessLedger({ dir }).reap();

    expect(readdirSync(dir)).toEqual([]);
  });

  test("leaves a child of another server that is still running", async () => {
    const owner = sleeper();
    const child = sleeper();
    await record(createProcessLedger({ dir, self: owner.pid }), child.pid);

    createProcessLedger({ dir }).reap();

    expect(await exitsWithin(child, 300)).toBe(false);
  });

  test("keeps the record of a child of another server that is still running", async () => {
    const owner = sleeper();
    const child = sleeper();
    await record(createProcessLedger({ dir, self: owner.pid }), child.pid);

    createProcessLedger({ dir }).reap();

    expect(readdirSync(dir)).toEqual([`${child.pid}.json`]);
  });

  test("stops a child of a server that is gone", async () => {
    const owner = sleeper();
    const child = sleeper();
    await record(createProcessLedger({ dir, self: owner.pid }), child.pid);
    killProcessGroup(owner.pid);
    await owner.exited;

    createProcessLedger({ dir }).reap();

    expect(await exitsWithin(child, 3000)).toBe(true);
  });

  test("deletes the record of a child that already ended", async () => {
    const child = sleeper();
    await record(createProcessLedger({ dir }), child.pid);
    killProcessGroup(child.pid);
    await child.exited;

    createProcessLedger({ dir }).reap();

    expect(readdirSync(dir)).toEqual([]);
  });

  test("never stops the process group of the server itself", async () => {
    const gone = await deadPid();
    mkdirIfMissing(dir);
    const own = readStartTimes([process.pid])?.get(process.pid) ?? "";
    writeFileSync(
      join(dir, `${process.pid}.json`),
      JSON.stringify({
        pid: process.pid,
        startedAt: own,
        owner: { pid: gone, startedAt: "Mon Jan  1 00:00:00 2001" },
      }),
    );
    const stopped: number[] = [];

    createProcessLedger({
      dir,
      killGroup: (pgid) => stopped.push(pgid),
    }).reap();

    expect(stopped).toEqual([]);
  });

  test("deletes a record that cannot be read", () => {
    mkdirIfMissing(dir);
    writeFileSync(join(dir, "123.json"), "not json");

    createProcessLedger({ dir }).reap();

    expect(existsSync(join(dir, "123.json"))).toBe(false);
  });

  test("deletes a record whose name and pid differ", () => {
    mkdirIfMissing(dir);
    writeFileSync(
      join(dir, "123.json"),
      JSON.stringify({
        pid: 124,
        startedAt: "x",
        owner: { pid: 1, startedAt: "x" },
      }),
    );

    createProcessLedger({ dir }).reap();

    expect(existsSync(join(dir, "123.json"))).toBe(false);
  });

  test("ignores a file that is not a record", () => {
    mkdirIfMissing(dir);
    writeFileSync(join(dir, "notes.txt"), "keep");

    createProcessLedger({ dir }).reap();

    expect(existsSync(join(dir, "notes.txt"))).toBe(true);
  });

  test("stops nothing when the folder does not exist", () => {
    expect(createProcessLedger({ dir }).reap()).toBe(0);
  });

  test("keeps the records when the start time cannot be read", async () => {
    const child = sleeper();
    await record(createProcessLedger({ dir }), child.pid);

    createProcessLedger({ dir, startTimes: () => undefined }).reap();

    expect(readdirSync(dir)).toEqual([`${child.pid}.json`]);
  });

  test("records nothing when the start time cannot be read", async () => {
    const child = sleeper();

    const ledger = createProcessLedger({
      dir,
      startTimesAsync: async () => undefined,
    });
    ledger.record(child.pid);
    await ledger.settled();

    expect(existsSync(dir)).toBe(false);
  });

  test("reads the start time of the server only once", async () => {
    const asked: (readonly number[])[] = [];
    const ledger = createProcessLedger({
      dir,
      startTimesAsync: async (pids) => {
        asked.push(pids);
        return new Map(pids.map((pid) => [pid, "T"] as const));
      },
    });

    ledger.record(11);
    await ledger.settled();
    ledger.record(12);
    await ledger.settled();

    expect(asked).toEqual([[11, process.pid], [12]]);
  });

  test("does not write a record that was forgotten while the start time was read", async () => {
    const child = sleeper();
    const ledger = createProcessLedger({ dir });

    ledger.record(child.pid)();
    await ledger.settled();

    expect(existsSync(dir)).toBe(false);
  });

  test("does not fail the start of a child when the record cannot be written", async () => {
    const child = sleeper();
    writeFileSync(join(folder, "blocker"), "");
    const ledger = createProcessLedger({ dir: join(folder, "blocker", "x") });

    ledger.record(child.pid);

    expect(await ledger.settled()).toBeUndefined();
  });

  test("keeps the record readable only by the owner", async () => {
    const child = sleeper();

    await record(createProcessLedger({ dir }), child.pid);

    expect([
      statSync(dir).mode & 0o777,
      statSync(join(dir, `${child.pid}.json`)).mode & 0o777,
    ]).toEqual([0o700, 0o600]);
  });
});

describe("a registry that keeps a ledger", () => {
  test("records a command while it runs and forgets it when it ends", async () => {
    const registry = createProcessRegistry({
      ledger: createProcessLedger({ dir }),
    });
    const during: string[][] = [];

    await runCommandResult(["sleep", "0.3"], {
      cwd: folder,
      env: ENV,
      timeoutMs: 5000,
      registry,
    }).finally(() => {});
    during.push(existsSync(dir) ? readdirSync(dir) : []);

    expect(during).toEqual([[]]);
  });

  test("leaves a record while the command runs", async () => {
    const registry = createProcessRegistry({
      ledger: createProcessLedger({ dir }),
    });
    const running = runCommandResult(["sleep", "0.5"], {
      cwd: folder,
      env: ENV,
      timeoutMs: 5000,
      registry,
    });
    await Bun.sleep(150);
    const records = readdirSync(dir).length;
    await running;

    expect(records).toBe(1);
  });
});

function mkdirIfMissing(path: string): void {
  if (!existsSync(path)) {
    Bun.spawnSync(["mkdir", "-p", path]);
  }
}
