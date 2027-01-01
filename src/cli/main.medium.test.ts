import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

// 本物のサーバーを、使い捨ての置き場で起動し、`src/cli/main.ts` を子のプロセスで動かして、終了コードと出力を確かめる。
// サーバーは本番モードで、空いているポート(PORT=0)で待ち受ける。普段使う DB とデータの置き場には触れない。
// サーバーは1つを使い回すが、タスクは、各テストが自分で足して使う。

const ROOT = join(import.meta.dir, "..", "..");
const SERVER_START_MS = 30_000;

let root = "";
let workDir = "";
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
  root = await mkdtemp(join(tmpdir(), "afktory-medium-"));
  workDir = join(root, "work dir");
  await mkdir(workDir);
  // 新しい版の見張りは、本物の `bin/afktory` ではなく、サービスではないと答えるだけの偽物で動かす。
  // 本物は、本物の HOME の launchd と、動かしているチェックアウトに触れるため。
  const fakeCli = join(root, "afktory");
  placeFakeCommand(
    fakeCli,
    `echo '{"format":1,"service":null,"head":null,"latest":null,"update":false,"blocker":null}'`,
  );
  server = Bun.spawn(["bun", join(ROOT, "src/server/main.ts")], {
    cwd: ROOT,
    env: {
      PATH: process.env["PATH"] ?? "",
      HOME: process.env["HOME"] ?? "",
      NODE_ENV: "production",
      PORT: "0",
      DATABASE_PATH: join(root, "afktory.db"),
      AFKTORY_DATA_DIR: join(root, "data"),
      XDG_DATA_HOME: join(root, "xdg"),
      AFKTORY_CLI_PATH: fakeCli,
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  url = await waitForUrl(server.stdout);
  // 自動進行を止めておく。足したタスクが、テストの間に着手されないようにする。
  await run(["auto", "off"]);
}, SERVER_START_MS + 5000);

afterAll(async () => {
  server?.kill();
  await server?.exited;
  await rm(root, { recursive: true, force: true });
});

// CLI を子のプロセスで動かす。
async function runCli(
  args: readonly string[],
  options: {
    readonly env?: Record<string, string>;
    readonly stdin?: string;
  } = {},
) {
  const child = Bun.spawn(["bun", join(ROOT, "src/cli/main.ts"), ...args], {
    cwd: workDir,
    // アクセスキーは、サーバーと同じ置き場から読む。普段使う置き場の鍵は、読まない。
    env: {
      PATH: process.env["PATH"] ?? "",
      XDG_DATA_HOME: join(root, "xdg"),
      ...options.env,
    },
    stdin: options.stdin === undefined ? "ignore" : new Blob([options.stdin]),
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

const run = (args: readonly string[], stdin?: string) =>
  runCli(args, {
    env: { AFKTORY_URL: url },
    ...(stdin === undefined ? {} : { stdin }),
  });

// タスクを足して、その番号を返す。
async function addItem(title: string, ...options: string[]): Promise<number> {
  const added = await run(["add", title, ...options]);
  const number = /^AFK-(\d+) /.exec(added.stdout)?.[1];
  if (number === undefined) {
    throw new Error(`The item was not added:\n${added.stdout}${added.stderr}`);
  }
  return Number(number);
}

// タスクを JSON で読む。
async function itemOf(number: number) {
  const shown = await run(["show", String(number), "--json"]);
  return JSON.parse(shown.stdout).item;
}

describe("the CLI against a real server", () => {
  test("adds an item with its kind and says how it was recorded", async () => {
    const added = await run(["add", "ログインを直す", "--kind", "bug"]);

    expect([added.code, added.stdout]).toEqual([
      0,
      expect.stringMatching(
        /^AFK-\d+ 「ログインを直す」を追加しました（不具合、着手待ち）。\n実装の前に: 書く文書を、着手の前にファクトリーが選びます（自分で選ぶには: afktory edit \d+ --pattern <パターン>）\n画面: http:\/\/127\.0\.0\.1:\d+\/items\/[0-9a-f-]{36}\n$/,
      ),
    ]);
  });

  test("shows an item that was added", async () => {
    const number = await addItem("見せるタスク");

    const shown = await run(["show", String(number)]);

    expect(shown.stdout.split("\n")[0]).toBe(`AFK-${number}  見せるタスク`);
  });

  test("lists an item that was added", async () => {
    const number = await addItem("並べるタスク");

    const listed = await run(["list", "--json"]);

    expect(
      JSON.parse(listed.stdout).items.map(
        (item: { number: number }) => item.number,
      ),
    ).toContain(number);
  });

  test("marks an item added from the CLI as one from the CLI", async () => {
    const number = await addItem("入口を見るタスク");

    expect((await itemOf(number)).source).toBe("cli");
  });

  test("really holds an item added with --hold", async () => {
    const number = await addItem("保留で追加するタスク", "--hold");

    expect((await itemOf(number)).status).toBe("on_hold");
  });

  test("says that the item was held", async () => {
    const added = await run(["add", "保留と伝えるタスク", "--hold"]);

    expect(added.stdout).toMatch(
      /（機能、保留）。\n実装の前に: .+\n画面: http\S+\n$/,
    );
  });

  test("releases an item", async () => {
    const number = await addItem("解くタスク", "--hold");

    const released = await run(["release", String(number)]);

    expect([released.code, (await itemOf(number)).status]).toEqual([0, "todo"]);
  });

  test("holds every item even when the reader of the output closes early", async () => {
    const numbers = [
      await addItem("先に閉じる1"),
      await addItem("先に閉じる2"),
      await addItem("先に閉じる3"),
      await addItem("先に閉じる4"),
    ];
    const child = Bun.spawn(
      ["bun", join(ROOT, "src/cli/main.ts"), "hold", ...numbers.map(String)],
      {
        cwd: workDir,
        env: {
          PATH: process.env["PATH"] ?? "",
          XDG_DATA_HOME: join(root, "xdg"),
          AFKTORY_URL: url,
        },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "ignore",
      },
    );

    await child.stdout.cancel();
    await child.exited;

    expect(
      await Promise.all(
        numbers.map(async (number) => (await itemOf(number)).status),
      ),
    ).toEqual(["on_hold", "on_hold", "on_hold", "on_hold"]);
  });

  test("refuses a change request for an item that is not in review", async () => {
    const number = await addItem("確認待ちでないタスク");

    const requested = await run([
      "request-changes",
      String(number),
      "--content",
      "名前を直す",
    ]);

    expect([requested.code, requested.stderr]).toEqual([
      1,
      "afktory: このタスクは、今は修正を依頼できません。\n  今の状態: 着手待ち\n",
    ]);
  });

  test("refuses a conflict resolution for an item that is not in review", async () => {
    const number = await addItem("確認待ちでないタスク");

    const requested = await run(["resolve-conflict", String(number)]);

    expect([requested.code, requested.stderr]).toEqual([
      1,
      "afktory: このタスクは、今は衝突の解消を依頼できません。\n  今の状態: 着手待ち\n",
    ]);
  });

  test("reads the change request from the standard input", async () => {
    const number = await addItem("標準入力で依頼するタスク");

    const requested = await run(
      ["request-changes", String(number), "--content-file", "-"],
      "標準入力の依頼",
    );

    expect(requested.stderr).toContain("修正を依頼できません");
  });

  test("says that there is no change request to withdraw", async () => {
    const number = await addItem("取り下げる依頼のないタスク");

    const withdrawn = await run(["withdraw-change-request", String(number)]);

    expect([withdrawn.code, withdrawn.stderr]).toEqual([
      1,
      "afktory: 取り下げられる修正依頼がありません。\n  実行を始めた依頼は取り下げられません。\n",
    ]);
  });

  test("deletes an item and restores it from the command it prints", async () => {
    const number = await addItem("消して戻すタスク");
    const deleted = await run(["delete", String(number)]);
    const id = /afktory restore (\S+)/.exec(deleted.stderr)?.[1] ?? "";

    const restored = await run(["restore", id]);

    expect([restored.code, restored.stdout]).toEqual([
      0,
      `AFK-${number} 「消して戻すタスク」を元に戻しました。\n`,
    ]);
  });

  test("refuses to open the editor when the output is not a terminal", async () => {
    const result = await run(["add", "エディタを開かないタスク", "--edit"]);

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "afktory: エディタを開けません。標準入力か標準出力が端末ではありません。",
    ]);
  });

  test("turns auto-run on and off", async () => {
    const on = await run(["auto", "on"]);
    const off = await run(["auto", "off"]);

    expect([on.stdout, off.stdout]).toEqual([
      "自動進行を始めました。\n",
      "自動進行を止めました。\n",
    ]);
  });

  test("shows the numbers of a period from the real server", async () => {
    const shown = await run(["metrics", "--since", "2026-12-01"]);

    expect([shown.code, shown.stdout.split("\n")[0]]).toEqual([
      0,
      expect.stringContaining("2026-12-01 〜 今（JST）"),
    ]);
  });

  test("prints the numbers as JSON with --json", async () => {
    const shown = await run(["metrics", "--json"]);

    expect(JSON.parse(shown.stdout)).toMatchObject({ pullRequestCount: 0 });
  });

  test("exits with 2 for dates that the server refuses", async () => {
    const shown = await run(["metrics", "--since", "2026-02-30"]);

    expect(shown.code).toBe(2);
  });

  test("exits with 1 for an item that does not exist", async () => {
    const result = await run(["show", "999999"]);

    expect(result.code).toBe(1);
  });

  test("exits with 2 for a usage error", async () => {
    const result = await run(["list", "--bogus"]);

    expect(result.code).toBe(2);
  });

  test("exits with 2 for an extra word", async () => {
    const result = await run(["status", "extra"]);

    expect(result.code).toBe(2);
  });

  test("exits with 2 for a short option typed as a title", async () => {
    const result = await run(["add", "-fix"]);

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      2,
      "afktory: 不明なオプションです: -fix",
    ]);
  });

  test("adds a title that starts with a dash after --", async () => {
    const added = await run(["add", "--", "-fix の挙動を直す"]);

    expect(added.stdout).toMatch(/「-fix の挙動を直す」を追加しました/);
  });

  test("adds a description that starts with a dash when joined with =", async () => {
    const number = await addItem("先頭がダッシュの説明", "--description=-x");

    expect((await itemOf(number)).description).toBe("-x");
  });

  test("exits with 5 and names the URL when the server is not running", async () => {
    const result = await runCli(["list"], {
      env: { AFKTORY_URL: "http://127.0.0.1:1" },
    });

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      5,
      "afktory: afktory に接続できませんでした（http://127.0.0.1:1）。",
    ]);
  });

  test("exits with 2 for a URL outside the Mac", async () => {
    const result = await runCli(["list"], {
      env: { AFKTORY_URL: "http://example.com:23500" },
    });

    expect(result.code).toBe(2);
  });

  test("prints the help even when AFKTORY_URL cannot be used", async () => {
    const result = await runCli(["--help"], {
      env: { AFKTORY_URL: "ftp://example.com" },
    });

    expect(result.code).toBe(0);
  });
});

