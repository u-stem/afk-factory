import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { AGENT_GITHUB_PATH } from "@/server/domain/agent-github";
import { AGENT_TELEMETRY_PATH } from "@/server/domain/agent-telemetry";
import { ASSISTANT_MCP_PATH } from "@/server/domain/assistant-tools";
import { openDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

// 本物の `main.ts` を本番モードで起動し、DB とデータのフォルダの片方だけを動かした起動が、何も作らずに断られることを確かめる。
// `HOME` と `XDG_DATA_HOME` も使い捨てのフォルダにする。断る処理が壊れても、本物のデータの置き場に触れない。

const ROOT = join(import.meta.dir, "..", "..");
const EXIT_TIMEOUT_MS = 30_000;

type Outcome = {
  readonly code: number;
  readonly stderr: string;
  // 使い捨ての置き場の下に、起動が作ったもの。最初からある `home` と `xdg` は含めない。
  readonly created: readonly string[];
  // 最初からある `home` と `xdg` の中に、起動が作ったもの。
  readonly createdInside: readonly string[];
};

async function startRefused(
  extraEnv: (root: string) => Record<string, string>,
): Promise<{ outcome: Outcome; root: string }> {
  const root = await mkdtemp(join(tmpdir(), "afktory-isolation-"));
  await mkdir(join(root, "home"));
  await mkdir(join(root, "xdg"));
  const child = Bun.spawn(["bun", join(ROOT, "src/server/main.ts")], {
    cwd: ROOT,
    env: {
      PATH: process.env["PATH"] ?? "",
      HOME: join(root, "home"),
      XDG_DATA_HOME: join(root, "xdg"),
      NODE_ENV: "production",
      PORT: "0",
      // 断るのは、見張りを始める前だが、断る処理が壊れても、本物の CLI を動かさないよう、版を固定する。
      AFKTORY_VERSION_OVERRIDE: FIXED_VERSION,
      // Bun が `$HOME/Library/Caches/bun` に作る変換の保存を止める。ファクトリーが作ったものだけを見るため。
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
      ...extraEnv(root),
    },
    stdin: "ignore",
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, code] = await Promise.all([
    new Response(child.stderr).text(),
    child.exited,
  ]);
  const created = (await readdir(root)).filter(
    (name) => name !== "home" && name !== "xdg",
  );
  const createdInside = [
    ...(await readdir(join(root, "home"))),
    ...(await readdir(join(root, "xdg"))),
  ];
  return { outcome: { code, stderr, created, createdInside }, root };
}

describe.each([
  [
    "only AFKTORY_DATA_DIR",
    (root: string) => ({ AFKTORY_DATA_DIR: join(root, "data") }),
    "AFKTORY_DATA_DIR is set but DATABASE_PATH is not",
  ],
  [
    "only DATABASE_PATH",
    (root: string) => ({ DATABASE_PATH: join(root, "afktory.db") }),
    "DATABASE_PATH is set but AFKTORY_DATA_DIR is not",
  ],
  [
    // どちらも指定して、隔離の確かめを通す。レジストリの URL の確かめが、DB を開く前に断ることを見る。
    "an npm registry URL that is not a loopback address",
    (root: string) => ({
      DATABASE_PATH: join(root, "afktory.db"),
      AFKTORY_DATA_DIR: join(root, "data"),
      AFKTORY_NPM_REGISTRY_URL: "https://evil.example",
    }),
    'Invalid AFKTORY_NPM_REGISTRY_URL "https://evil.example"',
  ],
  [
    "the access key turned off",
    (root: string) => ({
      DATABASE_PATH: join(root, "afktory.db"),
      AFKTORY_DATA_DIR: join(root, "data"),
      AFKTORY_OPEN_ACCESS: "1",
    }),
    "Refusing to start in production mode: AFKTORY_OPEN_ACCESS=1 turns off the access key.",
  ],
])("a production start with %s", (_case, extraEnv, reason) => {
  let outcome: Outcome | undefined;
  let root = "";

  beforeAll(async () => {
    const result = await startRefused(extraEnv);
    outcome = result.outcome;
    root = result.root;
  }, EXIT_TIMEOUT_MS);

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("exits with a failure code", () => {
    expect(outcome?.code).toBe(1);
  });

  test("prints the reason", () => {
    expect(outcome?.stderr).toContain(reason);
  });

  test("creates nothing next to the home and the data home", () => {
    expect(outcome?.created).toEqual([]);
  });

  test("creates nothing inside the home and the data home", () => {
    expect(outcome?.createdInside).toEqual([]);
  });
});

test(
  "refuses to start while the data is only in the former place, and creates nothing",
  async () => {
    const { outcome, root } = await startRefused((folder) => {
      mkdirSync(join(folder, "xdg", "afk-factory", "claude"), {
        recursive: true,
      });
      return {};
    });
    await rm(root, { recursive: true, force: true });

    expect(outcome).toEqual({
      code: 1,
      stderr: expect.stringContaining("has not been moved"),
      created: [],
      createdInside: ["afk-factory"],
    });
  },
  EXIT_TIMEOUT_MS,
);

// 本物の `main.ts` を、使い捨ての置き場で動かし、同じ DB を使う2つ目の起動が断られることを確かめる。
// PATH は空のフォルダだけにして、`gh` や `claude` に触れないようにする。版は、決まった値を渡して、git を読ませない。
const FIXED_VERSION = `v0.2.0@${"0123456789abcdef".repeat(2)}01234567`;
const LISTENING_TIMEOUT_MS = 30_000;

type Server = Bun.Subprocess<"ignore", "pipe", "pipe">;

function spawnServer(
  root: string,
  extraEnv: Readonly<Record<string, string>> = {},
  bunArgs: readonly string[] = [],
  entry: string = join(ROOT, "src/server/main.ts"),
): Server {
  return Bun.spawn([process.execPath, ...bunArgs, entry], {
    cwd: ROOT,
    env: {
      PATH: join(root, "bin"),
      HOME: join(root, "home"),
      XDG_DATA_HOME: join(root, "xdg"),
      NODE_ENV: "production",
      PORT: "0",
      DATABASE_PATH: join(root, "afktory.db"),
      AFKTORY_DATA_DIR: join(root, "data"),
      AFKTORY_VERSION_OVERRIDE: FIXED_VERSION,
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
      ...extraEnv,
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
}

function untilListening(server: Server): Promise<void> {
  return untilOutput(server, "Server running");
}

async function untilOutput(server: Server, expected: string): Promise<void> {
  const reader = server.stdout.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (!text.includes(expected)) {
    const chunk = await reader.read();
    if (chunk.done) throw new Error(`the server exited early:\n${text}`);
    text += decoder.decode(chunk.value, { stream: true });
  }
  reader.releaseLock();
}

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "afktory-lock-main-"));
  for (const name of ["bin", "home", "xdg"]) await mkdir(join(root, name));
  return root;
}

describe("a second start on a database a live server holds", () => {
  let root = "";
  let first: Server | undefined;
  let refused: { code: number; stderr: string } | undefined;

  beforeAll(async () => {
    root = await makeRoot();
    first = spawnServer(root);
    await untilListening(first);
    const second = spawnServer(root);
    try {
      const [stderr, code] = await Promise.all([
        new Response(second.stderr).text(),
        second.exited,
      ]);
      refused = { code, stderr };
    } finally {
      // 断られなかったときも、2つ目を残さない。
      second.kill("SIGKILL");
    }
  }, LISTENING_TIMEOUT_MS);

  afterAll(async () => {
    first?.kill("SIGKILL");
    await first?.exited;
    await rm(root, { recursive: true, force: true });
  });

  test("exits with the code for a database in use", () => {
    expect(refused?.code).toBe(75);
  });

  test("names the database and the holder", () => {
    expect(refused?.stderr).toContain(
      `Another server already holds the database ${join(root, "afktory.db")} (pid ${first?.pid}`,
    );
  });

  test("leaves the holder file of the live server alone", async () => {
    const text = await Bun.file(join(root, "afktory.db.lock.json")).json();

    expect(text.pid).toBe(first?.pid);
  });
});

describe("a server that was stopped with SIGTERM", () => {
  let root = "";
  let code = 0;
  let next: Server | undefined;

  beforeAll(async () => {
    root = await makeRoot();
    const server = spawnServer(root);
    await untilListening(server);
    server.kill("SIGTERM");
    code = await server.exited;
    next = spawnServer(root);
    await untilListening(next);
  }, LISTENING_TIMEOUT_MS);

  afterAll(async () => {
    next?.kill("SIGKILL");
    await next?.exited;
    await rm(root, { recursive: true, force: true });
  });

  test("exits with 128 plus the signal number", () => {
    expect(code).toBe(143);
  });

  test("lets the next server take the database", async () => {
    const holder = await Bun.file(join(root, "afktory.db.lock.json")).json();

    expect(holder.pid).toBe(next?.pid);
  });
});

// 記録された起動の、理由と終わり方。古い順に並べる。
function startsIn(root: string): unknown[] {
  const db = new Database(join(root, "afktory.db"));
  try {
    return db
      .query("SELECT reason, ended_by FROM server_starts ORDER BY id")
      .values();
  } finally {
    db.close();
  }
}

describe("the reasons of the starts of a real server", () => {
  let root = "";
  let hangUpCode = 0;
  let marksLeft = true;
  const servers: Server[] = [];

  async function start(): Promise<Server> {
    const server = spawnServer(root);
    servers.push(server);
    await untilListening(server);
    return server;
  }

  async function stop(server: Server, signal: NodeJS.Signals): Promise<number> {
    server.kill(signal);
    return await server.exited;
  }

  // CLI が置く印。書き方は、`stop-mark-parity.medium.test.ts` が CLI と突き合わせる。
  async function mark(server: Server, by: string, confirmed: boolean) {
    const at = new Date().toISOString();
    await Bun.write(
      join(root, "afktory.db.stop.json"),
      JSON.stringify({ marks: [{ pid: server.pid, by, at, confirmed }] }),
    );
  }

  beforeAll(async () => {
    root = await makeRoot();
    hangUpCode = await stop(await start(), "SIGHUP");
    await stop(await start(), "SIGINT");
    await stop(await start(), "SIGKILL");
    const updated = await start();
    await mark(updated, "update", false);
    await stop(updated, "SIGTERM");
    // 合図に答えずに強制終了された、という状況。
    const forced = await start();
    await mark(forced, "manual", true);
    await stop(forced, "SIGKILL");
    await stop(await start(), "SIGTERM");
    await start();
    marksLeft = await Bun.file(join(root, "afktory.db.stop.json")).exists();
  }, 2 * LISTENING_TIMEOUT_MS);

  afterAll(async () => {
    for (const server of servers) server.kill("SIGKILL");
    await rm(root, { recursive: true, force: true });
  });

  test("follow how the server before each one ended", () => {
    expect(startsIn(root)).toEqual([
      ["unknown", "SIGHUP"],
      ["manual", "SIGINT"],
      ["manual", null],
      ["unexpected", "SIGTERM"],
      ["update", null],
      ["manual", "SIGTERM"],
      ["unknown", null],
    ]);
  });

  test("end a server whose terminal was closed like the other signals", () => {
    expect(hangUpCode).toBe(129);
  });

  test("leave no marks behind", () => {
    expect(marksLeft).toBe(false);
  });
});

describe("a server that bun --hot evaluates again", () => {
  let root = "";
  let starts: unknown[] = [];

  beforeAll(async () => {
    root = await makeRoot();
    // `src/` のファイルに触れずに評価し直させるため、`main.ts` を読む入口を、使い捨ての置き場に作る。
    const entry = join(root, "entry.ts");
    const text = (turn: number) =>
      `await import(${JSON.stringify(join(ROOT, "src/server/main.ts"))});\nconsole.log("evaluated ${turn}");\n`;
    await Bun.write(entry, text(1));
    const server = spawnServer(root, { PORT: "0" }, ["--hot"], entry);
    try {
      await untilOutput(server, "evaluated 1");
      await Bun.write(entry, text(2));
      await untilOutput(server, "evaluated 2");
      server.kill("SIGINT");
      await server.exited;
      starts = startsIn(root);
    } finally {
      server.kill("SIGKILL");
    }
  }, LISTENING_TIMEOUT_MS);

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("keeps one start, and writes its end with the new database", () => {
    expect(starts).toEqual([["unknown", "SIGINT"]]);
  });
});

// サーバーが待ち受けた後に、`body` を流す。`main.ts` の外から、受け止めていない失敗と、入口の例外を起こすために、先に読み込ませる。
async function failingPreload(root: string, body: string): Promise<string> {
  const path = join(root, "fail.ts");
  await Bun.write(
    path,
    `const storageError = () => Object.assign(new Error("SECRET value"), { name: "SQLiteError", code: "SQLITE_FULL" });
const serve = Bun.serve;
Bun.serve = (options) => {
  const server = serve({ ...options, routes: { ...options.routes, "/fail": () => { throw storageError(); } } });
  setTimeout(() => { ${body} }, 200);
  return server;
};
`,
  );
  return path;
}

describe("a server that is killed while it cleans up after a signal", () => {
  let root = "";
  let killedBy: Server["signalCode"] = null;

  beforeAll(async () => {
    root = await makeRoot();
    // 後始末の関数を、自分を強制終了するものに替えてから、合図を送る。
    const server = spawnServer(root, {}, [
      "--preload",
      await failingPreload(
        root,
        `Reflect.set(globalThis, Symbol.for("afktory.runner"), () => process.kill(process.pid, "SIGKILL")); process.kill(process.pid, "SIGTERM");`,
      ),
    ]);
    try {
      await server.exited;
      killedBy = server.signalCode;
    } finally {
      server.kill("SIGKILL");
    }
  }, LISTENING_TIMEOUT_MS);

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("does not finish the cleanup", () => {
    expect(killedBy).toBe("SIGKILL");
  });

  test("has already written how it ended", () => {
    expect(startsIn(root)).toEqual([["unknown", "SIGTERM"]]);
  });
});

const STAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}( |$)/;

describe.each([
  [
    "throws",
    "throw storageError();",
    "Uncaught exception:",
    [{ source: "uncaught", kind: "SQLiteError SQLITE_FULL", count: 1 }],
  ],
  [
    "rejects",
    "void Promise.reject(storageError());",
    "Unhandled rejection:",
    [{ source: "uncaught", kind: "SQLiteError SQLITE_FULL", count: 1 }],
  ],
  [
    "throws in a route",
    `void fetch(server.url + "fail").then(async (response) => { console.log(response.status, await response.text()); process.exit(1); });`,
    "Unexpected error in a route:",
    [{ source: "route", kind: "SQLiteError SQLITE_FULL", count: 1 }],
  ],
])("the log of a server that %s", (_case, body, message, counted) => {
  let root = "";
  let code = 0;
  let stdout = "";
  let stderr = "";

  beforeAll(async () => {
    root = await makeRoot();
    const server = spawnServer(root, {}, [
      "--preload",
      await failingPreload(root, body),
    ]);
    try {
      [stdout, stderr, code] = await Promise.all([
        new Response(server.stdout).text(),
        new Response(server.stderr).text(),
        server.exited,
      ]);
    } finally {
      server.kill("SIGKILL");
    }
  }, LISTENING_TIMEOUT_MS);

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("exits with 1", () => {
    expect(code).toBe(1);
  });

  test("has the time on every line", () => {
    const lines = `${stdout}${stderr}`.trimEnd().split("\n");

    expect(lines.filter((line) => !STAMP.test(line))).toEqual([]);
    expect(stdout).toContain("Server running at");
  });

  test("names the error without its text", () => {
    expect(stderr).toContain(`${message} SQLiteError SQLITE_FULL`);
    expect(stderr).not.toContain("SECRET");
  });

  test(`counts ${counted.length} internal error(s)`, () => {
    const db = new Database(join(root, "afktory.db"));
    try {
      expect(
        db
          .query(
            "SELECT source, kind, count FROM internal_error_counts WHERE kind = 'SQLiteError SQLITE_FULL'",
          )
          .all(),
      ).toEqual([...counted]);
    } finally {
      db.close();
    }
  });
});

describe("a start that stops after it took the lock", () => {
  let root = "";
  let code = 0;
  let listener: ReturnType<typeof Bun.serve> | undefined;

  beforeAll(async () => {
    root = await makeRoot();
    // 使用中のポートは、OS が選んだものを、こちらが先に使う。本物のファクトリーのポートは使わない。
    listener = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response(""),
    });
    const server = spawnServer(root, { PORT: String(listener.port) });
    try {
      code = await server.exited;
    } finally {
      server.kill("SIGKILL");
    }
  }, LISTENING_TIMEOUT_MS);

  afterAll(async () => {
    await listener?.stop(true);
    await rm(root, { recursive: true, force: true });
  });

  test("stops because the port is in use", () => {
    expect(code).toBe(1);
  });

  test("is not recorded as a start", () => {
    expect(startsIn(root)).toEqual([]);
  });

  test("removes its holder file, so that no dead pid is left behind", async () => {
    expect(await Bun.file(join(root, "afktory.db.lock.json")).exists()).toBe(
      false,
    );
  });
});

