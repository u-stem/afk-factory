import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  acquireDatabaseLock,
  type DatabaseLock,
  DatabasePathChangedError,
  holderPathOf,
  isProcessAlive,
  LockFileUnusableError,
  type LockHolder,
  lockPathOf,
  readHolder,
  readLiveHolder,
  removeOwnHolder,
  removeOwnHolderOf,
  takeDatabaseLock,
  type TakeOptions,
  writeHolder,
  writeHolderOrWarn,
} from "@/server/infrastructure/db/database-lock";
import {
  firstLineOf,
  spawnLockHolder,
} from "@/server/infrastructure/db/database-lock.test-support";

// 本物の子のプロセスと、使い捨てのフォルダで、鍵の性質を確かめる。
// 鍵は、使い捨てのフォルダの中のファイルにだけ掛ける。ふだんの DB には、触れない。

let dir: string;
let databasePath: string;
const children: Pick<Bun.Subprocess, "kill">[] = [];
const taken: DatabaseLock[] = [];

beforeEach(() => {
  // macOS の `/var` は `/private/var` へのリンクなので、たどった先で作る。
  dir = realpathSync(mkdtempSync(join(tmpdir(), "afk-factory-lock-")));
  databasePath = join(dir, "afk-factory.db");
});

afterEach(() => {
  for (const child of children.splice(0)) {
    // 止まっているプロセスは、SIGKILL を受ける前に、再開させる。
    child.kill("SIGCONT");
    child.kill("SIGKILL");
  }
  for (const lock of taken.splice(0)) lock.connection.close();
  rmSync(dir, { recursive: true, force: true });
});

function spawnHolder(path: string) {
  const child = spawnLockHolder(path);
  children.push(child);
  return child;
}

async function startHolder(path: string) {
  const child = spawnHolder(path);
  await firstLineOf(child);
  return child;
}

// 取り直さない。「使用中」の確かめを、すぐに終わらせるため。取り直しは、専用の節で確かめる。
function take(path: string, options: TakeOptions = { attempts: 1 }) {
  const result = takeDatabaseLock(path, options);
  if (result.kind === "acquired") taken.push(result.lock);
  return result;
}

describe("takeDatabaseLock with another process", () => {
  test("fails while the holder is alive", async () => {
    await startHolder(databasePath);

    expect(take(databasePath).kind).toBe("held");
  });

  test("gives up well under a second when the holder really holds it", async () => {
    await startHolder(databasePath);
    const started = performance.now();

    take(databasePath, {});

    expect(performance.now() - started).toBeLessThan(1000);
  });

  test("tells who holds it", async () => {
    const child = await startHolder(databasePath);

    expect(readHolder(databasePath)?.pid).toBe(child.pid);
  });

  test("returns the holder in the result", async () => {
    const child = await startHolder(databasePath);
    const result = take(databasePath);

    expect(result.kind === "held" && result.holder?.pid).toBe(child.pid);
  });

  test("still fails while the holder is suspended", async () => {
    const child = await startHolder(databasePath);
    child.kill("SIGSTOP");

    expect(take(databasePath).kind).toBe("held");
  });

  test("succeeds once the holder was killed", async () => {
    const child = await startHolder(databasePath);
    child.kill("SIGKILL");
    await child.exited;

    expect(take(databasePath).kind).toBe("acquired");
  });

  test("succeeds once the holder exited normally", async () => {
    const child = await startHolder(databasePath);
    await child.stdin.end();
    await child.exited;

    expect(take(databasePath).kind).toBe("acquired");
  });

  test("lets only one of two processes started together hold it", async () => {
    const first = spawnHolder(databasePath);
    const second = spawnHolder(databasePath);
    const lines = await Promise.all([firstLineOf(first), firstLineOf(second)]);

    expect(lines.toSorted()).toEqual(["HELD", "READY"]);
  });

  test("makes the second process exit with a code of its own", async () => {
    await startHolder(databasePath);
    const second = spawnHolder(databasePath);

    expect(await second.exited).toBe(75);
  });
});

