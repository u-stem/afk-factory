import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { pullRequestBase } from "@/server/application/pull-request-base";
import { createGitWorkspace } from "@/server/infrastructure/git/git-workspace";

const FULL_NAME = "acme/blog";
// 空の木。git は、書かなくても知っている。
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

let root: string;
let clone: string;

// 利用者の git の設定を読まない環境で、複製の git を動かして標準出力を返す。
function git(...args: string[]): string {
  const result = Bun.spawnSync(
    [
      "git",
      `--git-dir=${clone}`,
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@e",
      ...args,
    ],
    {
      env: {
        PATH: process.env.PATH ?? "",
        HOME: root,
        GIT_CONFIG_NOSYSTEM: "1",
      },
    },
  );
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}

// 複製に、親を指定したコミットを作る。名前が同じ内容を避けるため、メッセージで区別する。
function commit(message: string, ...parents: string[]): string {
  return git(
    "commit-tree",
    EMPTY_TREE,
    ...parents.flatMap((parent) => ["-p", parent]),
    "-m",
    message,
  );
}

// 実物の ports で、PR の基点を決める。
function baseOf(
  start: string,
  target: string | null,
  head: string | null,
  recorded: readonly string[] = [],
): Promise<string> {
  const workspace = createGitWorkspace({
    reposDir: join(root, "repos"),
    env: { PATH: process.env.PATH, HOME: root },
    timeoutMs: 30_000,
  });
  return pullRequestBase(workspace, FULL_NAME, start, target, head, recorded);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pull-request-base-"));
  clone = join(root, "repos", "acme", "blog.git");
  mkdirSync(join(root, "repos", "acme"), { recursive: true });
  Bun.spawnSync(
    ["git", "init", "--bare", "--quiet", "--object-format=sha1", clone],
    {
      env: {
        PATH: process.env.PATH ?? "",
        HOME: root,
        GIT_CONFIG_NOSYSTEM: "1",
      },
    },
  );
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("pullRequestBase", () => {
  test("is the start commit when the default branch was not merged into the branch", async () => {
    const start = commit("start");
    const target = commit("main", start);
    const head = commit("work", start);

    expect(await baseOf(start, target, head)).toBe(start);
  });

  test("is the tip that an earlier revision run recorded when a human merged it into the branch", async () => {
    const start = commit("start");
    const merged = commit("main 1", start);
    const target = commit("main 2", merged);
    const head = commit("update branch", commit("work", start), merged);

    expect(await baseOf(start, target, head, [merged])).toBe(merged);
  });

  test("is the tip of this run when a human merged it into the branch", async () => {
    const start = commit("start");
    const target = commit("main 1", start);
    const head = commit("update branch", commit("work", start), target);

    expect(await baseOf(start, target, head)).toBe(target);
  });

  test("is the start commit when a human merged a tip that no run recorded", async () => {
    const start = commit("start");
    const merged = commit("main 1", start);
    const target = commit("main 2", merged);
    const head = commit("update branch", commit("work", start), merged);

    expect(
      await baseOf(start, target, head, [commit("other tip", start)]),
    ).toBe(start);
  });

  test("is the start commit when the branch builds on a commit that a rebase merge put on the default branch", async () => {
    // 別の PR は、緩めた設定の X と、戻した Y を、「Rebase and merge」で、X'、Y' として本線に載せた。
    // X' は、本線の最初の親の線の上にあるが、先頭だったことはない。
    const start = commit("start");
    const loosened = commit("loosen the config", start);
    const restored = commit("restore the config", loosened);
    const target = restored;
    const head = commit("work on the loosened config", loosened);

    expect(await baseOf(start, target, head)).toBe(start);
  });

  test("is the start commit when the recorded tip is older than the start commit", async () => {
    const older = commit("older");
    const start = commit("start", older);
    const target = commit("main", start);
    const head = commit("work", older);

    expect(await baseOf(start, target, head, [older])).toBe(start);
  });

  test("is the start commit when the branch builds on a commit that only a merged side branch had", async () => {
    // 別の PR の途中のコミット X は、設定を緩めて戻した。その PR は、マージのコミットで入った。
    const start = commit("start");
    const loosened = commit("loosen the config", start);
    const restored = commit("restore the config", loosened);
    const target = commit("merge the other pull request", start, restored);
    const head = commit("work on the loosened config", loosened);

    expect(await baseOf(start, target, head)).toBe(start);
  });

  test("is the start commit when the default branch was moved before the start commit", async () => {
    const root0 = commit("root");
    const start = commit("start", root0);
    const head = commit("work", start);

    expect(await baseOf(start, root0, head)).toBe(start);
  });

  test("is the start commit when the default branch tip is unknown", async () => {
    const start = commit("start");
    const head = commit("work", start);

    expect(await baseOf(start, null, head)).toBe(start);
  });

  test("is the start commit when the commits have two merge bases", async () => {
    const start = commit("start");
    const x = commit("x", start);
    const y = commit("y", start);
    const target = commit("target", x, y);
    const head = commit("head", y, x);

    expect(await baseOf(start, target, head)).toBe(start);
  });
});