// アクセスキーの場所。サーバーの `XDG_DATA_HOME` の下に、ポートごとに置く。
function accessKeyOf(root: string, port: number): string {
  return join(root, "xdg", "afktory", "access-keys", String(port));
}

describe("the access key of a server on a port the OS chose", () => {
  let root = "";
  let mode: number | undefined;
  let text = "";
  let left = true;

  beforeAll(async () => {
    root = await makeRoot();
    const server = spawnServer(root);
    try {
      await untilListening(server);
      const holder = await Bun.file(join(root, "afktory.db.lock.json")).json();
      const path = accessKeyOf(root, holder.port);
      mode = (await stat(path)).mode & 0o777;
      text = await Bun.file(path).text();
      server.kill("SIGTERM");
      await server.exited;
      left = await Bun.file(path).exists();
    } finally {
      server.kill("SIGKILL");
    }
  }, LISTENING_TIMEOUT_MS);

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("is under the data home while the server listens", () => {
    expect(text).toMatch(/^[A-Za-z0-9_-]{43}\n$/);
  });

  test("is readable by its owner only", () => {
    expect(mode).toBe(0o600);
  });

  test("is removed when the server is stopped", () => {
    expect(left).toBe(false);
  });
});

describe.each([
  ["a key can be written", false],
  ["a folder is in the way", true],
])("a start on a fixed port when %s", (_case, blocked) => {
  let root = "";
  let stderr = "";
  let port = 0;
  let created = false;
  let database = false;
  let listener: ReturnType<typeof Bun.serve> | undefined;

  beforeAll(async () => {
    root = await makeRoot();
    // ポートを先に使い、待ち受けより前に鍵を用意することを、固定のポートなしで確かめる。
    listener = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response(""),
    });
    port = listener.port ?? 0;
    if (blocked) await mkdir(accessKeyOf(root, port), { recursive: true });
    const server = spawnServer(root, { PORT: String(port) });
    try {
      [stderr] = await Promise.all([
        new Response(server.stderr).text(),
        server.exited,
      ]);
    } finally {
      server.kill("SIGKILL");
    }
    created = await Bun.file(accessKeyOf(root, port)).exists();
    database = await Bun.file(join(root, "afktory.db")).exists();
  }, LISTENING_TIMEOUT_MS);

  afterAll(async () => {
    await listener?.stop(true);
    await rm(root, { recursive: true, force: true });
  });

  if (blocked) {
    test("says which key could not be prepared", () => {
      expect(stderr).toContain(
        `Failed to prepare the access key at ${accessKeyOf(root, port)}: `,
      );
    });

    test("stops before it opens the database", () => {
      expect(database).toBe(false);
    });
  } else {
    test("has the key before it listens", () => {
      expect(created).toBe(true);
    });
  }
});

