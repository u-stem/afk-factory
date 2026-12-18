import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  holderPathOf,
  lockPathOf,
  takeDatabaseLock,
} from "@/server/infrastructure/db/database-lock";
import {
  type LockHolderProcess,
  startLockHolder,
} from "@/server/infrastructure/db/database-lock.test-support";

import { resetDatabase } from "./reset-database";

// 使い捨てのリポジトリの置き場(`<一時フォルダ>/repo`)を渡して、DB を作り直す。ふだんの DB には触れない。

let dir: string;
let repositoryRoot: string;
let databasePath: string;
let holder: LockHolderProcess | undefined;

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "afk-factory-reset-")));
  repositoryRoot = join(dir, "repo");
  mkdirSync(join(repositoryRoot, "data"), { recursive: true });
  databasePath = join(repositoryRoot, "data", "dev.db");
});

afterEach(() => {
  holder?.kill("SIGKILL");
  holder = undefined;
  rmSync(dir, { recursive: true, force: true });
});

function reset() {
  return resetDatabase({
    env: { DATABASE_PATH: databasePath },
    repositoryRoot,
    homeDirectory: dir,
  });
}

async function startHolder(): Promise<void> {
  holder = await startLockHolder(databasePath);
}

describe("resetDatabase", () => {
  test("creates the database when no server holds it", () => {
    reset();

    expect(existsSync(databasePath)).toBe(true);
  });

  test("reports the path it recreated", () => {
    expect(reset()).toEqual({ ok: true, path: databasePath });
  });

  test("replaces what was in the database file", () => {
    writeFileSync(databasePath, "old contents");

    reset();

    expect(Bun.file(databasePath).size).toBeGreaterThan("old contents".length);
  });

  test("releases the lock when it is done", () => {
    reset();

    expect(takeDatabaseLock(databasePath).kind).toBe("acquired");
  });

  test("refuses while a server holds the database", async () => {
    await startHolder();

    expect(reset().ok).toBe(false);
  });

  test("names the holder when it refuses", async () => {
    await startHolder();
    const result = reset();

    expect(!result.ok && result.message).toContain(`pid ${holder?.pid}`);
  });

  test("says that the database was not reset", async () => {
    await startHolder();
    const result = reset();

    expect(!result.ok && result.message).toEndWith(
      "Stop it first. The database was not reset.",
    );
  });

  test("leaves the database alone while a server holds it", async () => {
    writeFileSync(databasePath, "old contents");
    await startHolder();
    reset();

    expect(await Bun.file(databasePath).text()).toBe("old contents");
  });

  test("leaves the files of the server's lock alone", async () => {
    await startHolder();
    reset();

    expect([
      existsSync(lockPathOf(databasePath)),
      existsSync(holderPathOf(databasePath)),
    ]).toEqual([true, true]);
  });

  test("leaves no holder file of its own behind", () => {
    reset();

    expect(existsSync(holderPathOf(databasePath))).toBe(false);
  });

  test("removes a holder file that a dead server left behind", () => {
    writeFileSync(
      holderPathOf(databasePath),
      JSON.stringify({
        pid: 1,
        startedAt: "2026-12-18T01:02:03.000Z",
        port: null,
        checkout: "/Users/example/repo",
        tag: null,
        commit: null,
      }),
    );
    reset();

    expect(existsSync(holderPathOf(databasePath))).toBe(false);
  });

  test("refuses with one line when the lock file cannot be used", () => {
    writeFileSync(lockPathOf(databasePath), "this is not a database file");
    const result = reset();

    expect(!result.ok && result.message).toBe(
      `The lock file cannot be used: ${lockPathOf(databasePath)}. If no server is running, delete it and ${lockPathOf(databasePath)}.json.`,
    );
  });

  test("deletes nothing when the lock file cannot be used", () => {
    writeFileSync(databasePath, "old contents");
    writeFileSync(lockPathOf(databasePath), "this is not a database file");
    reset();

    expect(readFileSync(databasePath, "utf8")).toBe("old contents");
  });

  test("still refuses a database outside data/", () => {
    const outside = join(dir, "outside.db");
    const result = resetDatabase({
      env: { DATABASE_PATH: outside },
      repositoryRoot,
      homeDirectory: dir,
    });

    expect(!result.ok && result.message).toContain("only files inside");
  });

  test("takes no lock for a database it refuses", () => {
    resetDatabase({
      env: { DATABASE_PATH: join(dir, "outside.db") },
      repositoryRoot,
      homeDirectory: dir,
    });

    expect(existsSync(join(dir, "outside.db.lock"))).toBe(false);
  });

  test("still refuses in production mode", () => {
    const result = resetDatabase({
      env: { DATABASE_PATH: databasePath, NODE_ENV: "production" },
      repositoryRoot,
      homeDirectory: dir,
    });

    expect(!result.ok && result.message).toContain("NODE_ENV is production");
  });
});