describe("takeDatabaseLock in this process", () => {
  test("fails for a second connection in the same process", () => {
    take(databasePath);

    expect(take(databasePath).kind).toBe("held");
  });

  test("keeps the first lock when the refused connection is closed", async () => {
    take(databasePath);
    take(databasePath);
    const second = spawnHolder(databasePath);

    expect(await firstLineOf(second)).toBe("HELD");
  });

  test("creates only the lock file, with mode 0600", () => {
    take(databasePath);

    expect(readdirSync(dir)).toEqual(["afk-factory.db.lock"]);
  });

  test("restricts the lock file to its owner", () => {
    take(databasePath);

    expect(statSync(lockPathOf(databasePath)).mode & 0o777).toBe(0o600);
  });

  test("does not create the database itself", () => {
    take(databasePath);

    expect(existsSync(databasePath)).toBe(false);
  });

  test("leaves no journal behind after the lock was released", () => {
    const result = take(databasePath);
    if (result.kind === "acquired") result.lock.connection.close();
    taken.length = 0;

    expect(readdirSync(dir)).toEqual(["afk-factory.db.lock"]);
  });

  test("is taken again after the connection closed", () => {
    const result = take(databasePath);
    if (result.kind === "acquired") result.lock.connection.close();
    taken.length = 0;

    expect(take(databasePath).kind).toBe("acquired");
  });

  test("takes a lock file that already exists with another mode", () => {
    writeFileSync(lockPathOf(databasePath), "", { mode: 0o644 });

    expect(take(databasePath).kind).toBe("acquired");
  });

  test("rejects a lock file that is not a database", () => {
    writeFileSync(lockPathOf(databasePath), "this is not a database file");

    expect(() => takeDatabaseLock(databasePath)).toThrow(LockFileUnusableError);
  });

  test("tells where the lock file is and what to do when it cannot be used", () => {
    writeFileSync(lockPathOf(databasePath), "this is not a database file");

    expect(() => takeDatabaseLock(databasePath)).toThrow(
      `The lock file cannot be used: ${lockPathOf(databasePath)}. If no server is running, delete it and ${lockPathOf(databasePath)}.json.`,
    );
  });

  test("rejects a database whose folder is a file", () => {
    const notFolder = join(dir, "not-a-folder");
    writeFileSync(notFolder, "");

    expect(() => takeDatabaseLock(join(notFolder, "afk-factory.db"))).toThrow(
      LockFileUnusableError,
    );
  });

  test("refuses a second process on an existing lock file with user_version 1", async () => {
    const first = take(databasePath);
    if (first.kind === "acquired") first.lock.connection.close();
    taken.length = 0;
    await startHolder(databasePath);

    expect(take(databasePath).kind).toBe("held");
  });

  test("sets user_version of a new lock file to 1", () => {
    const result = take(databasePath);

    expect(
      result.kind === "acquired" &&
        result.lock.connection.query("PRAGMA user_version").get(),
    ).toEqual({ user_version: 1 });
  });

  test("leaves a higher user_version as it is", () => {
    const writer = new Database(lockPathOf(databasePath));
    writer.run("PRAGMA user_version = 7");
    writer.close();
    const result = take(databasePath);

    expect(
      result.kind === "acquired" &&
        result.lock.connection.query("PRAGMA user_version").get(),
    ).toEqual({ user_version: 7 });
  });
});

