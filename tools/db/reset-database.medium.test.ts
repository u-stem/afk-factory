import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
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

import { resetDatabase } from "./reset-database";

// 使い捨てのリポジトリの置き場(`<一時フォルダ>/repo`)を渡して、DB を作り直す。ふだんの DB には触れない。

const MODULE_PATH = join(
  import.meta.dir,
  "..",
  "..",
  "src/server/infrastructure/db/database-lock.ts",
);

// サーバーと同じ鍵を取り、標準入力が閉じるまで持つ子のプロセス。
const HOLDER_SCRIPT = `
import { acquireDatabaseLock, writeHolder } from ${JSON.stringify(MODULE_PATH)};
const result = acquireDatabaseLock(globalThis, process.env.LOCK_DB);
if (result.kind !== "acquired") process.exit(2);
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
let repositoryRoot: string;
let databasePath: string;
let holder: Bun.Subprocess<"pipe", "pipe", "ignore"> | undefined;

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
  holder = Bun.spawn([process.execPath, "-e", HOLDER_SCRIPT], {
    env: { PATH: process.env["PATH"] ?? "", LOCK_DB: databasePath },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
  });
  const reader = holder.stdout.getReader();
  await reader.read();
  reader.releaseLock();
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
