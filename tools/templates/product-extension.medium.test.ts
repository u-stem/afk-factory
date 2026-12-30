import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { EXTENSION_TEMPLATE_FILES } from "@/client/features/products/lib/create-extension";
import { EXTENSION_TEMPLATE_FILES as SERVER_TEMPLATE_FILES } from "@/server/domain/extension-repository";
import { readProductStage } from "@/server/infrastructure/agent/product-stage";
import { createGitWorkspace } from "@/server/infrastructure/git/git-workspace";

import { readmeExamples } from "./readme-examples";

// 拡張リポジトリのテンプレート(templates/product-extension/)が、ファクトリーの読み方に合っていることを確かめる。
// テンプレートは、利用者が写して使う。読み方が変わったときに、テンプレートと README の例が古くならないための検査。
// - テンプレートそのものを、本物の git のリポジトリにして、`readProductStage` で読む。
// - README に「`<パス>` の例です。」の印を付けて書いた、1つのファイル全体の例を、空の拡張リポジトリの同じパスに置いて読む。
// テンプレートの使い方と、テンプレートに置かないものの理由は docs/reference/repositories.md の「テンプレートから作る」にある。
// このフォルダのファイルは、`bun fmt` が整形する。oxlint、knip、depcruise は `src/` だけを読むので、テンプレートには掛からない。
// README の行と文体は、tools/doc-check の検査に含める。

const REPO_ROOT = join(import.meta.dir, "..", "..");
const TEMPLATE_DIR = join(REPO_ROOT, "templates", "product-extension");

// テストの上限。git はすぐ終わるが、負荷の高い CI でも間に合う長さにする。
const TIMEOUT_MS = 10_000;

const FULL_NAME = "acme/blog-kit";

// このサーバーが待ち受けているポート。テンプレートと例は、自分自身を指すサーバーを持たない。
const FACTORY_PORTS = [23501, 23500];

let folder: string;
let home: string;
let origin: string;
let seed: string;
let git: ReturnType<typeof createGitWorkspace>;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "product-extension-"));
  home = join(folder, "home");
  origin = join(folder, "origin.git");
  seed = join(folder, "seed");
  mkdirSync(home);
  mkdirSync(seed);
  gitOk(["init", "--quiet", "--bare", "--initial-branch=trunk", origin]);
  git = createGitWorkspace({
    reposDir: join(folder, "repos"),
    env: { PATH: process.env.PATH ?? "", HOME: home },
    timeoutMs: TIMEOUT_MS,
    cloneUrl: () => pathToFileURL(origin).href,
  });
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// テストの側で動かす git の環境。利用者の git の設定を読まず、書かない。
function testGitEnv(): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "",
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
}

function gitOk(args: readonly string[]): string {
  const result = Bun.spawnSync(["git", ...args], {
    cwd: folder,
    env: testGitEnv(),
  });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  }
  return result.stdout.toString();
}

