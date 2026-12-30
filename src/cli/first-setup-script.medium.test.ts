import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

// リポジトリ直下の `setup` を、偽の `mise` と `bun` で動かす。
// 本物の `mise install` は動かさず、ネットワークにも触れない。リポジトリの代わりの置き場に、`setup` と `bin/afktory` だけを写す。
// 本物のリポジトリの `node_modules` は、触らない。

const ROOT = join(import.meta.dir, "..", "..");
const SETUP = join(ROOT, "setup");

let scratch = "";
let counter = 0;

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "afktory-first-setup-"));
});

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

type Behavior = {
  /** 偽の `mise install`。 */
  readonly install?: "ok" | "fail";
  /** 偽の `mise which bun`。 */
  readonly which?: "ok" | "fail";
  /** 偽の `bun install`。 */
  readonly bunInstall?: "ok" | "fail";
  /** 偽の `mise bin-paths` が答える、道具のフォルダ。`fail` は、失敗する。 */
  readonly binPaths?: readonly string[] | "fail";
};

// 偽の道具のフォルダ。2つ目は、空白を含む。
const BUN_BIN = "/opt/afk-fake/bun/bin";
const GH_BIN = "/opt/afk fake/gh/bin";

// 置き場、偽の道具、呼び出しの記録を作る。`name` は、置き場のフォルダ名で、空白を含んでよい。
async function layout(name: string, behavior: Behavior = {}) {
  const base = join(scratch, `case-${(counter += 1)}`);
  const repo = join(base, name);
  const fakes = join(base, "fakes");
  const record = join(base, "calls.txt");
  await mkdir(join(repo, "bin"), { recursive: true });
  await mkdir(fakes, { recursive: true });
  await copyFile(SETUP, join(repo, "setup"));
  await chmod(join(repo, "setup"), 0o755);
  await copyFile(join(ROOT, "bin", "afktory"), join(repo, "bin", "afktory"));
  await writeFile(join(repo, "mise.toml"), "[tools]\n");
  await writeFile(record, "");

  const bun = join(fakes, "bun");
  placeFakeCommand(
    bun,
    [
      `{ printf 'bun'; printf ' [%s]' "$@"; printf '\\n'; } >> '${record}'`,
      `[ "$1" = --no-install ] && printf 'path [%s]\\n' "$PATH" >> '${record}'`,
      'if [ "$1" = install ]; then',
      behavior.bunInstall === "fail" ? "  exit 1" : ":",
      '  for arg in "$@"; do',
      '    case $arg in --cwd=*) mkdir -p "${arg#--cwd=}/node_modules" ;; esac',
      "  done",
      "fi",
      "exit 0",
      "",
    ].join("\n"),
  );

  const installBody = {
    ok: "exit 0",
    fail: "exit 1",
  }[behavior.install ?? "ok"];
  const whichBody =
    behavior.which === "fail" ? "exit 1" : `echo '${bun}'; exit 0`;
  const binPaths = behavior.binPaths ?? [BUN_BIN, GH_BIN];
  const binPathsBody =
    binPaths === "fail"
      ? "exit 1"
      : `printf '%s\\n' ${binPaths.map((dir) => `'${dir}'`).join(" ")}; exit 0`;
  const mise = join(fakes, "mise");
  placeFakeCommand(
    mise,
    [
      `{ printf 'mise'; printf ' [%s]' "$@"; printf '\\n'; } >> '${record}'`,
      `case $3 in install | bin-paths) printf 'env [%s] [%s]\\n' "$MISE_CONFIG_DIR" "$MISE_CEILING_PATHS" >> '${record}' ;; esac`,
      "case $3 in",
      `  install) ${installBody} ;;`,
      "  trust) exit 0 ;;",
      `  which) ${whichBody} ;;`,
      `  bin-paths) ${binPathsBody} ;;`,
      "esac",
      "exit 0",
      "",
    ].join("\n"),
  );

  // 起動の道具だけを PATH に置く。mise と bun は、偽物だけを足す。
  const bare = join(base, "bare");
  await mkdir(bare);
  for (const tool of ["dirname", "readlink", "mkdir"]) {
    const found = Bun.which(tool);
    if (found !== null) await symlink(found, join(bare, tool));
  }
  return {
    base,
    repo: await realpath(repo),
    record,
    withTools: `${fakes}:${bare}`,
    fakes,
    withoutMise: bare,
  };
}

