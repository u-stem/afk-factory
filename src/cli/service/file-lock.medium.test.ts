import { afterEach, describe, expect, test } from "bun:test";
import { chmod, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createFiles } from "@/cli/service/files";
import { rejection } from "@/cli/service/rejection.test-support";

// どれも、テストごとに作る一時フォルダの中だけを使う。ホームフォルダには触れない。
const folders: string[] = [];
const holders: Bun.Subprocess[] = [];

afterEach(async () => {
  for (const holder of holders.splice(0)) holder.kill("SIGKILL");
  await Promise.all(
    folders
      .splice(0)
      .map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

async function folder(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "afkctl-lock-"));
  folders.push(path);
  return path;
}

// 別のプロセスが鍵を持つ。持てたと標準出力に書いてから、終わらずに待つ。
const HOLDER = `
const { createFiles } = await import(process.argv[2]);
const lock = await createFiles().lockExclusive(process.argv[3]);
console.log(lock === undefined ? "refused" : "locked");
await new Promise(() => {});
`;

// 別のプロセスが鍵を持つまで待つ。固定の時間は待たず、子の出力を待つ。
async function holdInAnotherProcess(dir: string, path: string) {
  const script = join(dir, "holder.ts");
  await writeFile(script, HOLDER);
  const files = new URL("./files.ts", import.meta.url).pathname;
  const child = Bun.spawn([process.execPath, script, files, path], {
    stdout: "pipe",
    stderr: "inherit",
  });
  holders.push(child);
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  let said = "";
  while (!said.includes("\n")) {
    const chunk = await reader.read();
    if (chunk.done) break;
    said += decoder.decode(chunk.value);
  }
  reader.releaseLock();
  return { child, said: said.trim() };
}

// 子のプロセスを起こして待つので、既定の5秒より長くする。
const TIMEOUT_MS = 20_000;

describe("lockExclusive", () => {
  test("takes a lock that nobody holds", async () => {
    const dir = await folder();
    const lock = await createFiles().lockExclusive(join(dir, "lock.db"));

    expect(lock).toBeDefined();
    await lock?.release();
  });

  test("creates the file with the mode 0600", async () => {
    const dir = await folder();
    const lock = await createFiles().lockExclusive(join(dir, "lock.db"));
    await lock?.release();

    expect((await stat(join(dir, "lock.db"))).mode & 0o777).toBe(0o600);
  });

  test("keeps the mode of a file that is there", async () => {
    const dir = await folder();
    await writeFile(join(dir, "lock.db"), "");
    await chmod(join(dir, "lock.db"), 0o640);
    const lock = await createFiles().lockExclusive(join(dir, "lock.db"));
    await lock?.release();

    expect((await stat(join(dir, "lock.db"))).mode & 0o777).toBe(0o640);
  });

  test("says undefined while the same process holds it", async () => {
    const dir = await folder();
    const first = await createFiles().lockExclusive(join(dir, "lock.db"));
    const second = await createFiles().lockExclusive(join(dir, "lock.db"));
    await first?.release();

    expect(second).toBeUndefined();
  });

  test("takes the lock again after it is let go", async () => {
    const dir = await folder();
    const first = await createFiles().lockExclusive(join(dir, "lock.db"));
    await first?.release();
    const second = await createFiles().lockExclusive(join(dir, "lock.db"));
    await second?.release();

    expect(second).toBeDefined();
  });

  test("leaves only the file of the lock after it is let go", async () => {
    const dir = await folder();
    const lock = await createFiles().lockExclusive(join(dir, "lock.db"));
    await lock?.release();

    expect(await readdir(dir)).toEqual(["lock.db"]);
  });

  test("throws when the folder does not exist", async () => {
    const dir = await folder();

    expect(
      await rejection(
        createFiles().lockExclusive(join(dir, "none", "lock.db")),
      ),
    ).toBeInstanceOf(Error);
  });

  test("throws, and does not say that another process holds it, when the file is not a database", async () => {
    const dir = await folder();
    await writeFile(
      join(dir, "lock.db"),
      "this is not a database file, at all",
    );

    expect(
      await rejection(createFiles().lockExclusive(join(dir, "lock.db"))),
    ).toBeInstanceOf(Error);
  });

  test(
    "says undefined at once while another process holds it",
    async () => {
      const dir = await folder();
      const path = join(dir, "lock.db");
      const held = await holdInAnotherProcess(dir, path);
      const lock = await createFiles().lockExclusive(path);

      expect([held.said, lock]).toEqual(["locked", undefined]);
    },
    TIMEOUT_MS,
  );

  test(
    "takes the lock after the process that held it is killed with SIGKILL",
    async () => {
      const dir = await folder();
      const path = join(dir, "lock.db");
      const held = await holdInAnotherProcess(dir, path);
      held.child.kill("SIGKILL");
      await held.child.exited;
      const lock = await createFiles().lockExclusive(path);
      await lock?.release();

      expect([held.said, lock === undefined]).toEqual(["locked", false]);
    },
    TIMEOUT_MS,
  );

  test(
    "does not let another process take it while this process holds it",
    async () => {
      const dir = await folder();
      const path = join(dir, "lock.db");
      const mine = await createFiles().lockExclusive(path);
      const held = await holdInAnotherProcess(dir, path);
      await mine?.release();

      expect(held.said).toBe("refused");
    },
    TIMEOUT_MS,
  );
});
