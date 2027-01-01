import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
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

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { waitForPid } from "@/server/infrastructure/process/pid-file.test-support";
import {
  createProcessLedger,
  readProcessTable,
  readProcessTableAsync,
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

// 実際の子が消えるのを待つ上限(ミリ秒)。負荷が高いと、終了の回収が遅れる。
// 待ちの合計より、テスト1つの上限を長くする(既定の5秒では、待つ前に切れる)。
const GONE_WAIT_MS = 10_000;
setDefaultTimeout(30_000);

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

// 偽の `ps`。`PATH` の先頭に置いて、呼び出しが失敗したときの姿を作る。
function fakePs(script: string): void {
  placeFakeCommand(join(folder, "ps"), script);
}

// 偽の `ps` だけを `PATH` に置く間、`body` を動かす。
async function withPath(body: () => Promise<void> | void): Promise<void> {
  const path = process.env["PATH"];
  process.env["PATH"] = folder;
  try {
    await body();
  } finally {
    if (path === undefined) delete process.env["PATH"];
    else process.env["PATH"] = path;
  }
}

describe("readProcessTable", () => {
  test("reads the start time of the server in the format of ps", () => {
    expect(
      readProcessTable(process.pid)?.find((info) => info.pid === process.pid)
        ?.startedAt,
    ).toMatch(/^[A-Z][a-z]{2} [A-Z][a-z]{2} +\d+ \d\d:\d\d:\d\d \d{4}$/);
  });

  test("reads the process group of a child that leads its own group", () => {
    const child = sleeper();

    expect(
      readProcessTable(process.pid)?.find((info) => info.pid === child.pid)
        ?.pgid,
    ).toBe(child.pid);
  });

  test("reads the same text every time for the same process", () => {
    const startedAt = () =>
      readProcessTable(process.pid)?.find((info) => info.pid === process.pid)
        ?.startedAt;

    expect(startedAt()).toBe(startedAt());
  });

  test("leaves out a pid that is not running", async () => {
    const gone = await deadPid();

    expect(
      readProcessTable(process.pid)?.some((info) => info.pid === gone),
    ).toBe(false);
  });

  test("tells that it could not ask when ps is not found", async () => {
    await withPath(() => {
      expect(readProcessTable(process.pid)).toBeUndefined();
    });
  });

  test("tells that it could not ask when ps exits with an error", async () => {
    fakePs(
      `echo "  ${process.pid}  ${process.pid} Mon Jan  1 00:00:00 2001"; exit 1`,
    );

    await withPath(() => {
      expect(readProcessTable(process.pid)).toBeUndefined();
    });
  });

  test("tells that it could not ask when ps prints nothing", async () => {
    fakePs("exit 0");

    await withPath(() => {
      expect(readProcessTable(process.pid)).toBeUndefined();
    });
  });

  test("tells that it could not ask when the server itself is not in the output", async () => {
    fakePs('echo "    1     1 Mon Jan  1 00:00:00 2001"');

    await withPath(() => {
      expect(readProcessTable(process.pid)).toBeUndefined();
    });
  });
});

describe("readProcessTableAsync", () => {
  test("reads the server and a child as the synchronous read does", async () => {
    const child = sleeper();
    const fromAsync = await readProcessTableAsync(process.pid);
    const sync = readProcessTable(process.pid);

    expect(
      [child.pid, process.pid].map((pid) =>
        fromAsync?.find((i) => i.pid === pid),
      ),
    ).toEqual(
      [child.pid, process.pid].map((pid) => sync?.find((i) => i.pid === pid)),
    );
  });

  test("tells that it could not ask when ps is not found", async () => {
    await withPath(async () => {
      expect(await readProcessTableAsync(process.pid)).toBeUndefined();
    });
  });

  test("tells that it could not ask when ps exits with an error", async () => {
    fakePs(
      `echo "  ${process.pid}  ${process.pid} Mon Jan  1 00:00:00 2001"; exit 1`,
    );

    await withPath(async () => {
      expect(await readProcessTableAsync(process.pid)).toBeUndefined();
    });
  });

  test("tells that it could not ask when ps prints nothing", async () => {
    fakePs("exit 0");

    await withPath(async () => {
      expect(await readProcessTableAsync(process.pid)).toBeUndefined();
    });
  });
});

// 長が先に終わって、子孫だけが同じプロセスグループに残る姿。
// 長の `sh` は、眠る孫を背景で起動して、その pid を書き、`release` が合図のファイルを作るまで待ってから終わる。孫は、長と同じプロセスグループに残る。
async function leaderWithOrphan() {
  const pidFile = join(folder, "orphan.pid");
  const leader = startCommand(
    [
      "sh",
      "-c",
      `sleep 60 & echo $! > "${pidFile}"; while [ ! -e "${folder}/go" ]; do sleep 0.05; done`,
    ],
    { cwd: folder, env: ENV },
  );
  if (leader === undefined) throw new Error("sh did not start");
  started.push(leader);
  const orphan = await waitForPid(pidFile);
  const release = () => writeFileSync(join(folder, "go"), "");
  return { leader, orphan, release };
}

// プロセスが、最長 `waitMs` ミリ秒のうちに消えるか。孤児は親に回収されるまで、少しの間、残る。
async function disappearsWithin(pid: number, waitMs: number): Promise<boolean> {
  const giveUpAt = Date.now() + waitMs;
  for (;;) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    if (Date.now() >= giveUpAt) return false;
    await Bun.sleep(20);
  }
}

