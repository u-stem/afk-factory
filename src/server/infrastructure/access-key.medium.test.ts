import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  accessKeyPath,
  ensureAccessKey,
  removeAccessKeyOnExit,
} from "@/server/infrastructure/access-key";

const KEY = /^[A-Za-z0-9_-]{43}$/;
const VALID = "a".repeat(43);

let base: string;
let path: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "access-key-"));
  path = accessKeyPath(join(base, "data"), 23999);
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

function permissionsOf(target: string): number {
  return statSync(target).mode & 0o777;
}

function place(content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

describe("accessKeyPath", () => {
  test("names the file after the port, in the access-keys folder", () => {
    expect(accessKeyPath("/data", 23500)).toBe("/data/access-keys/23500");
  });
});

describe("ensureAccessKey", () => {
  test("creates a key of 32 random bytes in base64url", () => {
    expect(ensureAccessKey(path)).toMatch(KEY);
  });

  test("writes the key it returns as one line", () => {
    const key = ensureAccessKey(path);

    expect(readFileSync(path, "utf8")).toBe(`${key}\n`);
  });

  test("lets only the owner read and write the file", () => {
    ensureAccessKey(path);

    expect(permissionsOf(path)).toBe(0o600);
  });

  test("lets only the owner into the folder", () => {
    mkdirSync(dirname(path), { recursive: true, mode: 0o755 });

    ensureAccessKey(path);

    expect(permissionsOf(dirname(path))).toBe(0o700);
  });

  test("keeps the key across starts", () => {
    const first = ensureAccessKey(path);

    expect(ensureAccessKey(path)).toBe(first);
  });

  test("gives each port its own key", () => {
    const other = accessKeyPath(join(base, "data"), 23998);

    expect(ensureAccessKey(other)).not.toBe(ensureAccessKey(path));
  });

  test("fixes the mode of an existing file", () => {
    place(`${VALID}\n`);
    chmodSync(path, 0o644);

    ensureAccessKey(path);

    expect(permissionsOf(path)).toBe(0o600);
  });

  test("reads an existing file that has no final newline", () => {
    place(VALID);

    expect(ensureAccessKey(path)).toBe(VALID);
  });

  test.each([
    ["empty", ""],
    ["too short", "abc\n"],
    ["too long", `${VALID}a\n`],
    ["two lines", `${VALID}\n${VALID}\n`],
    ["other characters", `${"+".repeat(43)}\n`],
  ])("replaces a malformed file (%s)", (_case, content) => {
    place(content);

    const key = ensureAccessKey(path);

    expect(readFileSync(path, "utf8")).toBe(`${key}\n`);
  });

  test("refuses a symbolic link", () => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(join(base, "target"), `${VALID}\n`);
    symlinkSync(join(base, "target"), path);

    expect(() => ensureAccessKey(path)).toThrow("is not a regular file");
  });

  test("leaves the target of a refused link alone", () => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(join(base, "target"), "kept", { mode: 0o644 });
    symlinkSync(join(base, "target"), path);

    expect(() => ensureAccessKey(path)).toThrow();

    expect(readFileSync(join(base, "target"), "utf8")).toBe("kept");
  });

  test("refuses a folder in place of the file", () => {
    mkdirSync(path, { recursive: true });

    expect(() => ensureAccessKey(path)).toThrow("is not a regular file");
  });

  test("leaves no temporary file behind", () => {
    ensureAccessKey(path);

    expect(readdirSync(dirname(path)).toSorted()).toEqual([".lock", "23999"]);
  });
});