describe("the holder file", () => {
  function acquired(): DatabaseLock {
    const result = take(databasePath);
    if (result.kind !== "acquired") throw new Error("the lock was not taken");
    return result.lock;
  }

  const holder: LockHolder = {
    pid: process.pid,
    startedAt: "2026-12-18T01:02:03.000Z",
    port: 23500,
    checkout: "/Users/example/repo",
    tag: "v1.2.3",
    commit: null,
  };

  test("is written atomically with mode 0600", () => {
    writeHolder(acquired(), holder);

    expect(statSync(holderPathOf(databasePath)).mode & 0o777).toBe(0o600);
  });

  test("can be read back", () => {
    writeHolder(acquired(), holder);

    expect(readHolder(databasePath)).toEqual(holder);
  });

  test("leaves no temporary file behind", () => {
    writeHolder(acquired(), holder);

    expect(readdirSync(dir).toSorted()).toEqual([
      "afk-factory.db.lock",
      "afk-factory.db.lock.json",
    ]);
  });

  test("is unknown when the file is missing", () => {
    expect(readHolder(databasePath)).toBeUndefined();
  });

  test("is unknown when the file is garbage", () => {
    writeFileSync(holderPathOf(databasePath), "{garbage");

    expect(readHolder(databasePath)).toBeUndefined();
  });

  test("left by a dead holder does not stop a start", () => {
    writeFileSync(holderPathOf(databasePath), JSON.stringify(holder));

    expect(take(databasePath).kind).toBe("acquired");
  });

  test("left by a dead holder is overwritten by the next holder", () => {
    writeFileSync(
      holderPathOf(databasePath),
      JSON.stringify({ ...holder, pid: 1 }),
    );
    writeHolder(acquired(), holder);

    expect(readHolder(databasePath)?.pid).toBe(process.pid);
  });

  test("is removed by its owner", () => {
    const lock = acquired();
    writeHolder(lock, holder);
    removeOwnHolder(lock);

    expect(existsSync(holderPathOf(databasePath))).toBe(false);
  });

  test("is kept when another holder replaced it", () => {
    const lock = acquired();
    writeHolder(lock, holder);
    writeFileSync(
      holderPathOf(databasePath),
      JSON.stringify({ ...holder, pid: process.pid + 1 }),
    );
    removeOwnHolder(lock);

    expect(existsSync(holderPathOf(databasePath))).toBe(true);
  });

  // 持ち主が終わった後に、同じ pid を、別のサーバーが使うことがある。
  test("is kept when a later process with the same pid replaced it", () => {
    const lock = acquired();
    writeHolder(lock, holder);
    writeFileSync(
      holderPathOf(databasePath),
      JSON.stringify({ ...holder, startedAt: "2026-12-19T00:00:00.000Z" }),
    );
    removeOwnHolder(lock);

    expect(existsSync(holderPathOf(databasePath))).toBe(true);
  });

  test("is kept when it is unreadable", () => {
    const lock = acquired();
    writeHolder(lock, holder);
    writeFileSync(holderPathOf(databasePath), "{garbage");
    removeOwnHolder(lock);

    expect(existsSync(holderPathOf(databasePath))).toBe(true);
  });

  test("is not removed before it was written", () => {
    const lock = acquired();
    writeFileSync(holderPathOf(databasePath), JSON.stringify(holder));
    removeOwnHolder(lock);

    expect(existsSync(holderPathOf(databasePath))).toBe(true);
  });
});

describe("acquireDatabaseLock", () => {
  test("takes no lock for an in-memory database", () => {
    expect(acquireDatabaseLock({}, ":memory:").kind).toBe("in-memory");
  });

  test("takes the lock the first time", () => {
    const host = {};
    const result = acquireDatabaseLock(host, databasePath);
    if (result.kind === "acquired") taken.push(result.lock);

    expect(result.kind).toBe("acquired");
  });

  test("reuses the same lock when the module is evaluated again", () => {
    const host = {};
    const first = acquireDatabaseLock(host, databasePath);
    const second = acquireDatabaseLock(host, databasePath);
    if (first.kind === "acquired") taken.push(first.lock);

    expect(
      second.kind === "acquired" &&
        first.kind === "acquired" &&
        second.lock === first.lock,
    ).toBe(true);
  });

  test("keeps holding the lock across evaluations", async () => {
    const host = {};
    const first = acquireDatabaseLock(host, databasePath);
    if (first.kind === "acquired") taken.push(first.lock);
    acquireDatabaseLock(host, databasePath);
    const second = spawnHolder(databasePath);

    expect(await firstLineOf(second)).toBe("HELD");
  });

  test("fails loudly when the database path changed", () => {
    const host = {};
    const first = acquireDatabaseLock(host, databasePath);
    if (first.kind === "acquired") taken.push(first.lock);

    expect(() => acquireDatabaseLock(host, join(dir, "other.db"))).toThrow(
      DatabasePathChangedError,
    );
  });

  test("tells that the lock file cannot be used when the folder of the database cannot be made", () => {
    const notFolder = join(dir, "not-a-folder");
    writeFileSync(notFolder, "");

    expect(() => acquireDatabaseLock({}, join(notFolder, "a", "x.db"))).toThrow(
      `The lock file cannot be used: ${join(notFolder, "a", "x.db")}.lock. If no server is running, delete it and ${join(notFolder, "a", "x.db")}.lock.json.`,
    );
  });

  test("creates the folder of the database", () => {
    const nested = join(dir, "a", "b", "afk-factory.db");
    const result = acquireDatabaseLock({}, nested);
    if (result.kind === "acquired") taken.push(result.lock);

    expect(existsSync(lockPathOf(nested))).toBe(true);
  });

  test("makes two spellings of one database share a lock", () => {
    mkdirSync(join(dir, "real"));
    symlinkSync(join(dir, "real"), join(dir, "link"));
    const first = acquireDatabaseLock({}, join(dir, "real", "afk-factory.db"));
    if (first.kind === "acquired") taken.push(first.lock);

    expect(
      acquireDatabaseLock({}, join(dir, "link", "afk-factory.db")).kind,
    ).toBe("held");
  });

  test("makes a database that is itself a link share the lock of its target", () => {
    mkdirSync(join(dir, "real"));
    writeFileSync(join(dir, "real", "afk-factory.db"), "");
    symlinkSync(join(dir, "real", "afk-factory.db"), join(dir, "link.db"));
    const first = acquireDatabaseLock({}, join(dir, "real", "afk-factory.db"));
    if (first.kind === "acquired") taken.push(first.lock);

    expect(acquireDatabaseLock({}, join(dir, "link.db")).kind).toBe("held");
  });
});

