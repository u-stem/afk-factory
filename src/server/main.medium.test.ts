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