describe("ensureAccessKey with a folder or a lock it cannot trust", () => {
  const lockPath = () => join(dirname(path), ".lock");

  function linkFolder(): void {
    mkdirSync(join(base, "data"), { recursive: true });
    mkdirSync(join(base, "elsewhere"), { mode: 0o755 });
    chmodSync(join(base, "elsewhere"), 0o755);
    symlinkSync(join(base, "elsewhere"), dirname(path));
  }

  test("refuses a symbolic link in place of the folder", () => {
    linkFolder();

    expect(() => ensureAccessKey(path)).toThrow("is not a folder");
  });

  test("leaves the target of a refused folder link alone", () => {
    linkFolder();

    expect(() => ensureAccessKey(path)).toThrow();

    expect(permissionsOf(join(base, "elsewhere"))).toBe(0o755);
  });

  test("refuses a symbolic link in place of the lock file", () => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(join(base, "target"), "");
    symlinkSync(join(base, "target"), lockPath());

    expect(() => ensureAccessKey(path)).toThrow("is not a regular file");
  });

  test("names a lock file that is not a database, and says to delete it", () => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(lockPath(), "not a database ".repeat(100));

    expect(() => ensureAccessKey(path)).toThrow(
      `The lock file cannot be used: ${lockPath()}. Delete it and start again.`,
    );
  });

  test("names a lock file that another process keeps holding", () => {
    mkdirSync(dirname(path), { recursive: true });
    const holder = new Database(lockPath());
    holder.run("BEGIN EXCLUSIVE");

    try {
      expect(() => ensureAccessKey(path, { lockWaitMs: 20 })).toThrow(
        `The lock file cannot be used: ${lockPath()}.`,
      );
    } finally {
      holder.close();
    }
  });
});

const MODULE = join(import.meta.dir, "access-key.ts");

// 別々のプロセスを、同じ時刻まで待たせてから、同じ鍵を同時に作らせる。
async function startTogether(count: number): Promise<string[]> {
  const startAt = Date.now() + 500;
  const script = `
    const { ensureAccessKey } = await import(${JSON.stringify(MODULE)});
    Bun.sleepSync(Math.max(0, ${startAt} - Date.now()));
    process.stdout.write(ensureAccessKey(${JSON.stringify(path)}));
  `;
  return await Promise.all(
    Array.from({ length: count }, async () => {
      const child = Bun.spawn([process.execPath, "-e", script], {
        stdout: "pipe",
        stderr: "inherit",
      });
      return await new Response(child.stdout).text();
    }),
  );
}

describe("ensureAccessKey in processes that start together", () => {
  test.each([
    ["no file yet", undefined],
    ["a malformed file", "broken"],
  ])("gives all of them the key on disk (%s)", async (_case, content) => {
    if (content !== undefined) place(content);

    const keys = await startTogether(6);

    expect(new Set(keys)).toEqual(
      new Set([readFileSync(path, "utf8").trimEnd()]),
    );
  });
});

describe("removeAccessKeyOnExit", () => {
  function exits() {
    const listeners: (() => void)[] = [];
    return {
      listeners,
      onExit: (listener: () => void) => {
        listeners.push(listener);
      },
      exit: () => {
        for (const listener of listeners) listener();
      },
    };
  }

  test("removes the key when the process exits", () => {
    ensureAccessKey(path);
    const process_ = exits();
    removeAccessKeyOnExit({}, path, process_.onExit);

    process_.exit();

    expect(readdirSync(dirname(path))).toEqual([".lock"]);
  });

  test("registers one listener although the server is evaluated again", () => {
    const process_ = exits();
    const host = {};

    removeAccessKeyOnExit(host, path, process_.onExit);
    removeAccessKeyOnExit(host, `${path}0`, process_.onExit);

    expect(process_.listeners).toHaveLength(1);
  });

  test("removes the keys of every evaluation", () => {
    const other = accessKeyPath(join(base, "data"), 23998);
    ensureAccessKey(path);
    ensureAccessKey(other);
    const process_ = exits();
    const host = {};
    removeAccessKeyOnExit(host, path, process_.onExit);
    removeAccessKeyOnExit(host, other, process_.onExit);

    process_.exit();

    expect(readdirSync(dirname(path))).toEqual([".lock"]);
  });

  test("goes on although a key cannot be removed", () => {
    mkdirSync(path, { recursive: true });
    const process_ = exits();
    removeAccessKeyOnExit({}, path, process_.onExit);

    expect(process_.exit).not.toThrow();
  });
});