async function run(
  command: readonly string[],
  options: { readonly cwd: string; readonly path: string },
) {
  const child = Bun.spawn([...command], {
    cwd: options.cwd,
    env: { PATH: options.path, HOME: process.env["HOME"] ?? "" },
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

async function calls(record: string): Promise<string[]> {
  return (await readFile(record, "utf8")).split("\n").filter(Boolean);
}

describe("setup on a machine that has neither Bun nor dependencies", () => {
  test("exits with 0", async () => {
    const lay = await layout("repo");

    const result = await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect(result.code).toBe(0);
  });

  test("says one plain line for each step, in order", async () => {
    const lay = await layout("repo");

    const result = await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect(result.stdout).toBe(
      [
        "setup: mise install を実行します（このリポジトリの mise.toml のツールだけをインストールします）。",
        "setup: bun install を実行します（依存をインストールします）。",
        `setup: このリポジトリのツールのフォルダを、この実行の PATH に追加します: ${BUN_BIN}、${GH_BIN}`,
        "setup: afktory setup に引き継ぎます。",
        "",
      ].join("\n"),
    );
  });

  test("installs the tools of the checkout, then the dependencies, then hands over", async () => {
    const lay = await layout("repo");

    await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect(await calls(lay.record)).toEqual([
      `mise [-C] [${lay.repo}] [install]`,
      `env [/dev/null/afk-factory-no-global-config] [${dirname(lay.repo)}]`,
      `mise [-C] [${lay.repo}] [which] [bun]`,
      `bun [install] [--cwd=${lay.repo}] [--frozen-lockfile]`,
      `mise [-C] [${lay.repo}] [bin-paths]`,
      `env [/dev/null/afk-factory-no-global-config] [${dirname(lay.repo)}]`,
      `mise [-C] [${lay.repo}] [which] [bun]`,
      `bun [--no-install] [--no-env-file] [--config=${lay.repo}/bunfig.toml] [${lay.repo}/src/cli/main.ts] [setup]`,
      `path [${BUN_BIN}:${GH_BIN}:${lay.withTools}]`,
    ]);
  });

  test("passes its arguments to afktory setup", async () => {
    const lay = await layout("repo");

    await run([join(lay.repo, "setup"), "--check", "--port", "23999"], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect(
      (await calls(lay.record)).filter((line) =>
        line.startsWith("bun [--no-install]"),
      ),
    ).toEqual([
      `bun [--no-install] [--no-env-file] [--config=${lay.repo}/bunfig.toml] [${lay.repo}/src/cli/main.ts] [setup] [--check] [--port] [23999]`,
    ]);
  });

  test("works from a folder that has a space in its name", async () => {
    const lay = await layout("my repo");

    const result = await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect(result.code).toBe(0);
  });

  test("finds the checkout when it is called by a relative path", async () => {
    const lay = await layout("repo");

    const result = await run(["repo/setup"], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect([result.code, (await calls(lay.record))[0]]).toEqual([
      0,
      `mise [-C] [${lay.repo}] [install]`,
    ]);
  });

  test("installs only the tools of this repository", async () => {
    const lay = await layout("repo");

    await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect(await calls(lay.record)).toContain(
      `env [/dev/null/afk-factory-no-global-config] [${dirname(lay.repo)}]`,
    );
  });

  test("finds the checkout through a link in a folder with a space", async () => {
    const lay = await layout("repo");
    const links = join(lay.base, "my links");
    await mkdir(links);
    await symlink(join(lay.repo, "setup"), join(links, "setup"));

    const result = await run([join(links, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect([result.code, (await calls(lay.record))[0]]).toEqual([
      0,
      `mise [-C] [${lay.repo}] [install]`,
    ]);
  });

  test("finds the checkout through a chain of links, one of them relative", async () => {
    const lay = await layout("repo");
    const first = join(lay.base, "first");
    const second = join(lay.base, "second");
    await mkdir(first);
    await mkdir(second);
    await symlink(join(lay.repo, "setup"), join(second, "setup"));
    await symlink("../second/setup", join(first, "setup"));

    const result = await run([join(first, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect([result.code, (await calls(lay.record))[0]]).toEqual([
      0,
      `mise [-C] [${lay.repo}] [install]`,
    ]);
  });

  test("finds the checkout when it is called from the folder itself", async () => {
    const lay = await layout("repo");

    const result = await run(["./setup"], {
      cwd: lay.repo,
      path: lay.withTools,
    });

    expect(result.code).toBe(0);
  });

  test("can run twice", async () => {
    const lay = await layout("repo");
    await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    const second = await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect(second.code).toBe(0);
  });
});

describe("setup and the PATH of the tools of this repository", () => {
  const handedPath = async (record: string) =>
    (await calls(record))
      .find((line) => line.startsWith("path ["))
      ?.slice("path [".length, -1);

  test("puts the folders of the tools in front of the PATH of the hand-over", async () => {
    const lay = await layout("repo");

    await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect(await handedPath(lay.record)).toBe(
      `${BUN_BIN}:${GH_BIN}:${lay.withTools}`,
    );
  });

  test("says which folders it added", async () => {
    const lay = await layout("repo");

    const result = await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect(result.stdout.split("\n")[2]).toBe(
      `setup: このリポジトリのツールのフォルダを、この実行の PATH に追加します: ${BUN_BIN}、${GH_BIN}`,
    );
  });

  test("adds only the folders that are not on the PATH yet", async () => {
    const lay = await layout("repo");

    await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: `${BUN_BIN}:${lay.withTools}`,
    });

    expect(await handedPath(lay.record)).toBe(
      `${GH_BIN}:${BUN_BIN}:${lay.withTools}`,
    );
  });

  test("adds nothing and says nothing when every folder is on the PATH", async () => {
    const lay = await layout("repo");

    const result = await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: `${BUN_BIN}:${GH_BIN}:${lay.withTools}`,
    });

    expect([
      result.stdout.includes("PATH に足します"),
      await handedPath(lay.record),
    ]).toEqual([false, `${BUN_BIN}:${GH_BIN}:${lay.withTools}`]);
  });

  test("asks mise for the folders with the same restricted environment as the install", async () => {
    const lay = await layout("repo");

    await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    const lines = await calls(lay.record);
    const at = lines.indexOf(`mise [-C] [${lay.repo}] [bin-paths]`);
    expect(lines[at + 1]).toBe(
      `env [/dev/null/afk-factory-no-global-config] [${dirname(lay.repo)}]`,
    );
  });

  test("copes with a folder that has glob characters", async () => {
    const lay = await layout("repo", { binPaths: ["/opt/a*b/[x]/bin"] });

    await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect(await handedPath(lay.record)).toBe(
      `/opt/a*b/[x]/bin:${lay.withTools}`,
    );
  });

  test("changes nothing when mise knows no folder", async () => {
    const lay = await layout("repo", { binPaths: [] });

    await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect(await handedPath(lay.record)).toBe(lay.withTools);
  });

  test("stops and says so when mise cannot tell the folders", async () => {
    const lay = await layout("repo", { binPaths: "fail" });

    const result = await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "setup: mise が、このリポジトリのツールの場所を返しませんでした。",
    ]);
  });

  test("does not hand over when mise cannot tell the folders", async () => {
    const lay = await layout("repo", { binPaths: "fail" });

    const result = await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect(result.stdout).not.toContain("引き継ぎます");
  });
});

describe("setup when something is missing", () => {
  test("says that mise is missing, and what to do", async () => {
    const lay = await layout("repo");

    const result = await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withoutMise,
    });

    expect([result.code, result.stdout, result.stderr.split("\n")]).toEqual([
      1,
      "",
      [
        "setup: mise が見つかりません。",
        "  mise を入れて、PATH に通してください（https://mise.jdx.dev）。",
        `  入れたら、${join(lay.repo, "setup")} をもう一度実行してください。`,
        "",
      ],
    ]);
  });

  test("runs nothing when mise is missing", async () => {
    const lay = await layout("repo");

    await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withoutMise,
    });

    expect(await calls(lay.record)).toEqual([]);
  });

  test("never runs mise trust, even when mise refuses to install", async () => {
    const lay = await layout("repo", { install: "fail" });

    await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect(
      (await calls(lay.record)).filter((line) => line.includes("[trust]")),
    ).toEqual([]);
  });

  test("tells how to trust mise.toml by hand when mise install fails", async () => {
    const lay = await layout("repo", { install: "fail" });

    const result = await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect(result.stderr.split("\n")).toEqual([
      "setup: mise install に失敗しました。",
      "  上の mise の出力を確認してください。",
      `  設定が信頼されていないと出ているときは、内容を確認したうえで、次を自分で実行してください: mise trust '${lay.repo}/mise.toml'`,
      `  直したら、${join(lay.repo, "setup")} をもう一度実行してください。`,
      "",
    ]);
  });

  test("stops when mise install fails", async () => {
    const lay = await layout("repo", { install: "fail" });

    const result = await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "setup: mise install に失敗しました。",
    ]);
  });

  test("does not install the dependencies when mise install fails", async () => {
    const lay = await layout("repo", { install: "fail" });

    await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect(
      (await calls(lay.record)).filter((line) => line.startsWith("bun")),
    ).toEqual([]);
  });

  test("stops when mise does not know the Bun of the checkout", async () => {
    const lay = await layout("repo", { which: "fail" });

    const result = await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "setup: mise が、このリポジトリの Bun を見つけられませんでした。",
    ]);
  });

  test("stops and says which step failed when bun install fails", async () => {
    const lay = await layout("repo", { bunInstall: "fail" });

    const result = await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "setup: bun install に失敗しました。",
    ]);
  });

  test("does not hand over when bun install fails", async () => {
    const lay = await layout("repo", { bunInstall: "fail" });

    const result = await run([join(lay.repo, "setup")], {
      cwd: lay.base,
      path: lay.withTools,
    });

    expect(result.stdout).not.toContain("引き継ぎます");
  });
});

describe("the setup file", () => {
  test("is executable", async () => {
    const info = await Bun.file(SETUP).stat();

    expect(info.mode & 0o111).toBe(0o111);
  });

  test("starts with the shell that bin/afktory uses", async () => {
    expect((await Bun.file(SETUP).text()).split("\n")[0]).toBe("#!/bin/sh");
  });
});
