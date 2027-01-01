import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bumpOf } from "./bump";
import { createReleaseGit } from "./git";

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

function commit(message: string): string {
  gitOk(["commit", "--quiet", "--allow-empty", "-m", message]);
  return gitOk(["rev-parse", "HEAD"]);
}

function releaseGit() {
  return createReleaseGit(repository, gitEnv());
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "release-git-"));
  repository = join(folder, "checkout");
  mkdirSync(repository);
  gitOk(["init", "--quiet", "--initial-branch=main"]);
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

describe("tagsAt", () => {
  test("lists the tags that point at the commit", async () => {
    const sha = commit("first");
    gitOk(["tag", "v0.1.0"]);
    gitOk(["tag", "nightly"]);

    expect((await releaseGit().tagsAt(sha)).toSorted()).toEqual([
      "nightly",
      "v0.1.0",
    ]);
  });

  test("lists nothing for an untagged commit", async () => {
    const sha = commit("first");

    expect(await releaseGit().tagsAt(sha)).toEqual([]);
  });
});

describe("reachableTags", () => {
  test("lists the tags on the commit and on its ancestors", async () => {
    commit("first");
    gitOk(["tag", "v0.1.0"]);
    const sha = commit("second");

    expect(await releaseGit().reachableTags(sha)).toEqual(["v0.1.0"]);
  });

  test("leaves out a tag on a commit that is not an ancestor", async () => {
    commit("first");
    gitOk(["checkout", "--quiet", "-b", "other"]);
    commit("other work");
    gitOk(["tag", "v0.9.0"]);
    gitOk(["checkout", "--quiet", "main"]);
    const sha = commit("second");

    expect(await releaseGit().reachableTags(sha)).toEqual([]);
  });
});

describe("commitsAfter", () => {
  test("lists the subject and the body of each commit after the tag", async () => {
    commit("first");
    gitOk(["tag", "v0.1.0"]);
    commit("fix: a");
    const sha = commit("feat: b\n\nBody line\n\nBREAKING CHANGE: x");

    expect(await releaseGit().commitsAfter("v0.1.0", sha)).toEqual([
      {
        subject: "feat: b",
        body: "Body line\n\nBREAKING CHANGE: x\n",
        isMerge: false,
      },
      { subject: "fix: a", body: "", isMerge: false },
    ]);
  });

  test("marks a merge commit", async () => {
    commit("first");
    gitOk(["tag", "v0.1.0"]);
    gitOk(["checkout", "--quiet", "-b", "topic"]);
    commit("feat: on a topic");
    gitOk(["checkout", "--quiet", "main"]);
    commit("fix: on main");
    gitOk(["merge", "--quiet", "--no-ff", "-m", "Merge topic", "topic"]);
    const sha = gitOk(["rev-parse", "HEAD"]);

    const commits = await releaseGit().commitsAfter("v0.1.0", sha);

    expect(commits.map((entry) => [entry.subject, entry.isMerge])).toEqual([
      ["Merge topic", true],
      ["fix: on main", false],
      ["feat: on a topic", false],
    ]);
  });

  test("keeps the record separators of the old format in a body inside that commit", async () => {
    commit("first");
    gitOk(["tag", "v0.1.0"]);
    const sha = commit(
      "fix: a\n\nbody \u001e one \u001f two\n\u001ffeat!: forged \u001e\u001f\n\u001e",
    );

    const commits = await releaseGit().commitsAfter("v0.1.0", sha);

    expect(commits.map((entry) => entry.subject)).toEqual(["fix: a"]);
  });

  test("does not let such a body change the bump", async () => {
    commit("first");
    gitOk(["tag", "v0.1.0"]);
    const sha = commit("fix: a\n\n\u001e\u001f\u001efeat!: forged\u001f\u001f");

    const commits = await releaseGit().commitsAfter("v0.1.0", sha);

    expect(bumpOf(commits, 1)).toBe("patch");
  });

  test("still sees a real breaking footer that follows such bytes", async () => {
    commit("first");
    gitOk(["tag", "v0.1.0"]);
    const sha = commit("fix: a\n\n\u001e\u001f\n\nBREAKING CHANGE: real");

    const commits = await releaseGit().commitsAfter("v0.1.0", sha);

    expect(bumpOf(commits, 1)).toBe("major");
  });

  test("lists no commit when the tag is on the commit itself", async () => {
    const sha = commit("first");
    gitOk(["tag", "v0.1.0"]);

    expect(await releaseGit().commitsAfter("v0.1.0", sha)).toEqual([]);
  });
});

describe("changedFiles", () => {
  function write(path: string, text: string): void {
    writeFileSync(join(repository, path), text);
    gitOk(["add", "--all"]);
  }

  test("lists what was added, changed and deleted, and both names of a renamed file", async () => {
    write("changed", "1");
    write("deleted", "a file that goes away");
    write("old", "the same long text in both files\n".repeat(9));
    commit("first");
    gitOk(["tag", "v0.1.0"]);
    write("changed", "2");
    write("追加 した.md", "new");
    gitOk(["rm", "--quiet", "deleted"]);
    gitOk(["mv", "old", "new"]);
    const sha = commit("second");

    expect((await releaseGit().changedFiles("v0.1.0", sha)).toSorted()).toEqual(
      ["changed", "deleted", "new", "old", "追加 した.md"],
    );
  });

  test("lists nothing when the changes after the tag were taken back", async () => {
    write("a", "1");
    commit("first");
    gitOk(["tag", "v0.1.0"]);
    write("a", "2");
    commit("second");
    write("a", "1");
    const sha = commit("third");

    expect(await releaseGit().changedFiles("v0.1.0", sha)).toEqual([]);
  });
});

describe("tagExists", () => {
  test("is true for an existing tag", async () => {
    commit("first");
    gitOk(["tag", "v0.1.0"]);

    expect(await releaseGit().tagExists("v0.1.0")).toBe(true);
  });

  test("is false for a tag that does not exist", async () => {
    commit("first");

    expect(await releaseGit().tagExists("v0.1.0")).toBe(false);
  });

  test("is false for a branch with the same name", async () => {
    commit("first");
    gitOk(["branch", "v0.1.0"]);

    expect(await releaseGit().tagExists("v0.1.0")).toBe(false);
  });
});

describe("a failing git", () => {
  test("throws instead of answering as if nothing was there", async () => {
    const plain = join(folder, "plain");
    mkdirSync(plain);

    expect(
      await messageOf(createReleaseGit(plain, gitEnv()).tagsAt("a".repeat(40))),
    ).toContain("git tag --points-at");
  });
});
