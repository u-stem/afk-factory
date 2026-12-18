import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DATA_LOCKED_EXIT_CODE,
  holderPathOf,
  lockPathOf,
  probeDataLock,
} from "@/cli/service/data-lock";
import {
  acquireDatabaseLock,
  DATA_LOCKED_EXIT_CODE as SERVER_EXIT_CODE,
  type DatabaseLock,
  holderPathOf as serverHolderPathOf,
  type LockHolder,
  lockPathOf as serverLockPathOf,
  writeHolder,
} from "@/server/infrastructure/db/database-lock";
import {
  type LockHolderProcess,
  startLockHolder,
} from "@/server/infrastructure/db/database-lock.test-support";

// 層の規則で、CLI は server の内側を import できない。鍵の調べ方は、CLI に写している。
// 写しが、サーバーの鍵と食い違っていないかを、本物のファイルと子のプロセスで突き合わせる。

let dir: string;
let databasePath: string;
const children: LockHolderProcess[] = [];
const taken: DatabaseLock[] = [];

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "afk-factory-data-lock-")));
  databasePath = join(dir, "afk-factory.db");
});

afterEach(() => {
  for (const child of children.splice(0)) {
    child.kill("SIGCONT");
    child.kill("SIGKILL");
  }
  for (const lock of taken.splice(0)) lock.connection.close();
  rmSync(dir, { recursive: true, force: true });
});

async function holdInChild(): Promise<LockHolderProcess> {
  const child = await startLockHolder(databasePath);
  children.push(child);
  return child;
}

function holdHere(host: object = {}): DatabaseLock {
  const result = acquireDatabaseLock(host, databasePath);
  if (result.kind !== "acquired") throw new Error("the lock was not taken");
  taken.push(result.lock);
  return result.lock;
}

const HOLDER: LockHolder = {
  pid: process.pid,
  startedAt: "2026-12-18T01:02:03.000Z",
  port: null,
  checkout: "/Users/example/repo",
  tag: null,
  commit: null,
};

describe("the copies agree with the server", () => {
  test("uses the exit code of the server", () => {
    expect(DATA_LOCKED_EXIT_CODE).toBe(SERVER_EXIT_CODE);
  });

  test("puts the lock file where the server does", () => {
    expect(lockPathOf(databasePath)).toBe(serverLockPathOf(databasePath));
  });

  test("puts the holder file where the server does", () => {
    expect(holderPathOf(databasePath)).toBe(serverHolderPathOf(databasePath));
  });

  test("reads a holder with every field present, as the server wrote it", () => {
    const full: LockHolder = {
      ...HOLDER,
      port: 23500,
      tag: "v1.2.3",
      commit: "0123456789abcdef0123456789abcdef01234567",
    };
    writeHolder(holdHere(), full);

    expect(probeDataLock(databasePath)).toEqual({
      kind: "held",
      holder: full,
    });
  });

  test("reads a holder with every optional field absent, as the server wrote it", () => {
    writeHolder(holdHere(), HOLDER);

    expect(probeDataLock(databasePath)).toEqual({
      kind: "held",
      holder: HOLDER,
    });
  });

  test("reads exactly the fields that the server writes", () => {
    writeHolder(holdHere(), HOLDER);
    const written = JSON.parse(
      readFileSync(serverHolderPathOf(databasePath), "utf8"),
    );

    expect(Object.keys(written).toSorted()).toEqual([
      "checkout",
      "commit",
      "pid",
      "port",
      "startedAt",
      "tag",
    ]);
  });

  test("reads the holder the server wrote", () => {
    writeHolder(holdHere(), { ...HOLDER, port: 23500, tag: "v1.2.3" });

    expect(probeDataLock(databasePath)).toEqual({
      kind: "held",
      holder: { ...HOLDER, port: 23500, tag: "v1.2.3" },
    });
  });
});

describe("probeDataLock", () => {
  test("says the database is free when no server ever ran", () => {
    expect(probeDataLock(databasePath)).toEqual({ kind: "free" });
  });

  test("says the database is free when its folder does not exist", () => {
    expect(probeDataLock(join(dir, "missing", "afk-factory.db"))).toEqual({
      kind: "free",
    });
  });

  test("creates nothing when it looks at a folder without a lock", () => {
    probeDataLock(databasePath);

    expect(readdirSync(dir)).toEqual([]);
  });

  test("says the database is held while a server in another process holds it", async () => {
    const child = await holdInChild();

    expect(probeDataLock(databasePath)).toEqual({
      kind: "held",
      holder: expect.objectContaining({ pid: child.pid, port: 4321 }),
    });
  });

  test("says the database is held while the holder is suspended", async () => {
    const child = await holdInChild();
    child.kill("SIGSTOP");

    expect(probeDataLock(databasePath).kind).toBe("held");
  });

  test("says the database is free once the holder was killed", async () => {
    const child = await holdInChild();
    child.kill("SIGKILL");
    await child.exited;

    expect(probeDataLock(databasePath)).toEqual({ kind: "free" });
  });

  test("says the database is free once the holder exited normally", async () => {
    const child = await holdInChild();
    await child.stdin.end();
    await child.exited;

    expect(probeDataLock(databasePath)).toEqual({ kind: "free" });
  });

  test("leaves the holder file of a dead server alone", async () => {
    const child = await holdInChild();
    child.kill("SIGKILL");
    await child.exited;

    expect(existsSync(holderPathOf(databasePath))).toBe(true);
  });

  test("says the holder is unknown when the holder file names a process that is gone", async () => {
    holdHere();
    const gone = Bun.spawn([process.execPath, "-e", ""], {
      stdout: "ignore",
      stderr: "ignore",
    });
    await gone.exited;
    writeFileSync(
      holderPathOf(databasePath),
      JSON.stringify({ ...HOLDER, pid: gone.pid }),
    );

    expect(probeDataLock(databasePath)).toEqual({
      kind: "held",
      holder: undefined,
    });
  });

  test("says the holder is unknown when the holder file is gone", () => {
    holdHere();

    expect(probeDataLock(databasePath)).toEqual({
      kind: "held",
      holder: undefined,
    });
  });

  test("says the holder is unknown when the holder file is garbage", () => {
    holdHere();
    writeFileSync(holderPathOf(databasePath), "{garbage");

    expect(probeDataLock(databasePath)).toEqual({
      kind: "held",
      holder: undefined,
    });
  });

  test("does not take the lock, so the server can take it afterwards", () => {
    holdHere().connection.close();
    taken.length = 0;
    probeDataLock(databasePath);

    expect(acquireDatabaseLock({}, databasePath).kind).toBe("acquired");
  });

  test("does not write to the lock file", async () => {
    const child = await holdInChild();
    const before = statSync(lockPathOf(databasePath)).mtimeMs;
    probeDataLock(databasePath);
    child.kill("SIGKILL");

    expect(statSync(lockPathOf(databasePath)).mtimeMs).toBe(before);
  });

  test("follows a link to the folder of the database", async () => {
    databasePath = join(dir, "real", "afk-factory.db");
    await holdInChild();
    symlinkSync(join(dir, "real"), join(dir, "link"));

    expect(probeDataLock(join(dir, "link", "afk-factory.db")).kind).toBe(
      "held",
    );
  });

  test("says it cannot tell when the lock file is not a database", () => {
    writeFileSync(lockPathOf(databasePath), "this is not a database file");

    expect(probeDataLock(databasePath)).toEqual({ kind: "unknown" });
  });
});
