import { afterEach, describe, expect, test } from "bun:test";
import { chmod, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CliError } from "@/cli/errors";
import { createFiles } from "@/cli/service/files";
import { refusalOf, rejection } from "@/cli/service/rejection.test-support";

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

// 別のプロセスが、鍵を取りに行く。結果を標準出力に書き、"release" を受けたら手放して、書く。終わらずに待つ。
// `go` のファイルができるまで、ファイルを見るだけで待ち、できたら、すぐに取りに行く。
// 複数のプロセスが、ほぼ同時に取りに行くための、合図である。固定の時間は待たない。
const CHILD = `
import { existsSync } from "node:fs";
const { createFiles } = await import(process.argv[2]);
const [path, go] = process.argv.slice(3);
console.log("ready");
while (go !== "-" && !existsSync(go)) {}
const lock = await createFiles().lockExclusive(path);
console.log(lock === undefined ? "refused" : "locked");
for await (const line of console) {
  if (line.trim() === "release") {
    await lock?.release();
    console.log("released");
  }
}
await new Promise(() => {});
`;

// 子の標準出力を、1行ずつ読む。固定の時間は待たず、子が書くのを待つ。
type Child = {
  readonly process: Bun.Subprocess<"pipe", "pipe">;
  readonly next: () => Promise<string>;
  readonly tell: (line: string) => Promise<void>;
};

async function startChild(
  script: string,
  path: string,
  go: string,
): Promise<Child> {
  const files = new URL("./files.ts", import.meta.url).pathname;
  const process_ = Bun.spawn([process.execPath, script, files, path, go], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
  });
  holders.push(process_);
  const reader = process_.stdout.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  const next = async () => {
    while (!buffered.includes("\n")) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffered += decoder.decode(chunk.value);
    }
    const end = buffered.indexOf("\n");
    const line = end < 0 ? buffered : buffered.slice(0, end);
    buffered = end < 0 ? "" : buffered.slice(end + 1);
    return line.trim();
  };
  const tell = async (line: string) => {
    await process_.stdin.write(`${line}\n`);
    await process_.stdin.flush();
  };
  expect(await next()).toBe("ready");
  return { process: process_, next, tell };
}

// 子の台本を、フォルダに書く。同時に起こす子が、書きかけを読まないよう、起こす前に1度だけ書く。
async function writeScript(dir: string): Promise<string> {
  const script = join(dir, "child.ts");
  await writeFile(script, CHILD);
  return script;
}

// 別のプロセスが鍵を取るまで待つ。
async function holdInAnotherProcess(dir: string, path: string) {
  const child = await startChild(await writeScript(dir), path, "-");
  return { ...child, said: await child.next() };
}

// 子のプロセスを起こして待つので、既定の5秒より長くする。
const TIMEOUT_MS = 30_000;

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

  test("refuses with a hint to delete it when the file is not a database", async () => {
    const dir = await folder();
    await writeFile(
      join(dir, "lock.db"),
      "this is not a database file, at all",
    );
    const error = await rejection(
      createFiles().lockExclusive(join(dir, "lock.db")),
    );

    expect([error instanceof CliError, error.message]).toEqual([
      true,
      "サービスの操作の鍵のファイルを使えません。",
    ]);
  });

  test("names the file and when it may be deleted when the file is not a database", async () => {
    const dir = await folder();
    await writeFile(
      join(dir, "lock.db"),
      "this is not a database file, at all",
    );
    const error = await refusalOf(
      createFiles().lockExclusive(join(dir, "lock.db")),
    );

    expect(error.hint).toBe(
      [
        `鍵のファイル: ${join(dir, "lock.db")}`,
        "ほかの afkctl の操作が動いていなければ、このファイルを消してください。",
      ].join("\n"),
    );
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
      held.process.kill("SIGKILL");
      await held.process.exited;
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

  test(
    "takes the lock after the other process lets it go with release",
    async () => {
      const dir = await folder();
      const path = join(dir, "lock.db");
      const held = await holdInAnotherProcess(dir, path);
      await held.tell("release");
      const released = await held.next();
      const lock = await createFiles().lockExclusive(path);
      await lock?.release();

      expect([held.said, released, lock === undefined]).toEqual([
        "locked",
        "released",
        false,
      ]);
    },
    TIMEOUT_MS,
  );

  test(
    "lets exactly one of several processes that start together take the lock",
    async () => {
      const dir = await folder();
      const script = await writeScript(dir);
      const winners: number[] = [];
      for (let round = 0; round < 5; round += 1) {
        const go = join(dir, `go-${round}`);
        const children = await Promise.all(
          [0, 1, 2, 3].map(() =>
            startChild(script, join(dir, `lock-${round}.db`), go),
          ),
        );
        await writeFile(go, "");
        const said = await Promise.all(children.map((child) => child.next()));
        winners.push(said.filter((line) => line === "locked").length);
        for (const child of children) child.process.kill("SIGKILL");
      }

      expect(winners).toEqual([1, 1, 1, 1, 1]);
    },
    TIMEOUT_MS,
  );
});