describe("removeOwnHolderOf", () => {
  test("removes the holder file of the lock kept in the host", () => {
    const host = {};
    const result = acquireDatabaseLock(host, databasePath);
    if (result.kind !== "acquired") throw new Error("the lock was not taken");
    taken.push(result.lock);
    writeHolder(result.lock, {
      pid: process.pid,
      startedAt: "2026-12-18T01:02:03.000Z",
      port: null,
      checkout: "/Users/example/repo",
      tag: null,
      commit: null,
    });
    removeOwnHolderOf(host);

    expect(existsSync(holderPathOf(result.lock.databasePath))).toBe(false);
  });

  test("does nothing when no lock was taken", () => {
    expect(removeOwnHolderOf({})).toBeUndefined();
  });
});

describe("takeDatabaseLock when the lock is busy for a moment", () => {
  function holdHere(): DatabaseLock {
    const result = take(databasePath);
    if (result.kind !== "acquired") throw new Error("the lock was not taken");
    return result.lock;
  }

  test("tries again, with a pause between the tries, and then reports held", () => {
    holdHere();
    const pauses: number[] = [];
    const result = takeDatabaseLock(databasePath, {
      pause: (ms) => pauses.push(ms),
      random: () => 0.5,
    });

    expect([result.kind, pauses]).toEqual(["held", [65, 65, 65, 65, 65]]);
  });

  test("keeps every pause between 30 and 100 milliseconds", () => {
    holdHere();
    const pauses: number[] = [];
    takeDatabaseLock(databasePath, {
      attempts: 40,
      pause: (ms) => pauses.push(ms),
      random: (() => {
        let next = 0;
        return () => {
          next = (next + 0.13) % 1;
          return next;
        };
      })(),
    });

    expect(pauses.every((ms) => ms >= 30 && ms < 100)).toBe(true);
  });

  test("does not pause when it is asked to try once", () => {
    holdHere();
    const pauses: number[] = [];
    takeDatabaseLock(databasePath, {
      attempts: 1,
      pause: (ms) => pauses.push(ms),
    });

    expect(pauses).toEqual([]);
  });

  test("takes the lock when the holder lets go during the tries", () => {
    const first = holdHere();
    const result = takeDatabaseLock(databasePath, {
      pause: () => {
        first.connection.close();
        taken.length = 0;
      },
    });
    if (result.kind === "acquired") taken.push(result.lock);

    expect(result.kind).toBe("acquired");
  });

  test("absorbs a single read-only probe in another process that holds a shared lock for a moment", async () => {
    const first = holdHere();
    first.connection.close();
    taken.length = 0;
    // CLI の調べ方と同じ。読み取り専用で開き、共有ロックを求めたまま、待つ。
    const probe = Bun.spawn(
      [
        process.execPath,
        "-e",
        `import { Database } from "bun:sqlite";
const db = new Database(process.env.LOCK_FILE, { readonly: true });
db.run("BEGIN");
db.query("SELECT count(*) FROM sqlite_master").get();
console.log("SHARED");
await Bun.sleep(60000);`,
      ],
      {
        env: {
          PATH: process.env["PATH"] ?? "",
          LOCK_FILE: lockPathOf(databasePath),
        },
        stdout: "pipe",
        stderr: "ignore",
      },
    );
    children.push(probe);
    const reader = probe.stdout.getReader();
    await reader.read();
    reader.releaseLock();
    const result = takeDatabaseLock(databasePath, {
      pause: () => {
        // 調べる側が終わるのは、一瞬である。プロセスが消えて、OS がロックを外すまで、待つ。
        probe.kill("SIGKILL");
        Bun.sleepSync(100);
      },
    });
    if (result.kind === "acquired") taken.push(result.lock);

    expect(result.kind).toBe("acquired");
  });

  test("always lets exactly one of two synchronised starts win", async () => {
    // 同じ瞬間に取りにきた2つが、互いの一瞬の共有ロックで、どちらも断られないことを、30組で確かめる。
    const first = take(databasePath);
    if (first.kind === "acquired") first.lock.connection.close();
    taken.length = 0;
    const wrong: string[] = [];
    for (let pair = 0; pair < 30; pair += 1) {
      const folder = mkdtempSync(join(dir, "pair-"));
      const path = join(folder, "afk-factory.db");
      const existing = takeDatabaseLock(path, { attempts: 1 });
      if (existing.kind === "acquired") existing.lock.connection.close();
      const gate = join(folder, "go");
      const a = spawnLockHolder(path, { gate });
      const b = spawnLockHolder(path, { gate });
      children.push(a, b);
      await Promise.all([firstLineOf(a), firstLineOf(b)]);
      writeFileSync(gate, "");
      const outcome = (await Promise.all([firstLineOf(a), firstLineOf(b)]))
        .toSorted()
        .join("+");
      if (outcome !== "HELD+READY") wrong.push(`${pair}: ${outcome}`);
      a.kill("SIGKILL");
      b.kill("SIGKILL");
      await Promise.all([a.exited, b.exited]);
    }

    expect(wrong).toEqual([]);
  }, 120_000);
});

