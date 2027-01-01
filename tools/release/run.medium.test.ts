import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { outputOf, runRelease } from "./run";

// 失敗した約束の、エラーの文を返す。成功したら、テストが気づけるよう空の文を返す。
async function messageOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

let folder: string;
let repository: string;

function gitEnv(): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "",
    HOME: folder,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
}

function gitOk(args: readonly string[]): string {
  const result = Bun.spawnSync(["git", ...args], {
    cwd: repository,
    env: gitEnv(),
  });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  }
  return result.stdout.toString().trim();
}

// ファイルを1つ書き換えて、コミットする。既定のファイルは、動いているサーバーが使うものである。
function commit(message: string, path = "server.ts"): string {
  writeFileSync(join(repository, path), message);
  gitOk(["add", path]);
  gitOk(["commit", "--quiet", "-m", message]);
  return gitOk(["rev-parse", "HEAD"]);
}

function run(sha: string | undefined) {
  return runRelease(repository, {
    ...gitEnv(),
    ...(sha === undefined ? {} : { GITHUB_SHA: sha }),
  });
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "release-run-"));
  repository = join(folder, "checkout");
  mkdirSync(repository);
  gitOk(["init", "--quiet", "--initial-branch=main"]);
  writeFileSync(
    join(repository, "package.json"),
    JSON.stringify({ name: "x", version: "0.1.0" }),
  );
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

describe("runRelease", () => {
  test("makes the first release a patch bump of the package version", async () => {
    commit("feat: first");
    const sha = commit("feat: second");

    expect(await run(sha)).toEqual({ tag: "v0.1.1", tagged: false });
  });

  test("raises the minor for a feat after the last tag", async () => {
    commit("chore: first");
    gitOk(["tag", "v0.1.1"]);
    commit("fix: a");
    const sha = commit("feat: b");

    expect(await run(sha)).toEqual({ tag: "v0.2.0", tagged: false });
  });

  test("holds a change that is not shipped until the next release", async () => {
    commit("chore: first");
    gitOk(["tag", "v0.1.1"]);
    const held = commit("feat: a", "README.md");
    const shipped = commit("fix: b");

    expect([await run(held), await run(shipped)]).toEqual([
      { tag: null, since: "v0.1.1" },
      { tag: "v0.2.0", tagged: false },
    ]);
  });

  test("keeps the tag when the commit already has one", async () => {
    const sha = commit("fix: a");
    gitOk(["tag", "v0.4.2"]);

    expect(await run(sha)).toEqual({ tag: "v0.4.2", tagged: true });
  });

  test("fails when the tag it would make is on another commit", async () => {
    commit("chore: first");
    gitOk(["tag", "v0.1.1"]);
    const middle = commit("fix: a");
    gitOk(["checkout", "--quiet", "-b", "other", "v0.1.1"]);
    commit("fix: elsewhere");
    gitOk(["tag", "v0.1.2"]);
    gitOk(["checkout", "--quiet", "main"]);

    expect(await messageOf(run(middle))).toContain("v0.1.2 already exists");
  });

  test("fails without GITHUB_SHA", async () => {
    commit("fix: a");

    expect(await messageOf(run(undefined))).toContain("GITHUB_SHA");
  });

  test("fails for a GITHUB_SHA that is not a full commit id", async () => {
    commit("fix: a");

    expect(await messageOf(run("--help"))).toContain("GITHUB_SHA");
  });

  test("fails when package.json cannot be read", async () => {
    const sha = commit("fix: a");
    rmSync(join(repository, "package.json"));

    expect(await messageOf(run(sha))).toContain("package.json");
  });
});

describe("outputOf", () => {
  test("writes the plan as lines for GITHUB_OUTPUT", () => {
    expect(outputOf({ tag: "v0.1.1", tagged: false })).toBe("tag=v0.1.1\n");
  });

  test("says that there is no release to make, instead of an empty tag", () => {
    expect(outputOf({ tag: null, since: "v0.1.1" })).toBe("skip=true\n");
  });
});
