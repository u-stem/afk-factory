import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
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
  type LockHolder,
  lockPathOf,
  readHolder,
  removeOwnHolder,
  removeOwnHolderOf,
  takeDatabaseLock,
  writeHolder,
} from "@/server/infrastructure/db/database-lock";

// 本物の子のプロセスと、使い捨てのフォルダで、鍵の性質を確かめる。
// 鍵は、使い捨てのフォルダの中のファイルにだけ掛ける。ふだんの DB には、触れない。

const MODULE_PATH = join(import.meta.dir, "database-lock.ts");

// 鍵を取り、持ち主を書き、標準入力が閉じるまで持つ子のプロセス。取れなければ、持ち主を出して終わる。
const HOLDER_SCRIPT = `
import { acquireDatabaseLock, writeHolder } from ${JSON.stringify(MODULE_PATH)};
const result = acquireDatabaseLock(globalThis, process.env.LOCK_DB);
if (result.kind === "held") {
  console.log("HELD");
  process.exit(75);
}
writeHolder(result.lock, {
  pid: process.pid,
  startedAt: new Date().toISOString(),
  port: 4321,
  checkout: "/Users/example/repo",
  tag: null,
  commit: null,
});
console.log("READY");
await Bun.stdin.text();
`;

let dir: string;
let databasePath: string;
const children: Bun.Subprocess<"pipe", "pipe", "pipe">[] = [];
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

async function firstLine(child: Bun.Subprocess<"pipe", "pipe", "pipe">) {
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (!text.includes("\n")) {
    const chunk = await reader.read();
    if (chunk.done) break;
    text += decoder.decode(chunk.value, { stream: true });
  }
  reader.releaseLock();
  return text.trim();
}

function spawnHolder(path: string) {
  const child = Bun.spawn([process.execPath, "-e", HOLDER_SCRIPT], {
    env: { PATH: process.env["PATH"] ?? "", LOCK_DB: path },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  children.push(child);
  return child;
}

async function startHolder(path: string) {
  const child = spawnHolder(path);
  await firstLine(child);
  return child;
}

function take(path: string) {
  const result = takeDatabaseLock(path);
  if (result.kind === "acquired") taken.push(result.lock);
  return result;
}

describe("takeDatabaseLock with another process", () => {
  test("fails while the holder is alive", async () => {
    await startHolder(databasePath);

    expect(take(databasePath).kind).toBe("held");
  });

  test("fails at once, without waiting for the holder", async () => {
    await startHolder(databasePath);
    const started = performance.now();

    take(databasePath);

    expect(performance.now() - started).toBeLessThan(500);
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
    const lines = await Promise.all([firstLine(first), firstLine(second)]);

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

  test("keeps the first lock when the refused connection is closed", () => {
    take(databasePath);
    take(databasePath);

    expect(take(databasePath).kind).toBe("held");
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

    expect(() => takeDatabaseLock(databasePath)).toThrow();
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

    expect(await firstLine(second)).toBe("HELD");
  });

  test("fails loudly when the database path changed", () => {
    const host = {};
    const first = acquireDatabaseLock(host, databasePath);
    if (first.kind === "acquired") taken.push(first.lock);

    expect(() => acquireDatabaseLock(host, join(dir, "other.db"))).toThrow(
      DatabasePathChangedError,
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
