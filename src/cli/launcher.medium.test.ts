import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  copyFile,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { detail, product } from "@/cli/fakes.test-support";

// `bin/afktory` を、リンクと、空白の入ったパスと、別のフォルダから動かして、リポジトリの Bun で `src/cli/main.ts` が動くことを確かめる。
// サーバーの代わりに、決まった答えを返す小さなサーバーを立てる。mise は PATH にあるものを使う(CI は mise-action が入れる)。

const ROOT = join(import.meta.dir, "..", "..");
const LAUNCHER = join(ROOT, "bin", "afktory");
const NEW_ID = "01a24f38-0000-7000-8000-0000000000aa";

let scratch = "";
let workDir = "";
let linkDir = "";
let stub: Bun.Server<unknown> | undefined;
const posted: unknown[] = [];

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "afktory-launcher-"));
  // 空白の入ったパスにリンクを置く。呼んだ場所は、リポジトリの外の別のフォルダにする。
  linkDir = join(scratch, "my links");
  workDir = join(scratch, "work dir");
  await mkdir(linkDir);
  await mkdir(workDir);
  await symlink(LAUNCHER, join(linkDir, "afktory"));
  await writeFile(join(workDir, "spec.md"), "仕様の本文\n");
  stub = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (request.method === "POST" && pathname === "/api/work-items") {
        posted.push(await request.json());
        return Response.json({ id: NEW_ID }, { status: 201 });
      }
      if (pathname === `/api/work-items/${NEW_ID}`) {
        return Response.json(detail({ id: NEW_ID, source: "cli" }));
      }
      if (pathname === "/api/products") {
        return Response.json({ items: [product()] });
      }
      return Response.json({ error: "Not Found" }, { status: 404 });
    },
  });
});

afterAll(async () => {
  await stub?.stop(true);
  await rm(scratch, { recursive: true, force: true });
});

// 起動の道具だけを PATH に置く。mise と bun は含めない。
async function bareBin(): Promise<string> {
  const bin = join(scratch, "bare bin");
  await mkdir(bin, { recursive: true });
  for (const tool of ["dirname", "readlink"]) {
    const found = Bun.which(tool);
    if (found !== null) await symlink(found, join(bin, tool)).catch(() => {});
  }
  return bin;
}

