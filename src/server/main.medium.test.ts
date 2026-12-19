import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
  const root = await mkdtemp(join(tmpdir(), "afk-factory-isolation-"));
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
      // 断るのは、見張りを始める前だが、断る処理が壊れても、本物の afkctl を動かさないよう、版を固定する。
      AFK_FACTORY_VERSION_OVERRIDE: FIXED_VERSION,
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
    "only AFK_FACTORY_DATA_DIR",
    (root: string) => ({ AFK_FACTORY_DATA_DIR: join(root, "data") }),
    "AFK_FACTORY_DATA_DIR is set but DATABASE_PATH is not",
  ],
  [
    "only DATABASE_PATH",
    (root: string) => ({ DATABASE_PATH: join(root, "afk-factory.db") }),
    "DATABASE_PATH is set but AFK_FACTORY_DATA_DIR is not",
  ],
  [
    // どちらも指定して、隔離の確かめを通す。レジストリの URL の確かめが、DB を開く前に断ることを見る。
    "an npm registry URL that is not a loopback address",
    (root: string) => ({
      DATABASE_PATH: join(root, "afk-factory.db"),
      AFK_FACTORY_DATA_DIR: join(root, "data"),
      AFK_FACTORY_NPM_REGISTRY_URL: "https://evil.example",
    }),
    'Invalid AFK_FACTORY_NPM_REGISTRY_URL "https://evil.example"',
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

// 本物の `main.ts` を、使い捨ての置き場で動かし、同じ DB を使う2つ目の起動が断られることを確かめる。
// PATH は空のフォルダだけにして、`gh` や `claude` に触れないようにする。版は、決まった値を渡して、git を読ませない。
const FIXED_VERSION = `v0.2.0@${"0123456789abcdef".repeat(2)}01234567`;
const LISTENING_TIMEOUT_MS = 30_000;

type Server = Bun.Subprocess<"ignore", "pipe", "pipe">;

function spawnServer(
  root: string,
  extraEnv: Readonly<Record<string, string>> = {},
): Server {
  return Bun.spawn([process.execPath, join(ROOT, "src/server/main.ts")], {
    cwd: ROOT,
    env: {
      PATH: join(root, "bin"),
      HOME: join(root, "home"),
      XDG_DATA_HOME: join(root, "xdg"),
      NODE_ENV: "production",
      PORT: "0",
      DATABASE_PATH: join(root, "afk-factory.db"),
      AFK_FACTORY_DATA_DIR: join(root, "data"),
      AFK_FACTORY_VERSION_OVERRIDE: FIXED_VERSION,
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
      ...extraEnv,
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
}

async function untilListening(server: Server): Promise<void> {
  const reader = server.stdout.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (!text.includes("Server running")) {
    const chunk = await reader.read();
    if (chunk.done) throw new Error(`the server exited early:\n${text}`);
    text += decoder.decode(chunk.value, { stream: true });
  }
  reader.releaseLock();
}

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "afk-factory-lock-main-"));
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
      `Another server already holds the database ${join(root, "afk-factory.db")} (pid ${first?.pid}`,
    );
  });

  test("leaves the holder file of the live server alone", async () => {
    const text = await Bun.file(join(root, "afk-factory.db.lock.json")).json();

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
    const holder = await Bun.file(
      join(root, "afk-factory.db.lock.json"),
    ).json();

    expect(holder.pid).toBe(next?.pid);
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

  test("removes its holder file, so that no dead pid is left behind", async () => {
    expect(
      await Bun.file(join(root, "afk-factory.db.lock.json")).exists(),
    ).toBe(false);
  });
});