describe("createProcessLedger", () => {
  test("stops a child of the previous evaluation of this very server", async () => {
    // 評価し直したサーバーは、同じ pid と起動時刻を持つ。前の評価の記録も、自分の記録として止める。
    const child = sleeper();
    await record(createProcessLedger({ dir, self: process.pid }), child.pid);

    createProcessLedger({ dir, self: process.pid }).reap();

    expect(await exitsWithin(child, GONE_WAIT_MS)).toBe(true);
  });

  test("stops the members of a group whose leader already ended", async () => {
    const { leader, orphan, release } = await leaderWithOrphan();
    await record(createProcessLedger({ dir }), leader.pid);
    release();
    await leader.exited;

    createProcessLedger({ dir }).reap();

    expect(await disappearsWithin(orphan, GONE_WAIT_MS)).toBe(true);
  });

  test("counts a group that only has members left", async () => {
    const { leader, release } = await leaderWithOrphan();
    await record(createProcessLedger({ dir }), leader.pid);
    release();
    await leader.exited;

    expect(createProcessLedger({ dir }).reap()).toBe(1);
  });

  test("deletes the record of a group whose leader ended and that has no members", async () => {
    const child = sleeper();
    await record(createProcessLedger({ dir }), child.pid);
    killProcessGroup(child.pid);
    await child.exited;
    const stopped: number[] = [];

    createProcessLedger({
      dir,
      killGroup: (pgid) => stopped.push(pgid),
    }).reap();

    expect([stopped, readdirSync(dir)]).toEqual([[], []]);
  });

  test("stops nothing when the leader pid was reused, though its group has members", async () => {
    const { leader, orphan } = await leaderWithOrphan();
    // 長の pid を、別のプロセスが使い回した姿。起動時刻が違う。
    mkdirIfMissing(dir);
    writeFileSync(
      join(dir, `${leader.pid}.json`),
      JSON.stringify({
        pid: leader.pid,
        startedAt: "Mon Jan  1 00:00:00 2001",
        owner: { pid: await deadPid(), startedAt: "Mon Jan  1 00:00:00 2001" },
      }),
    );

    createProcessLedger({ dir }).reap();

    expect(await disappearsWithin(orphan, 300)).toBe(false);
  });

  test("stops a child that survived the death of the server", async () => {
    const child = sleeper();
    await record(createProcessLedger({ dir }), child.pid);

    createProcessLedger({ dir }).reap();

    expect(await exitsWithin(child, GONE_WAIT_MS)).toBe(true);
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

    expect(await exitsWithin(child, GONE_WAIT_MS)).toBe(true);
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
    const own =
      readProcessTable(process.pid)?.find((info) => info.pid === process.pid)
        ?.startedAt ?? "";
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

  test("keeps the records when ps cannot be read", async () => {
    const child = sleeper();
    await record(createProcessLedger({ dir }), child.pid);

    createProcessLedger({ dir, processes: () => undefined }).reap();

    expect(readdirSync(dir)).toEqual([`${child.pid}.json`]);
  });

  test("records nothing when ps cannot be read", async () => {
    const child = sleeper();

    const ledger = createProcessLedger({
      dir,
      processesAsync: async () => undefined,
    });
    ledger.record(child.pid);
    await ledger.settled();

    expect(existsSync(dir)).toBe(false);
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
    // 記録が現れるのを確かめるまで、終わらない命令。待つ時間を、負荷に合わせて決めないため。
    const go = join(folder, "go");
    const running = runCommandResult(
      ["sh", "-c", `while [ ! -e "${go}" ]; do sleep 0.05; done`],
      { cwd: folder, env: ENV, timeoutMs: 20_000, registry },
    );
    const giveUpAt = Date.now() + GONE_WAIT_MS;
    while (
      (!existsSync(dir) || readdirSync(dir).length === 0) &&
      Date.now() < giveUpAt
    ) {
      await Bun.sleep(20);
    }
    const records = existsSync(dir) ? readdirSync(dir).length : 0;
    writeFileSync(go, "");
    await running;

    expect(records).toBe(1);
  });
});

function mkdirIfMissing(path: string): void {
  if (!existsSync(path)) {
    Bun.spawnSync(["mkdir", "-p", path]);
  }
}