describe("the description of the CLI against a real server", () => {
  test("is read from a file named by a path relative to the folder it was called from", async () => {
    await writeFile(join(workDir, "spec.md"), "仕様の本文\n二行目\n");
    const number = await addItem(
      "相対パスの説明",
      "--description-file",
      "spec.md",
    );

    expect((await itemOf(number)).description).toBe("仕様の本文\n二行目\n");
  });

  test("is read from the standard input", async () => {
    const added = await run(
      ["add", "標準入力の説明", "--description-file", "-"],
      "標準入力から\n",
    );
    const number = Number(/^AFK-(\d+) /.exec(added.stdout)?.[1]);

    expect((await itemOf(number)).description).toBe("標準入力から\n");
  });

  test("is refused for a folder", async () => {
    await mkdir(join(workDir, "folder"), { recursive: true });

    const result = await run(["add", "t", "--description-file", "folder"]);

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "afktory: 説明のファイルが通常のファイルではありません: folder",
    ]);
  });

  test("is refused for a file that is too large", async () => {
    await writeFile(join(workDir, "big.md"), "x".repeat(512 * 1024 + 1));

    const result = await run(["add", "t", "--description-file", "big.md"]);

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "afktory: 説明が大きすぎます（big.md）。512 KiB までです。",
    ]);
  });

  test("is refused for a standard input that is too large", async () => {
    const result = await run(
      ["add", "t", "--description-file", "-"],
      "x".repeat(512 * 1024 + 1),
    );

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "afktory: 説明が大きすぎます（標準入力）。512 KiB までです。",
    ]);
  });
});

