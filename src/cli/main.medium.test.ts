import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// 本物のサーバーを、使い捨ての置き場で起動し、`src/cli/main.ts` を子のプロセスで動かして、終了コードと出力を確かめる。
// サーバーは本番モードで、空いているポート(PORT=0)で待ち受ける。普段使う DB とデータの置き場には触れない。

const ROOT = join(import.meta.dir, "..", "..");
const SERVER_START_MS = 30_000;

let root = "";
let server: Bun.Subprocess<"ignore", "pipe", "pipe"> | undefined;
let url = "";

// サーバーの起動のログから、割り当てられたポートの URL を読む。読み終えた後も、ログを読み捨てる。
async function waitForUrl(stream: ReadableStream<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let output = "";
  const deadline = Date.now() + SERVER_START_MS;
  const reader = stream.getReader();
  while (Date.now() < deadline) {
    const { done, value } = await reader.read();
    if (done) break;
    output += decoder.decode(value, { stream: true });
    const found = /Server running at (http:\/\/[^\s/]+)/.exec(output);
    if (found?.[1] !== undefined) {
      void (async () => {
        while (!(await reader.read()).done) {
          // ログを読み捨てる。
        }
      })();
      return found[1];
    }
  }
  throw new Error(`The server did not print its URL:\n${output}`);
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "afkctl-medium-"));
  server = Bun.spawn(["bun", join(ROOT, "src/server/main.ts")], {
    cwd: ROOT,
    env: {
      PATH: process.env["PATH"] ?? "",
      HOME: process.env["HOME"] ?? "",
      NODE_ENV: "production",
      PORT: "0",
      DATABASE_PATH: join(root, "afk-factory.db"),
      AFK_FACTORY_DATA_DIR: join(root, "data"),
      XDG_DATA_HOME: join(root, "xdg"),
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  url = await waitForUrl(server.stdout);
}, SERVER_START_MS + 5000);

afterAll(async () => {
  server?.kill();
  await server?.exited;
  await rm(root, { recursive: true, force: true });
});

// `afkctl` を子のプロセスで動かす。
async function afkctl(args: readonly string[], env: Record<string, string>) {
  const child = Bun.spawn(["bun", join(ROOT, "src/cli/main.ts"), ...args], {
    cwd: ROOT,
    env: { PATH: process.env["PATH"] ?? "", ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, code };
}

const run = (args: readonly string[]) => afkctl(args, { AFK_FACTORY_URL: url });

describe("afkctl against a real server", () => {
  test("adds an item, shows it and lists it", async () => {
    const added = await run(["add", "ログインを直す", "--kind", "bug"]);
    const shown = await run(["show", "1"]);
    const listed = await run(["list", "--json"]);

    expect([
      added.code,
      added.stdout,
      shown.stdout.split("\n")[0],
      JSON.parse(listed.stdout).items.map(
        (item: { number: number }) => item.number,
      ),
    ]).toEqual([
      0,
      "#1 「ログインを直す」を追加しました（不具合、待機中）。\n",
      "#1  ログインを直す",
      [1],
    ]);
  });

  test("marks an item added from the CLI as one from the CLI", async () => {
    const shown = await run(["show", "1", "--json"]);

    expect(JSON.parse(shown.stdout).item.source).toBe("cli");
  });

  test("holds, releases, deletes and restores an item", async () => {
    await run(["add", "二つ目", "--hold"]);
    const released = await run(["release", "2"]);
    const deleted = await run(["delete", "2"]);
    const id = /afkctl restore (\S+)/.exec(deleted.stdout)?.[1] ?? "";
    const restored = await run(["restore", id]);

    expect([
      released.code,
      deleted.code,
      restored.code,
      restored.stdout,
    ]).toEqual([0, 0, 0, "#2 「二つ目」を元に戻しました。\n"]);
  });

  test("turns auto-run off and on", async () => {
    const off = await run(["auto", "off"]);
    const on = await run(["auto", "on"]);
    await run(["auto", "off"]);

    expect([off.stdout, on.stdout]).toEqual([
      "自動進行を止めました。\n",
      "自動進行を始めました。\n",
    ]);
  });

  test("exits with 1 for an item that does not exist", async () => {
    const result = await run(["show", "99"]);

    expect(result.code).toBe(1);
  });

  test("exits with 2 for a usage error", async () => {
    const result = await run(["list", "--bogus"]);

    expect(result.code).toBe(2);
  });

  test("exits with 1 and names the URL when the server is not running", async () => {
    const result = await afkctl(["list"], {
      AFK_FACTORY_URL: "http://127.0.0.1:1",
    });

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "afkctl: afk-factory に接続できませんでした（http://127.0.0.1:1）。",
    ]);
  });
});
