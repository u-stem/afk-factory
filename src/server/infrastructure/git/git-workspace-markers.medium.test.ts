import { describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

import {
  cloneDir,
  diverge,
  EDIT_LEFT,
  EDIT_RIGHT,
  folder,
  FULL_NAME,
  gitOk,
  home,
  inClone,
  MANY_LINES,
  messageOf,
  move,
  put,
  testGitEnv,
  TEXT,
  useScratch,
  withTmpdir,
  workspace,
} from "@/server/infrastructure/git/git-workspace-merge.test-support";

useScratch();

describe("conflictMarkerPaths", () => {
  // 複製に、木が `files`(最上位のファイルだけ)のコミットを足す。書いた中身は、そのままである。
  function commitFiles(files: Readonly<Record<string, string>>): string {
    const entries = Object.entries(files).map(([name, content]) => {
      const blob = Bun.spawnSync(
        ["git", `--git-dir=${cloneDir()}`, "hash-object", "-w", "--stdin"],
        { stdin: new TextEncoder().encode(content), env: testGitEnv() },
      )
        .stdout.toString()
        .trim();
      return `100644 blob ${blob}\t${name}\0`;
    });
    const tree = Bun.spawnSync(
      ["git", `--git-dir=${cloneDir()}`, "mktree", "-z"],
      {
        stdin: new TextEncoder().encode(entries.join("")),
        env: testGitEnv(),
      },
    )
      .stdout.toString()
      .trim();
    return inClone("commit-tree", tree, "-m", "files").trim();
  }

  // 衝突を作り、複製を作って、自動のマージのコミット(M0)と、2つの側の SHA を返す。
  async function conflicted() {
    const { head, target } = diverge({
      base: [put("a.txt", TEXT)],
      head: [EDIT_LEFT],
      target: [EDIT_RIGHT],
    });
    const git = workspace();
    await git.sync(FULL_NAME);
    const merged = await git.mergeForResolution(FULL_NAME, head, target);
    if (merged.kind !== "conflicts") throw new Error("expected a conflict");
    return { git, head, target, m0: merged.mergeCommit };
  }

  test("finds the file that still has the markers of the merge commit", async () => {
    const { git, head, target, m0 } = await conflicted();

    expect(await git.conflictMarkerPaths(FULL_NAME, m0, head, target)).toEqual([
      "a.txt",
    ]);
  });

  test("finds nothing in a commit that has no marker", async () => {
    const { git, head, target } = await conflicted();

    expect(
      await git.conflictMarkerPaths(FULL_NAME, head, head, target),
    ).toEqual([]);
  });

  test("finds nothing when the conflicted file was deleted", async () => {
    const { git, head, target } = await conflicted();
    const deleted = commitFiles({ "other.txt": "other\n" });

    expect(
      await git.conflictMarkerPaths(FULL_NAME, deleted, head, target),
    ).toEqual([]);
  });

  test("finds only the lines of the markers that this merge wrote, and not a bare separator", async () => {
    const { git, head, target } = await conflicted();
    const commit = commitFiles({
      "doc.md": "Title\n=======\nText\n",
      "other.txt": `<<<<<<< ${"1".repeat(40)}\n>>>>>>> ${"2".repeat(40)}\n`,
    });

    expect(
      await git.conflictMarkerPaths(FULL_NAME, commit, head, target),
    ).toEqual([]);
  });

  test("finds a marker that was moved to another file", async () => {
    const { git, head, target } = await conflicted();
    const commit = commitFiles({
      "moved.txt": `1\n<<<<<<< ${head}\nL\n`,
      "plain.txt": "plain\n",
    });

    expect(
      await git.conflictMarkerPaths(FULL_NAME, commit, head, target),
    ).toEqual(["moved.txt"]);
  });

  test.each([
    ["the opening line", (head: string) => `<<<<<<< ${head}\n`],
    [
      "the closing line",
      (_head: string, target: string) => `>>>>>>> ${target}\n`,
    ],
    [
      "a line that ends with a carriage return",
      (head: string) => `<<<<<<< ${head}\r\n`,
    ],
    [
      "a line with the path of the side after the name",
      (head: string) => `<<<<<<< ${head}:src/b.txt\n`,
    ],
    [
      "a line with a path that has a space in it",
      (_head: string, target: string) => `>>>>>>> ${target}:my file.txt\n`,
    ],
  ])("finds %s", async (_case, line) => {
    const { git, head, target } = await conflicted();
    const commit = commitFiles({ "x.txt": `a\n${line(head, target)}b\n` });

    expect(
      await git.conflictMarkerPaths(FULL_NAME, commit, head, target),
    ).toEqual(["x.txt"]);
  });

  test.each([
    ["a name that continues the SHA", (head: string) => `<<<<<<< ${head}0\n`],
    ["a marker with the wrong count", (head: string) => `<<<<<< ${head}\n`],
    ["a marker that is indented", (head: string) => ` <<<<<<< ${head}\n`],
    [
      "a marker in the middle of a line",
      (head: string) => `x <<<<<<< ${head}\n`,
    ],
    [
      "a marker of the other side's name",
      (_head: string, target: string) => `<<<<<<< ${target}\n`,
    ],
  ])("does not find %s", async (_case, line) => {
    const { git, head, target } = await conflicted();
    const commit = commitFiles({ "x.txt": `a\n${line(head, target)}b\n` });

    expect(
      await git.conflictMarkerPaths(FULL_NAME, commit, head, target),
    ).toEqual([]);
  });

  test("finds the marker in a file that git would treat as binary", async () => {
    const { git, head, target } = await conflicted();
    const commit = commitFiles({ "bin.dat": `a\0b\n<<<<<<< ${head}\n` });

    expect(
      await git.conflictMarkerPaths(FULL_NAME, commit, head, target),
    ).toEqual(["bin.dat"]);
  });

  test("lists every file in the order of git", async () => {
    const { git, head, target } = await conflicted();
    const commit = commitFiles({
      "b.txt": `<<<<<<< ${head}\n`,
      "a.txt": `>>>>>>> ${target}\n`,
    });

    expect(
      await git.conflictMarkerPaths(FULL_NAME, commit, head, target),
    ).toEqual(["a.txt", "b.txt"]);
  });

  test("keeps a path that has a line break", async () => {
    const { git, head, target } = await conflicted();
    const commit = commitFiles({ "we ird\nname": `<<<<<<< ${head}\n` });

    expect(
      await git.conflictMarkerPaths(FULL_NAME, commit, head, target),
    ).toEqual(["we ird\nname"]);
  });

  test("finds the markers that a rename conflict writes with the path after the name", async () => {
    const { head, target } = diverge({
      base: [put("a.txt", MANY_LINES)],
      head: [
        move("a.txt", "b.txt"),
        put("b.txt", MANY_LINES.replace("line 10\n", "left 10\n")),
      ],
      target: [put("a.txt", MANY_LINES.replace("line 10\n", "right 10\n"))],
    });
    const git = workspace();
    await git.sync(FULL_NAME);
    const merged = await git.mergeForResolution(FULL_NAME, head, target);
    const m0 = merged.kind === "conflicts" ? merged.mergeCommit : "";

    expect(await git.conflictMarkerPaths(FULL_NAME, m0, head, target)).toEqual([
      "b.txt",
    ]);
  });

  test("finds the markers that the merge wrote into a file with line endings of CRLF", async () => {
    const { head, target } = diverge({
      base: [put("a.txt", "1\r\n2\r\n3\r\n")],
      head: [put("a.txt", "1\r\nL\r\n3\r\n")],
      target: [put("a.txt", "1\r\nR\r\n3\r\n")],
    });
    const git = workspace();
    await git.sync(FULL_NAME);
    const merged = await git.mergeForResolution(FULL_NAME, head, target);
    const m0 = merged.kind === "conflicts" ? merged.mergeCommit : "";

    expect(await git.conflictMarkerPaths(FULL_NAME, m0, head, target)).toEqual([
      "a.txt",
    ]);
  });

  test("reads the commit in the temporary repository, and removes it", async () => {
    const { git, head, target, m0 } = await conflicted();
    const scratch = join(folder, "scratch");
    mkdirSync(scratch);

    await withTmpdir(scratch, () =>
      git.conflictMarkerPaths(FULL_NAME, m0, head, target),
    );

    expect(readdirSync(scratch)).toEqual([]);
  });

  test("does not read the config of the clone", async () => {
    const { git, head, target, m0 } = await conflicted();
    gitOk([
      "config",
      "--file",
      join(cloneDir(), "config"),
      "grep.extendedRegexp",
      "false",
    ]);
    gitOk([
      "config",
      "--file",
      join(cloneDir(), "config"),
      "core.attributesFile",
      join(folder, "nowhere"),
    ]);

    expect(await git.conflictMarkerPaths(FULL_NAME, m0, head, target)).toEqual([
      "a.txt",
    ]);
  });

  test.each([
    ["the commit", "trunk"],
    ["the commit as an option", "--help"],
    ["the commit abbreviated", "abc1234"],
  ])("rejects %s that is not a SHA", async (_case, bad) => {
    const { git, head, target } = await conflicted();

    expect(
      await messageOf(git.conflictMarkerPaths(FULL_NAME, bad, head, target)),
    ).toContain(`invalid commit sha: ${bad}`);
  });

  test.each([
    ["the first name", "ours"],
    ["the second name", "theirs"],
  ])(
    "rejects %s that is not a SHA, which would be a pattern",
    async (_case, which) => {
      const { git, head, target, m0 } = await conflicted();
      const ours = which === "ours" ? ".*" : head;
      const theirs = which === "theirs" ? ".*" : target;

      expect(
        await messageOf(git.conflictMarkerPaths(FULL_NAME, m0, ours, theirs)),
      ).toContain("invalid commit sha: .*");
    },
  );

  test("throws for a commit that the clone does not have", async () => {
    const { git, head, target } = await conflicted();

    expect(
      await messageOf(
        git.conflictMarkerPaths(FULL_NAME, "1".repeat(40), head, target),
      ),
    ).toContain("git grep failed");
  });

  test("throws when git cannot run", async () => {
    const empty = join(folder, "empty-bin");
    mkdirSync(empty);

    expect(
      await messageOf(
        workspace({ PATH: empty, HOME: home }).conflictMarkerPaths(
          FULL_NAME,
          "1".repeat(40),
          "2".repeat(40),
          "3".repeat(40),
        ),
      ),
    ).toContain("git grep could not run or did not finish");
  });
});