describe("a holder file of a process that is gone", () => {
  const HOLDER: LockHolder = {
    pid: 1,
    startedAt: "2026-12-18T01:02:03.000Z",
    port: 23500,
    checkout: "/Users/example/repo",
    tag: null,
    commit: null,
  };

  async function deadPid(): Promise<number> {
    const child = Bun.spawn([process.execPath, "-e", ""], {
      stdout: "ignore",
      stderr: "ignore",
    });
    await child.exited;
    return child.pid;
  }

  test("is not shown as the holder of a lock that someone else holds", async () => {
    const child = await startHolder(databasePath);
    writeFileSync(
      holderPathOf(databasePath),
      JSON.stringify({ ...HOLDER, pid: await deadPid() }),
    );
    child.kill("SIGCONT");
    const result = take(databasePath);

    expect(result).toEqual({ kind: "held", holder: undefined });
  });

  test("is shown when its process is alive", async () => {
    const child = await startHolder(databasePath);

    expect(readLiveHolder(databasePath)?.pid).toBe(child.pid);
  });

  test("is not shown when the check says that the process is gone", async () => {
    await startHolder(databasePath);

    expect(readLiveHolder(databasePath, () => false)).toBeUndefined();
  });

  test("counts this process as alive", () => {
    expect(isProcessAlive(process.pid)).toBe(true);
  });

  test("counts a process that exited as gone", async () => {
    expect(isProcessAlive(await deadPid())).toBe(false);
  });

  test("counts a process of another user as alive", () => {
    // pid 1 は、別のユーザーのプロセスなので、信号を送れない(EPERM)。生きているものとして扱う。
    expect(isProcessAlive(1)).toBe(true);
  });
});

describe("writing the holder file", () => {
  const HOLDER: LockHolder = {
    pid: process.pid,
    startedAt: "2026-12-18T01:02:03.000Z",
    port: null,
    checkout: "/Users/example/repo",
    tag: null,
    commit: null,
  };

  function lockHere(): DatabaseLock {
    const result = take(databasePath);
    if (result.kind !== "acquired") throw new Error("the lock was not taken");
    return result.lock;
  }

  test("warns once and goes on when the target cannot be written", () => {
    const lock = lockHere();
    // 置き換え先がフォルダだと、置き換えに失敗する。
    mkdirSync(holderPathOf(databasePath));
    const warnings: string[] = [];
    writeHolderOrWarn(lock, HOLDER, (message) => warnings.push(message));

    expect(warnings).toHaveLength(1);
  });

  test("names the file in the warning", () => {
    const lock = lockHere();
    mkdirSync(holderPathOf(databasePath));
    const warnings: string[] = [];
    writeHolderOrWarn(lock, HOLDER, (message) => warnings.push(message));

    expect(warnings[0]).toContain(holderPathOf(databasePath));
  });

  test("leaves no temporary file behind when the replacing failed", () => {
    const lock = lockHere();
    mkdirSync(holderPathOf(databasePath));
    writeHolderOrWarn(lock, HOLDER, () => undefined);

    expect(readdirSync(dir).toSorted()).toEqual([
      "afk-factory.db.lock",
      "afk-factory.db.lock.json",
    ]);
  });

  test("does not warn when it can write", () => {
    const warnings: string[] = [];
    writeHolderOrWarn(lockHere(), HOLDER, (message) => warnings.push(message));

    expect(warnings).toEqual([]);
  });

  test("does not take the holder for written when it failed", () => {
    const lock = lockHere();
    mkdirSync(holderPathOf(databasePath));
    writeHolderOrWarn(lock, HOLDER, () => undefined);

    expect(lock.holder).toBeUndefined();
  });

  test("warns when the temporary file cannot be written", () => {
    const lock = lockHere();
    // 一時ファイルの場所がフォルダだと、書けない。権限に頼らないので、root でも同じである。
    mkdirSync(`${holderPathOf(databasePath)}.${HOLDER.pid}.tmp`);
    const warnings: string[] = [];
    writeHolderOrWarn(lock, HOLDER, (message) => warnings.push(message));

    expect(warnings).toHaveLength(1);
  });
});