describe("the safety of the CLI against a real server", () => {
  // 端末の制御や、文字の並びの偽装に使える文字。
  const HOSTILE = "\u001b[2J\u{202e}\u007f\u{2028}\u009b";
  const UNSAFE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u{3164}\u{180e}]/u;

  test("keeps the output of a list free of control characters", async () => {
    await addItem(`敵意${HOSTILE}のタイトル`);

    const listed = await run(["list"]);

    expect(listed.stdout.replaceAll("\n", "")).not.toMatch(UNSAFE);
  });

  test("keeps the JSON free of raw control characters and unchanged when read back", async () => {
    const number = await addItem(`敵意${HOSTILE}のタイトル`);

    const shown = await run(["show", String(number), "--json"]);

    expect([
      shown.stdout.replaceAll("\n", "").search(UNSAFE),
      JSON.parse(shown.stdout).item.title,
    ]).toEqual([-1, `敵意${HOSTILE}のタイトル`]);
  });
});

describe("the connection of the CLI", () => {
  // 受けた要求の数を数える小さなサーバー。
  function countingServer() {
    let hits = 0;
    const listener = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        hits += 1;
        return Response.json({ items: [] });
      },
    });
    return { listener, hits: () => hits };
  }

  test("does not send a request through the proxy of the environment", async () => {
    const proxy = countingServer();
    try {
      const result = await runCli(["products"], {
        env: {
          AFKTORY_URL: url,
          HTTP_PROXY: `http://127.0.0.1:${proxy.listener.port}`,
          http_proxy: `http://127.0.0.1:${proxy.listener.port}`,
          ALL_PROXY: `http://127.0.0.1:${proxy.listener.port}`,
        },
      });

      expect([result.code, proxy.hits()]).toEqual([0, 0]);
    } finally {
      await proxy.listener.stop(true);
    }
  });

  // 対照。何もしなければ、Bun の fetch は、ループバックの宛先も、環境のプロキシに送る。
  // この試験が通らなくなったら、上の試験は、何も確かめていない。
  test("would send the request through the proxy without the bypass", async () => {
    const proxy = countingServer();
    try {
      const child = Bun.spawn(
        ["bun", "-e", `await fetch(${JSON.stringify(`${url}/api/products`)})`],
        {
          env: {
            PATH: process.env["PATH"] ?? "",
            HTTP_PROXY: `http://127.0.0.1:${proxy.listener.port}`,
          },
          stdout: "ignore",
          stderr: "ignore",
        },
      );
      await child.exited;

      expect(proxy.hits()).toBe(1);
    } finally {
      await proxy.listener.stop(true);
    }
  });

  test("does not follow a redirect", async () => {
    const target = countingServer();
    const redirector = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () =>
        Response.redirect(`http://127.0.0.1:${target.listener.port}/x`, 307),
    });
    try {
      const result = await runCli(["add", "t"], {
        env: { AFKTORY_URL: `http://127.0.0.1:${redirector.port}` },
      });

      expect([result.code, target.hits()]).toEqual([1, 0]);
    } finally {
      await redirector.stop(true);
      await target.listener.stop(true);
    }
  });
});

describe("the access key the CLI sends", () => {
  const key = "a".repeat(43);
  let sent: string | null | undefined;
  let printed = "";

  beforeAll(async () => {
    // 送られたヘッダーを読むための、偽のサーバー。状態の答えは作らず、404 を返す。
    const listener = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => {
        sent = request.headers.get("Authorization");
        return Response.json({ error: "not-found" }, { status: 404 });
      },
    });
    const xdg = join(root, "xdg-of-the-key");
    const folder = join(xdg, "afktory", "access-keys");
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, String(listener.port)), `${key}\n`);
    try {
      const result = await runCli(["status"], {
        env: {
          AFKTORY_URL: `http://127.0.0.1:${listener.port}`,
          XDG_DATA_HOME: xdg,
        },
      });
      printed = result.stdout + result.stderr;
    } finally {
      await listener.stop(true);
    }
  });

  test("is the one of the port it talks to", () => {
    expect(sent).toBe(`Bearer ${key}`);
  });

  test("is not printed", () => {
    expect(printed).not.toContain(key);
  });
});
