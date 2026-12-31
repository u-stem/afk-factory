import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { forgeMergeAsSingleParent } from "@/server/infrastructure/git/commit-graph-forgery.test-support";
import {
  ISOLATED_GIT_ENV,
  writeIsolatedView,
} from "@/server/infrastructure/git/isolated-view";

let root: string;
let clone: string;
let view: string;
let start: string;
let merge: string;
let tip: string;

// 利用者の git の設定を読まない環境で、git を動かして標準出力を返す。
function git(cwd: string, ...args: string[]): string {
  const result = Bun.spawnSync(
    ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
    {
      cwd,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: root,
        ...ISOLATED_GIT_ENV,
      },
    },
  );
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}

// 見るためのリポジトリで git を動かす。
function inView(...args: string[]): string {
  return git(root, `--git-dir=${view}`, ...args);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "isolated-view-"));
  const source = join(root, "source");
  clone = join(root, "clone.git");
  view = join(root, "view.git");
  mkdirSync(source);
  git(source, "init", "-q", "--object-format=sha1", "-b", "main");
  git(source, "commit", "-q", "--allow-empty", "-m", "init");
  start = git(source, "rev-parse", "HEAD");
  git(source, "checkout", "-q", "-b", "side");
  git(source, "commit", "-q", "--allow-empty", "-m", "side");
  git(source, "checkout", "-q", "main");
  git(source, "commit", "-q", "--allow-empty", "-m", "main");
  git(source, "merge", "-q", "--no-ff", "-m", "merge", "side");
  merge = git(source, "rev-parse", "HEAD");
  git(source, "commit", "-q", "--allow-empty", "-m", "tip");
  tip = git(source, "rev-parse", "HEAD");
  git(root, "clone", "-q", "--bare", source, clone);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("writeIsolatedView", () => {
  test("turns the commit-graph off in the config of the view", () => {
    writeIsolatedView(view, clone);

    expect(inView("config", "--get", "core.commitGraph")).toBe("false");
  });

  test("reads the objects of the clone", () => {
    writeIsolatedView(view, clone);

    expect(inView("cat-file", "-t", tip)).toBe("commit");
  });

  test("reads the objects of a clone with ids of 64 characters", () => {
    const wide = join(root, "wide.git");
    git(root, "init", "-q", "--bare", "--object-format=sha256", wide);
    const tree = git(root, `--git-dir=${wide}`, "write-tree");
    writeIsolatedView(view, wide, 64);

    expect(inView("cat-file", "-t", tree)).toBe("tree");
  });

  test("has no refs of its own", () => {
    writeIsolatedView(view, clone);

    expect(inView("for-each-ref")).toBe("");
  });

  // 偽の commit-graph は、複製の中の git には効く。この試験が、下の試験の前提である。
  test("lets a forged commit-graph hide a merge from git in the clone", () => {
    forgeMergeAsSingleParent(clone, merge, (...args) => git(root, ...args));

    expect(
      git(
        root,
        `--git-dir=${clone}`,
        "rev-list",
        "--merges",
        `${start}..${tip}`,
      ),
    ).toBe("");
  });

  test("finds the merge that a forged commit-graph of the clone hides", () => {
    forgeMergeAsSingleParent(clone, merge, (...args) => git(root, ...args));
    writeIsolatedView(view, clone);

    expect(inView("rev-list", "--merges", `${start}..${tip}`)).toBe(merge);
  });
});