// 不変条件: このプロセスの中で、鍵のファイルを開くのは、SQLite の接続だけである。
// Linux のロックは、プロセスとファイルごとの POSIX の助言ロックで、同じプロセスのどの記述子を閉じても外れる。
// SQLite は、自分の記述子を守る。生の記述子は、守られない。
// 観察した動き: Linux では、生の記述子を閉じると、鍵が外れた。macOS(APFS)では、鍵が残った。macOS の理由は、確かめていない。
// 下のテストは、観察した動きを、プラットフォームごとに、そのまま確かめる。どちらも飛ばさない。
const RAW_CLOSE_DROPS_THE_LOCK = process.platform === "linux";

describe("the lock after this process opened and closed the lock file again", () => {
  test(
    RAW_CLOSE_DROPS_THE_LOCK
      ? "is dropped by closing a raw file descriptor on Linux, which is why only SQLite may open the lock file"
      : "survives closing a raw file descriptor on this platform, although it does not on Linux",
    async () => {
      take(databasePath);
      closeSync(openSync(lockPathOf(databasePath), "r"));
      const second = spawnHolder(databasePath);

      expect(await firstLineOf(second)).toBe(
        RAW_CLOSE_DROPS_THE_LOCK ? "READY" : "HELD",
      );
    },
  );

  test("is still held after a read-only SQLite connection was opened and closed", async () => {
    take(databasePath);
    const reader = new Database(lockPathOf(databasePath), { readonly: true });
    try {
      reader.query("SELECT count(*) FROM sqlite_master").get();
    } catch {
      // 排他ロックを持つ接続が同じプロセスにいるので、読めなくてもよい。開いて閉じることが、確かめたいことである。
    }
    reader.close();
    const second = spawnHolder(databasePath);

    expect(await firstLineOf(second)).toBe("HELD");
  });

  test("is still held after a second take of the lock in this process", async () => {
    take(databasePath);
    take(databasePath);
    take(databasePath);
    const second = spawnHolder(databasePath);

    expect(await firstLineOf(second)).toBe("HELD");
  });
});

// 記述子を開く道具を、鍵のモジュールと作り直しの道具に、置かない。
// 鍵のファイルを、SQLite 以外で開くと、Linux では、鍵が外れる。コメントは、見ない。
describe("the code that handles the lock file", () => {
  const FILES = [
    "database-lock.ts",
    "../../../../tools/db/reset-database.ts",
  ] as const;
  const FORBIDDEN = [
    "openSync",
    "closeSync",
    "createReadStream",
    "createWriteStream",
    "fs/promises",
    "Bun.file(",
    "Bun.write(",
    "readSync",
    "writeSync",
  ] as const;

  async function codeOf(file: string): Promise<string> {
    const source = await Bun.file(join(import.meta.dir, file)).text();
    return source
      .split("\n")
      .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
      .join("\n");
  }

  test.each(FILES)(
    "%s does not use a function that opens a descriptor",
    async (file) => {
      const code = await codeOf(file);

      expect(FORBIDDEN.filter((name) => code.includes(name))).toEqual([]);
    },
  );

  test("the module still imports what it needs from node:fs, and no open function", async () => {
    const code = await codeOf("database-lock.ts");
    const names = /import \{([^}]*)\} from "node:fs"/.exec(code)?.[1] ?? "";

    expect(
      names
        .split(",")
        .map((name) => name.trim())
        .filter((name) => name !== ""),
    ).toEqual([
      "chmodSync",
      "mkdirSync",
      "readFileSync",
      "realpathSync",
      "renameSync",
      "rmSync",
      "writeFileSync",
    ]);
  });
});