// origin に、`files` を1つのコミットにして足し、複製を最新にしてから、その SHA を返す。
async function commitToOrigin(
  files: Readonly<Record<string, string>>,
): Promise<string> {
  for (const [path, content] of Object.entries(files)) {
    const target = join(seed, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  const at = [`--git-dir=${origin}`, `--work-tree=${seed}`];
  gitOk([...at, "add", "--all"]);
  gitOk([...at, "commit", "--quiet", "--allow-empty", "--message", "change"]);
  const sha = gitOk([...at, "rev-parse", "HEAD"]).trim();
  const synced = await git.sync(FULL_NAME);
  expect(synced.ok).toBe(true);
  return sha;
}

async function read(files: Readonly<Record<string, string>>) {
  const sha = await commitToOrigin(files);
  return readProductStage(git, FULL_NAME, sha, FACTORY_PORTS);
}

// 読めたときの段を返す。読めなかったら、テストを止める。
async function readStage(files: Readonly<Record<string, string>>) {
  const result = await read(files);
  if (!result.ok) {
    throw new Error(`expected the stage to read: ${JSON.stringify(result)}`);
  }
  return result.stage;
}

// 重ねたものを、種類ごとに数えた形。
function layered(stage: Awaited<ReturnType<typeof readStage>>) {
  return {
    instructions: stage.instructions.map(({ name }) => name),
    skills: stage.skills.map(({ name }) => name),
    agents: stage.agents.map(({ name }) => name),
    mcpServers: Object.keys(stage.mcpServers),
    allow: stage.allow,
    deny: stage.deny,
    skipped: stage.skipped,
    hooks: stage.hooks,
  };
}

const NOTHING_LAYERED = {
  instructions: [],
  skills: [],
  agents: [],
  mcpServers: [],
  allow: [],
  deny: [],
  skipped: [],
  hooks: false,
};

async function templateFiles(): Promise<Record<string, string>> {
  const paths = Array.from(
    new Bun.Glob("**/*").scanSync({ cwd: TEMPLATE_DIR, dot: true }),
  ).sort();
  return Object.fromEntries(
    await Promise.all(
      paths.map(
        async (path) =>
          [path, await Bun.file(join(TEMPLATE_DIR, path)).text()] as const,
      ),
    ),
  );
}

describe("the template", () => {
  // 置かないものは、docs/reference/repositories.md の「テンプレートから作る」に理由がある。
  // 手を入れずに残った置き場所が、そのまま全実行に渡ることと、見本の欄がすべての PR に足されること、
  // この Mac でコマンドが動き始めることを、防ぐため。
  test("holds only the README and empty permission rules", async () => {
    expect(Object.keys(await templateFiles())).toEqual([
      "README.md",
      "settings.json",
    ]);
  });

  // 作るダイアログは、これらのファイルを push すると、作る前に言う。サーバーが push するのも、同じファイルだけである。
  test("holds the files that the creation dialog names", async () => {
    expect(Object.keys(await templateFiles())).toEqual([
      ...EXTENSION_TEMPLATE_FILES,
    ]);
  });

  test("holds the files that the server pushes", async () => {
    expect([...EXTENSION_TEMPLATE_FILES]).toEqual([...SERVER_TEMPLATE_FILES]);
  });

  test("has settings.json with empty allow and deny", async () => {
    const { "settings.json": settings = "" } = await templateFiles();

    expect(JSON.parse(settings)).toEqual({
      permissions: { allow: [], deny: [] },
    });
  });

  test("reads as a valid extension repository", async () => {
    const result = await read(await templateFiles());

    expect(result.ok).toBe(true);
  });

  test("layers nothing on a run", async () => {
    const stage = await readStage(await templateFiles());

    expect(layered(stage)).toEqual(NOTHING_LAYERED);
  });
});

// README が1つのファイルの全体の例として書く、パスの一覧。
// 拡張リポジトリの置き方の7つの種類を、1つずつ含む。README の綴りの違いで、例が読まれない場所に置かれるのを防ぐ。
const EXAMPLE_PATHS = [
  "instructions.md",
  "skills/release-notes/SKILL.md",
  "agents/reviewer.md",
  "mcp.json",
  "settings.json",
  "pr-template.md",
  "hooks/hooks.json",
  "hooks/guard.sh",
];

async function examples() {
  const { "README.md": readme = "" } = await templateFiles();
  return readmeExamples(readme);
}

// 例を、空の拡張リポジトリに置いた形。`hooks.json` が呼ぶスクリプトは、同じ `hooks/` の例なので、一緒に置く。
function placed(
  all: readonly { readonly path: string; readonly content: string }[],
  path: string,
): Record<string, string> {
  const group = (file: string) => (file.startsWith("hooks/") ? "hooks" : file);
  return Object.fromEntries(
    all
      .filter((example) => group(example.path) === group(path))
      .map((example) => [example.path, example.content]),
  );
}

describe("the examples of the template README", () => {
  test("are the files of every kind the extension repository reads", async () => {
    expect((await examples()).map(({ path }) => path)).toEqual(EXAMPLE_PATHS);
  });

  test.each(EXAMPLE_PATHS.map((path) => [path]))(
    "%s is valid in an otherwise empty extension repository",
    async (path) => {
      const result = await read(placed(await examples(), path));

      expect(result.ok).toBe(true);
    },
  );

  test("layer one part of each kind when they are placed together", async () => {
    const all = await examples();
    const stage = await readStage(
      Object.fromEntries(all.map(({ path, content }) => [path, content])),
    );

    expect(layered(stage)).toEqual({
      instructions: ["instructions.md"],
      skills: ["release-notes"],
      agents: ["reviewer"],
      mcpServers: ["docs"],
      allow: ["Bash(bun test:*)"],
      deny: ["WebSearch"],
      skipped: [],
      hooks: true,
    });
  });
});