async function launch(
  command: readonly string[],
  options: { readonly cwd: string; readonly path?: string },
) {
  const child = Bun.spawn([...command], {
    cwd: options.cwd,
    env: {
      PATH: options.path ?? process.env["PATH"] ?? "",
      HOME: process.env["HOME"] ?? "",
      // 一時フォルダの mise.toml ではなく、リポジトリのものを使うので、信頼の確認で止まらないようにする。
      MISE_TRUSTED_CONFIG_PATHS: ROOT,
      AFK_FACTORY_URL: `http://127.0.0.1:${stub?.port}`,
    },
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

describe("bin/afktory", () => {
  test("runs by its own path", async () => {
    const result = await launch([LAUNCHER, "products", "--json"], {
      cwd: workDir,
    });

    expect([result.code, JSON.parse(result.stdout).items.length]).toEqual([
      0, 1,
    ]);
  });

  test("runs through a link in a path with spaces", async () => {
    const result = await launch(
      [join(linkDir, "afktory"), "products", "--json"],
      { cwd: workDir },
    );

    expect(result.code).toBe(0);
  });

  test("runs through the links that bun link makes", async () => {
    // `bun link` は、グローバルの置き場の `node_modules/afk-factory` からリポジトリへのリンクと、
    // `bin/afktory` からそのリンクの先のファイルへの、相対のリンクを作る。同じ並びを、使い捨ての置き場に作る。
    const home = join(scratch, "bun home");
    const modules = join(home, "install", "global", "node_modules");
    await mkdir(modules, { recursive: true });
    await mkdir(join(home, "bin"));
    await symlink(ROOT, join(modules, "afk-factory"));
    await symlink(
      "../install/global/node_modules/afk-factory/bin/afktory",
      join(home, "bin", "afktory"),
    );

    const result = await launch(
      [join(home, "bin", "afktory"), "products", "--json"],
      {
        cwd: workDir,
      },
    );

    expect([result.code, JSON.parse(result.stdout).items.length]).toEqual([
      0, 1,
    ]);
  });

  test("prints the version through a link from another folder", async () => {
    const version = (await Bun.file(join(ROOT, "package.json")).json()).version;

    const result = await launch([join(linkDir, "afktory"), "--version"], {
      cwd: workDir,
    });

    expect([result.code, result.stdout]).toEqual([
      0,
      expect.stringMatching(
        new RegExp(
          // タグとコミット、コミットだけ、git を読めないときの `package.json` の版、のどれか。
          `^afktory (v\\d+\\.\\d+\\.\\d+ \\([0-9a-f]{7,40}\\)|[0-9a-f]{7,40}|${version.replaceAll(".", "\\.")})\\n$`,
        ),
      ),
    ]);
  });

  test("passes a call of the former name on, also through a link", async () => {
    const link = join(linkDir, "afkctl");
    await symlink(join(ROOT, "bin", "afkctl"), link);

    const result = await launch([link, "add", "a b", "--json"], {
      cwd: workDir,
    });

    expect([result.code, posted.at(-1)]).toEqual([
      0,
      expect.objectContaining({ title: "a b" }),
    ]);
  });

  test("reads a relative description file from the folder it was called from", async () => {
    const result = await launch(
      [
        join(linkDir, "afktory"),
        "add",
        "t",
        "--description-file",
        "spec.md",
        "--json",
      ],
      { cwd: workDir },
    );

    expect([result.code, posted.at(-1)]).toMatchObject([
      0,
      { description: "仕様の本文\n" },
    ]);
  });

  test("says what is missing when mise is not on the PATH", async () => {
    const result = await launch([LAUNCHER, "products"], {
      cwd: workDir,
      path: await bareBin(),
    });

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "afktory: mise が見つかりません。",
    ]);
  });

  test("does not print a stack trace when mise is missing", async () => {
    const result = await launch([LAUNCHER, "products"], {
      cwd: workDir,
      path: await bareBin(),
    });

    expect(result.stdout).toBe("");
  });
});

// リポジトリの代わりの置き場を作り、`bin/afktory` だけを写す。本物の mise と bun は使わず、渡された引数を書き出す偽物を置く。
// 本物のリポジトリの `node_modules` は、触らない。
async function layout(name: string, options: { readonly modules: boolean }) {
  const repo = join(scratch, name, "repo");
  const fakes = join(scratch, name, "fakes");
  await mkdir(join(repo, "bin"), { recursive: true });
  await mkdir(fakes, { recursive: true });
  await copyFile(LAUNCHER, join(repo, "bin", "afktory"));
  if (options.modules) await mkdir(join(repo, "node_modules"));
  const bun = join(fakes, "bun");
  placeFakeCommand(bun, `printf '%s\\n' "$@"`);
  const mise = join(fakes, "mise");
  placeFakeCommand(mise, `echo '${bun}'`);
  const path = `${fakes}:${await bareBin()}`;
  return {
    launcher: join(repo, "bin", "afktory"),
    path,
    // 起動の道具は、リンクを解いた場所を使う。
    repo: await realpath(repo),
  };
}

describe("bin/afktory without the dependencies", () => {
  test("stops and says to run bun install when node_modules is missing", async () => {
    const { launcher, path } = await layout("no-modules", { modules: false });

    const result = await launch([launcher, "list"], { cwd: workDir, path });

    expect([result.code, result.stdout, result.stderr.split("\n")]).toEqual([
      1,
      "",
      expect.arrayContaining([
        expect.stringMatching(/^afktory: リポジトリの依存が入っていません/),
        "  リポジトリのフォルダで bun install を実行してください。",
      ]),
    ]);
  });

  test("stops before it looks for mise", async () => {
    const { launcher } = await layout("no-modules-no-tool", { modules: false });

    const result = await launch([launcher, "list"], {
      cwd: workDir,
      path: await bareBin(),
    });

    expect(result.stderr).not.toContain("mise が");
  });

  test("tells Bun not to install anything when it runs the source", async () => {
    const { launcher, path, repo } = await layout("with-modules", {
      modules: true,
    });

    const result = await launch([launcher, "list"], { cwd: workDir, path });

    expect(result.stdout.split("\n")).toEqual([
      "--no-install",
      "--no-env-file",
      `--config=${repo}/bunfig.toml`,
      `${repo}/src/cli/main.ts`,
      "list",
      "",
    ]);
  });
});