// サーバーが出した URL を読む。
async function listeningUrl(server: Server): Promise<string> {
  const reader = server.stdout.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let url: string | undefined;
  while (url === undefined) {
    const chunk = await reader.read();
    if (chunk.done) throw new Error(`the server exited early:\n${text}`);
    text += decoder.decode(chunk.value, { stream: true });
    url = /Server running at (http:\/\/127\.0\.0\.1:\d+\/)/.exec(text)?.[1];
  }
  reader.releaseLock();
  return url;
}

describe("the entries of a real server and the access key", () => {
  let root = "";
  let server: Server | undefined;
  let url = "";
  let key = "";

  beforeAll(async () => {
    root = await makeRoot();
    // ブラウザは開かない。頼まれた URL を残すだけの偽物を渡す。
    placeFakeCommand(
      join(root, "open"),
      `printf '%s\\n' "$1" >> '${root}/opened'`,
    );
    server = spawnServer(root, {
      AFKTORY_OPENER_PATH: join(root, "open"),
    });
    url = await listeningUrl(server);
    const port = Number(new URL(url).port);
    key = (await Bun.file(accessKeyOf(root, port)).text()).trim();
  }, LISTENING_TIMEOUT_MS);

  afterAll(async () => {
    server?.kill("SIGKILL");
    await server?.exited;
    await rm(root, { recursive: true, force: true });
  });

  const listTools = (headers: Record<string, string>) =>
    fetch(`${url}mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });

  test("refuses GET /api/factory without the key", async () => {
    expect((await fetch(`${url}api/factory`)).status).toBe(401);
  });

  test("answers GET /api/factory with the key", async () => {
    const response = await fetch(`${url}api/factory`, {
      headers: { Authorization: `Bearer ${key}` },
    });

    expect(response.status).toBe(200);
  });

  test("refuses POST /mcp without the key", async () => {
    expect((await listTools({})).status).toBe(401);
  });

  test("answers POST /mcp with the key", async () => {
    const response = await listTools({ Authorization: `Bearer ${key}` });

    expect(response.status).toBe(200);
  });

  test.each([
    [".well-known/oauth-authorization-server", 404],
    ["register", 400],
  ])(
    "answers an OAuth client at /%s with JSON, not with the screen",
    async (path, status) => {
      const response = await fetch(`${url}${path}`, {
        method: path === "register" ? "POST" : "GET",
      });

      expect([response.status, response.headers.get("Content-Type")]).toEqual([
        status,
        "application/json;charset=utf-8",
      ]);
    },
  );

  // 要求の `Host` は、呼ぶ側が書ける。開く URL に使うと、ほかの待ち受けに番号を送らせることができる。
  test("opens its own address, whatever port the Host header names", async () => {
    const host = `127.0.0.1:${Number(new URL(url).port) + 1}`;
    const response = await fetch(`${url}api/sign-in/open`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Host: host },
      body: "{}",
    });
    const opened = (await Bun.file(join(root, "opened")).text()).trim();

    expect([response.status, opened.split("#")[0]]).toEqual([204, url]);
  });

  // サーバー全体の上限は、画像を受けるルートに合わせて大きい。画像を受けない入口は、どれも手前で断る。
  // 本文を読む前に断るので、鍵は要らない。
  const ENTRIES = [
    "api",
    "api/sign-in/key",
    "api/work-items",
    "mcp",
    AGENT_GITHUB_PATH.slice(1),
    ASSISTANT_MCP_PATH.slice(1),
    AGENT_TELEMETRY_PATH.slice(1),
    "register",
    ".well-known/oauth-authorization-server",
  ];

  test.each(ENTRIES)(
    "refuses a request body over 512 KiB (%s)",
    async (path) => {
      const response = await fetch(`${url}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "x".repeat(524_289),
      });

      expect(response.status).toBe(413);
    },
  );

  test.each(ENTRIES)(
    "refuses a request body over 512 KiB that does not tell its length (%s)",
    async (path) => {
      const response = await fetch(`${url}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: new Blob(["x".repeat(524_289)]).stream(),
      });

      expect(response.status).toBe(413);
    },
  );

  // 長さを名乗らない要求は、読んだ本文で組み直して渡す。組み直しても、本文とヘッダーが入口に届くことを確かめる。
  test("answers a small request that does not tell its length", async () => {
    const response = await fetch(`${url}mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${key}`,
      },
      body: new Blob([
        JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      ]).stream(),
    });

    expect(response.status).toBe(200);
  });

  // 上限の枚数と大きさの画像が、サーバー全体の上限に収まることを確かめる。
  function postImages(headers: Record<string, string>) {
    const body = new FormData();
    body.append("item", JSON.stringify({ title: "Images", kind: "chore" }));
    for (let count = 0; count < 5; count += 1) {
      const image = new Uint8Array(5 * 1024 * 1024);
      image.set([0xff, 0xd8, 0xff]);
      body.append("image", new File([image], "a.jpg"));
    }
    return fetch(`${url}api/work-items/with-images`, {
      method: "POST",
      headers,
      body,
    });
  }

  test("takes the most and the largest images with the key", async () => {
    const response = await postImages({ Authorization: `Bearer ${key}` });

    expect(response.status).toBe(201);
  });

  test("refuses the images without the key", async () => {
    expect((await postImages({})).status).toBe(401);
  });

  test("gives the key for the code in the opened URL", async () => {
    const opened = (await Bun.file(join(root, "opened")).text()).trim();
    const response = await fetch(`${url}api/sign-in/key`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: opened.split("#sign-in=")[1] }),
    });

    expect(await response.json()).toEqual({ key });
  });
});

// このマシンの、ループバックでない IPv4 のアドレス。ネットワークにつながっていなければ undefined。
// つなぐ相手は自分のマシンなので、通信は外に出ない。
const NETWORK_ADDRESS = Object.values(networkInterfaces())
  .flatMap((addresses) => addresses ?? [])
  .find((address) => address.family === "IPv4" && !address.internal)?.address;

// TCP でつながるかを答える。`fetch` は `HTTP_PROXY` に従うので、使わない。
function connects(hostname: string, port: number): Promise<boolean> {
  const attempt = Bun.connect({ hostname, port, socket: { data() {} } }).then(
    (socket) => {
      socket.end();
      return true;
    },
    () => false,
  );
  // 返事のないアドレスを、待ち続けない。
  return Promise.race([attempt, Bun.sleep(2_000).then(() => false)]);
}

describe("the listening address of a real server", () => {
  let root = "";
  let server: Server | undefined;
  let port = 0;

  beforeAll(async () => {
    root = await makeRoot();
    server = spawnServer(root);
    // 出す URL は、待ち受ける名前で変わるので、URL でなく、持ち主の情報からポートを読む。
    await untilListening(server);
    const holder = await Bun.file(join(root, "afktory.db.lock.json")).json();
    port = holder.port;
  }, LISTENING_TIMEOUT_MS);

  afterAll(async () => {
    server?.kill("SIGKILL");
    await server?.exited;
    await rm(root, { recursive: true, force: true });
  });

  test.skipIf(NETWORK_ADDRESS === undefined)(
    "is reachable through the loopback address only, not an address of the network",
    async () => {
      // ループバックでつながることも見る。ポートを読み違えても、通らないようにするためである。
      const reached = [
        await connects("127.0.0.1", port),
        await connects(NETWORK_ADDRESS ?? "", port),
      ];

      expect(reached).toEqual([true, false]);
    },
  );
});

// DB を開けない起動は、例外の文を残す。文(`no such column` など)が、原因の手がかりになるためである。
describe("a start on a file that is not a database", () => {
  let outcome: Outcome | undefined;
  let root = "";

  beforeAll(async () => {
    const result = await startRefused((dir) => {
      const path = join(dir, "afktory.db");
      writeFileSync(path, "not a database ".repeat(100));
      return {
        DATABASE_PATH: path,
        AFKTORY_DATA_DIR: join(dir, "data"),
      };
    });
    outcome = result.outcome;
    root = result.root;
  }, EXIT_TIMEOUT_MS);

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("prints the message of the database", () => {
    expect(outcome?.stderr).toContain("file is not a database");
  });
});

// 待ち受けの後に、進行中のタスクと実行を DB に直に書く。起動時の手当ては終わっていて、流れもないので、
// 一時停止になるのは、着手の見張りが、流れのない実行を立て直すときだけである。
function addRunningRun(path: string): () => string | undefined {
  const db = openDatabase(path, { backup: false });
  const at = new Date();
  createSqliteWorkItemRepository(db).add({
    id: "item-a",
    source: "ui",
    title: "Title",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "running",
    createdAt: at,
    updatedAt: at,
  });
  const runs = createSqliteRunRepository(db);
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: "run-1",
    workItemId: "item-a",
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: at,
  });
  return () => runs.findById("run-1")?.result;
}

describe("a running run without a flow on a real server", () => {
  let root = "";
  let server: Server | undefined;
  let result: string | undefined;

  beforeAll(async () => {
    root = await makeRoot();
    server = spawnServer(root);
    const url = await listeningUrl(server);
    const port = Number(new URL(url).port);
    const key = (await Bun.file(accessKeyOf(root, port)).text()).trim();
    const read = addRunningRun(join(root, "afktory.db"));
    // 止めるのをやめる操作は、着手の見張りをすぐ流す。次の間隔を待たないために呼ぶ。
    await fetch(`${url}api/factory/hold`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${key}` },
    });
    const giveUpAt = Date.now() + 10_000;
    for (result = read(); result === "running" && Date.now() < giveUpAt;) {
      await Bun.sleep(20);
      result = read();
    }
  }, LISTENING_TIMEOUT_MS);

  afterAll(async () => {
    server?.kill("SIGKILL");
    await server?.exited;
    await rm(root, { recursive: true, force: true });
  });

  test("is paused by the start watcher", () => {
    expect(result).toBe("paused");
  });
});
