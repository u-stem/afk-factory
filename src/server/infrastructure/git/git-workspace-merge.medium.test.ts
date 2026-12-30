import { describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { forgeMergeAsSingleParent } from "@/server/infrastructure/git/commit-graph-forgery.test-support";
import {
  cloneDir,
  commit,
  diverge,
  drop,
  EDIT_LEFT,
  EDIT_RIGHT,
  executable,
  folder,
  FULL_NAME,
  gitlink,
  gitOk,
  home,
  inClone,
  link,
  MANY_LINES,
  mergeOf,
  messageOf,
  move,
  origin,
  put,
  repos,
  serverEnv,
  testGitEnv,
  TEXT,
  useScratch,
  withTmpdir,
  work,
  workspace,
} from "@/server/infrastructure/git/git-workspace-merge.test-support";

useScratch();

describe("mergeForResolution", () => {
  test("says clean for a merge that has no conflict", async () => {
    const { result } = await mergeOf({
      base: [put("a.txt", TEXT), put("b.txt", TEXT)],
      head: [put("a.txt", "1\nL\n3\n")],
      target: [put("b.txt", "1\nR\n3\n")],
    });

    expect(result).toMatchObject({ kind: "clean" });
  });

  test("says clean for a merge that is automatic in one file", async () => {
    const lines = Array.from({ length: 20 }, (_, i) => `l${i}\n`);
    const { result } = await mergeOf({
      base: [put("a.txt", lines.join(""))],
      head: [put("a.txt", `X\n${lines.slice(1).join("")}`)],
      target: [put("a.txt", `${lines.slice(0, 19).join("")}Y\n`)],
    });

    expect(result).toMatchObject({ kind: "clean" });
  });

  test("makes a commit of a clean merge, with the head and the target as its parents", async () => {
    const { result, head, target } = await mergeOf({
      base: [put("a.txt", TEXT), put("b.txt", TEXT)],
      head: [EDIT_LEFT],
      target: [put("b.txt", "1\nR\n3\n")],
    });
    const mergeCommit =
      result.kind === "clean" ? result.mergeCommit : "not a clean merge";

    expect([
      inClone("log", "-1", "--format=%P", mergeCommit).trim(),
      inClone("show", `${mergeCommit}:a.txt`),
      inClone("show", `${mergeCommit}:b.txt`),
    ]).toEqual([`${head} ${target}`, "1\nL\n3\n", "1\nR\n3\n"]);
  });

  test("tells a content conflict", async () => {
    const { result } = await mergeOf({
      base: [put("a.txt", TEXT)],
      head: [EDIT_LEFT],
      target: [EDIT_RIGHT],
    });

    expect(result).toMatchObject({
      kind: "conflicts",
      conflicts: [{ kind: "content", paths: ["a.txt"] }],
    });
  });

  test("tells an add/add conflict as a content conflict", async () => {
    const { result } = await mergeOf({
      base: [put("z.txt", "z\n")],
      head: [put("n.txt", "left\n")],
      target: [put("n.txt", "right\n")],
    });

    expect(result).toMatchObject({
      conflicts: [{ kind: "content", paths: ["n.txt"] }],
    });
  });

  test("tells a modify/delete conflict, when the target deleted the file", async () => {
    const { result } = await mergeOf({
      base: [put("a.txt", TEXT)],
      head: [EDIT_LEFT],
      target: [drop("a.txt")],
    });

    expect(result).toMatchObject({
      conflicts: [{ kind: "modify/delete", paths: ["a.txt"] }],
    });
  });

  test("tells a modify/delete conflict, when the branch deleted the file", async () => {
    const { result } = await mergeOf({
      base: [put("a.txt", TEXT)],
      head: [drop("a.txt")],
      target: [EDIT_RIGHT],
    });

    expect(result).toMatchObject({
      conflicts: [{ kind: "modify/delete", paths: ["a.txt"] }],
    });
  });

  test("tells a rename/delete conflict with the new and the old path", async () => {
    const { result } = await mergeOf({
      base: [put("a.txt", MANY_LINES)],
      head: [move("a.txt", "b.txt")],
      target: [drop("a.txt")],
    });

    expect(result).toMatchObject({
      conflicts: [{ kind: "rename/delete", paths: ["b.txt", "a.txt"] }],
    });
  });

  test("tells a rename/rename conflict", async () => {
    const { result } = await mergeOf({
      base: [put("a.txt", MANY_LINES)],
      head: [move("a.txt", "b.txt")],
      target: [move("a.txt", "c.txt")],
    });

    expect(result).toMatchObject({
      conflicts: [
        { kind: "rename/rename", paths: ["a.txt", "b.txt", "c.txt"] },
      ],
    });
  });

  test("tells every conflict when a merge has several", async () => {
    const { result } = await mergeOf({
      base: [put("a", TEXT), put("b", TEXT)],
      head: [put("a", "1\nL\n3\n"), put("b", "1\nL\n3\n")],
      target: [put("a", "1\nR\n3\n"), drop("b")],
    });

    expect(result).toMatchObject({
      conflicts: [
        { kind: "content", paths: ["a"] },
        { kind: "modify/delete", paths: ["b"] },
      ],
    });
  });

  test("keeps a path that has a newline", async () => {
    const path = "we ird\nname.txt";
    const { result } = await mergeOf({
      base: [put(path, TEXT)],
      head: [put(path, "1\nL\n3\n")],
      target: [put(path, "1\nR\n3\n")],
    });

    expect(result).toMatchObject({
      conflicts: [{ kind: "content", paths: [path] }],
    });
  });

  test("creates a commit whose parents are the head and the target", async () => {
    const { result, head, target } = await mergeOf({
      base: [put("a.txt", TEXT)],
      head: [EDIT_LEFT],
      target: [EDIT_RIGHT],
    });

    const mergeCommit =
      result.kind === "conflicts" ? result.mergeCommit : "not a conflict";

    expect(
      inClone("rev-list", "--parents", "-n", "1", mergeCommit).trim(),
    ).toBe(`${mergeCommit} ${head} ${target}`);
  });

  test("labels the conflict markers with the SHAs, not with names", async () => {
    const { result, head, target } = await mergeOf({
      base: [put("a.txt", TEXT)],
      head: [EDIT_LEFT],
      target: [EDIT_RIGHT],
    });

    const mergeCommit =
      result.kind === "conflicts" ? result.mergeCommit : "not a conflict";

    expect(inClone("show", `${mergeCommit}:a.txt`)).toBe(
      `1\n<<<<<<< ${head}\nL\n=======\nR\n>>>>>>> ${target}\n3\n`,
    );
  });

  test("keeps the tree of the other files of the merge in the commit", async () => {
    const { result } = await mergeOf({
      base: [put("a.txt", TEXT), put("keep.txt", "keep\n")],
      head: [EDIT_LEFT, put("added.txt", "added\n")],
      target: [EDIT_RIGHT],
    });

    const mergeCommit =
      result.kind === "conflicts" ? result.mergeCommit : "not a conflict";

    expect(
      inClone("ls-tree", "--name-only", mergeCommit).trim().split("\n"),
    ).toEqual(["a.txt", "added.txt", "keep.txt"]);
  });

  test("writes the commit with a fixed identity and a fixed date", async () => {
    const { result } = await mergeOf({
      base: [put("a.txt", TEXT)],
      head: [EDIT_LEFT],
      target: [EDIT_RIGHT],
    });

    const mergeCommit =
      result.kind === "conflicts" ? result.mergeCommit : "not a conflict";

    expect(
      inClone(
        "log",
        "-1",
        "--format=%an <%ae> %at | %cn <%ce> %ct | %s",
        mergeCommit,
      ).trim(),
    ).toBe(
      "afktory <375400908+afktory@users.noreply.github.com> 0 | afktory <375400908+afktory@users.noreply.github.com> 0 | Merge the target into the head for the resolution of the conflict",
    );
  });

  test("makes the same commit for the same input", async () => {
    const { head, target } = diverge({
      base: [put("a.txt", TEXT)],
      head: [EDIT_LEFT],
      target: [EDIT_RIGHT],
    });
    const git = workspace();
    await git.sync(FULL_NAME);

    const first = await git.mergeForResolution(FULL_NAME, head, target);
    const second = await git.mergeForResolution(FULL_NAME, head, target);

    expect(second).toEqual(first);
  });

  test("makes the same commit in another clone of the same repository", async () => {
    const { head, target } = diverge({
      base: [put("a.txt", TEXT)],
      head: [EDIT_LEFT],
      target: [EDIT_RIGHT],
    });
    const git = workspace();
    await git.sync(FULL_NAME);
    const first = await git.mergeForResolution(FULL_NAME, head, target);
    rmSync(repos, { recursive: true, force: true });
    await git.sync(FULL_NAME);

    expect(await git.mergeForResolution(FULL_NAME, head, target)).toEqual(
      first,
    );
  });

  test("leaves the objects of the commit readable in the clone, after the temporary repository is gone", async () => {
    const scratch = join(folder, "scratch");
    mkdirSync(scratch);
    const { result } = await withTmpdir(scratch, () =>
      mergeOf({
        base: [put("a.txt", TEXT)],
        head: [EDIT_LEFT],
        target: [EDIT_RIGHT],
      }),
    );

    const mergeCommit =
      result.kind === "conflicts" ? result.mergeCommit : "not a conflict";

    expect(inClone("cat-file", "-p", `${mergeCommit}:a.txt`)).toContain(
      "<<<<<<<",
    );
  });

  test("removes the temporary repository", async () => {
    const scratch = join(folder, "scratch");
    mkdirSync(scratch);
    await withTmpdir(scratch, () =>
      mergeOf({
        base: [put("a.txt", TEXT)],
        head: [EDIT_LEFT],
        target: [EDIT_RIGHT],
      }),
    );

    expect(readdirSync(scratch)).toEqual([]);
  });

  test("does not create a reference", async () => {
    await mergeOf({
      base: [put("a.txt", TEXT)],
      head: [EDIT_LEFT],
      target: [EDIT_RIGHT],
    });

    expect(
      inClone("for-each-ref", "--format=%(refname)").trim().split("\n"),
    ).toEqual([
      "refs/heads/feature",
      "refs/heads/trunk",
      "refs/remotes/origin/feature",
      "refs/remotes/origin/trunk",
    ]);
  });

  describe("conflicts that the factory does not resolve", () => {
    test("does not support a binary file", async () => {
      const { result } = await mergeOf({
        base: [put("b.bin", Uint8Array.of(0, 1, 2, 3))],
        head: [put("b.bin", Uint8Array.of(0, 1, 2, 4))],
        target: [put("b.bin", Uint8Array.of(0, 1, 2, 5))],
      });

      expect(result).toEqual({
        kind: "unsupported",
        reasons: ["CONFLICT (binary)"],
      });
    });

    test("does not support a file and a directory of the same name", async () => {
      const { result } = await mergeOf({
        base: [put("z.txt", "z\n")],
        head: [put("p", "file\n")],
        target: [put("p/q.txt", "dir\n")],
      });

      expect(result).toEqual({
        kind: "unsupported",
        reasons: ["CONFLICT (file/directory)"],
      });
    });

    test("does not support a symbolic link against a file", async () => {
      const { result } = await mergeOf({
        base: [put("s.txt", "x\n")],
        head: [link("s.txt", "other")],
        target: [put("s.txt", "y\n")],
      });

      expect(result).toMatchObject({ kind: "unsupported" });
    });

    test("does not support two symbolic links", async () => {
      const { result } = await mergeOf({
        base: [put("s.txt", "x\n")],
        head: [link("s.txt", "one")],
        target: [link("s.txt", "two")],
      });

      expect(result).toEqual({
        kind: "unsupported",
        reasons: ["file mode 120000", "different file modes in one path"],
      });
    });

    test("does not support a submodule", async () => {
      const { result } = await mergeOf({
        base: [put("z", "z\n"), gitlink("m", "1".repeat(40))],
        head: [gitlink("m", "2".repeat(40))],
        target: [gitlink("m", "3".repeat(40))],
      });

      expect(result).toEqual({
        kind: "unsupported",
        reasons: ["CONFLICT (submodule not initialized)", "file mode 160000"],
      });
    });

    test("does not support a file that changed its mode on one side", async () => {
      const { result } = await mergeOf({
        base: [put("s.sh", TEXT)],
        head: [put("s.sh", "1\nL\n3\n"), executable("s.sh")],
        target: [put("s.sh", "1\nR\n3\n")],
      });

      expect(result).toEqual({
        kind: "unsupported",
        reasons: ["different file modes in one path"],
      });
    });

    test("does not support a file that a directory rename may move", async () => {
      const { result } = await mergeOf({
        base: [
          put("old/a.txt", MANY_LINES),
          put("old/b.txt", `${MANY_LINES}b\n`),
        ],
        head: [move("old", "new")],
        target: [put("old/c.txt", "new file\n")],
      });

      expect(result).toEqual({
        kind: "unsupported",
        reasons: ["CONFLICT (directory rename suggested)"],
      });
    });

    test("creates no commit for them", async () => {
      await mergeOf({
        base: [put("b.bin", Uint8Array.of(0, 1, 2, 3))],
        head: [put("b.bin", Uint8Array.of(0, 1, 2, 4))],
        target: [put("b.bin", Uint8Array.of(0, 1, 2, 5))],
      });

      expect(inClone("rev-list", "--all", "--count").trim()).toBe("3");
    });
  });

  describe("the settings that it does not read", () => {
    const CONFLICTING = {
      base: [put("a.txt", TEXT)],
      head: [EDIT_LEFT],
      target: [EDIT_RIGHT],
    };

    // 複製の設定を、エージェントが書き換えた状態にしてから、マージを調べる。
    async function markersWith(
      prepare: () => void,
      env: Record<string, string> = serverEnv(),
    ): Promise<string> {
      const { head, target } = diverge(CONFLICTING);
      const git = workspace(env);
      await git.sync(FULL_NAME);
      prepare();
      const result = await git.mergeForResolution(FULL_NAME, head, target);
      return result.kind === "conflicts"
        ? inClone("show", `${result.mergeCommit}:a.txt`)
        : `not a conflict: ${result.kind}`;
    }

    const PLAIN = (head: string, target: string) =>
      `1\n<<<<<<< ${head}\nL\n=======\nR\n>>>>>>> ${target}\n3\n`;

    test("does not read the conflict style of the clone", async () => {
      const { head, target } = diverge(CONFLICTING);
      const git = workspace();
      await git.sync(FULL_NAME);
      gitOk([
        "config",
        "--file",
        join(cloneDir(), "config"),
        "merge.conflictStyle",
        "diff3",
      ]);

      const result = await git.mergeForResolution(FULL_NAME, head, target);

      expect(
        result.kind === "conflicts"
          ? inClone("show", `${result.mergeCommit}:a.txt`)
          : "not a conflict",
      ).toBe(PLAIN(head, target));
    });

    test("does not read the conflict style of the user", async () => {
      writeFileSync(
        join(home, ".gitconfig"),
        "[merge]\n\tconflictStyle = zdiff3\n",
      );

      expect(await markersWith(() => undefined)).not.toContain("|||||||");
    });

    test("does not read a merge driver of the clone", async () => {
      const text = await markersWith(() => {
        gitOk([
          "config",
          "--file",
          join(cloneDir(), "config"),
          "merge.ours.driver",
          "true",
        ]);
        mkdirSync(join(cloneDir(), "info"), { recursive: true });
        writeFileSync(join(cloneDir(), "info", "attributes"), "* merge=ours\n");
      });

      expect(text).toContain("<<<<<<<");
    });

    test("does not read the attributes of the merged trees", async () => {
      const { result } = await mergeOf({
        base: [
          put(".gitattributes", "*.txt merge=union\n"),
          put("a.txt", TEXT),
        ],
        head: [EDIT_LEFT],
        target: [EDIT_RIGHT],
      });

      expect(result.kind).toBe("conflicts");
    });

    test("does not read the size of the markers from the merged trees", async () => {
      const { result } = await mergeOf({
        base: [
          put(".gitattributes", "*.txt conflict-marker-size=3\n"),
          put("a.txt", TEXT),
        ],
        head: [EDIT_LEFT],
        target: [EDIT_RIGHT],
      });

      expect(
        result.kind === "conflicts"
          ? inClone("show", `${result.mergeCommit}:a.txt`)
          : "not a conflict",
      ).toContain("<<<<<<< ");
    });

    test("does not read the attributes file of the user", async () => {
      writeFileSync(join(home, "attributes"), "* merge=union\n");
      writeFileSync(
        join(home, ".gitconfig"),
        `[core]\n\tattributesFile = ${join(home, "attributes")}\n`,
      );

      expect(await markersWith(() => undefined)).toContain("<<<<<<<");
    });
  });

  describe("a forged commit-graph in the clone", () => {
    // base --- side ----------- target
    //   \          \
    //    main1 ---- merge --- head
    // マージの2つ目の親(side)を隠されると、共通の祖先が base になり、衝突に見える。
    async function forged() {
      const base = commit("base", put("a.txt", TEXT));
      gitOk(["checkout", "--quiet", "-b", "side"], work);
      const side = commit("side", put("a.txt", "1\nS\n3\n"));
      gitOk(["checkout", "--quiet", "trunk"], work);
      commit("main1", put("b.txt", "b\n"));
      gitOk(["merge", "--quiet", "--no-edit", "side"], work);
      const head = commit("head", put("b.txt", "b2\n"));
      const merge = gitOk(["rev-parse", "HEAD~1"], work).trim();
      gitOk(["checkout", "--quiet", "-b", "other", side], work);
      const target = commit("target", put("a.txt", "1\nS\nT\n"));
      gitOk(["push", "--quiet", origin, "trunk", "side", "other"], work);
      const git = workspace();
      await git.sync(FULL_NAME);
      forgeMergeAsSingleParent(cloneDir(), merge, (...args) => gitOk(args));
      return { git, base, head, target };
    }

    // 偽の commit-graph は、素の git には効く。この試験が、下の試験の前提である。
    test("makes plain git see a conflict that is not there", async () => {
      const { head, target } = await forged();

      const plain = Bun.spawnSync(
        [
          "git",
          `--git-dir=${cloneDir()}`,
          "merge-tree",
          "--write-tree",
          head,
          target,
        ],
        { env: testGitEnv() },
      );

      expect(plain.exitCode).toBe(1);
    });

    test("does not change the result", async () => {
      const { git, head, target } = await forged();

      expect(
        await git.mergeForResolution(FULL_NAME, head, target),
      ).toMatchObject({
        kind: "clean",
      });
    });
  });

  describe("the arguments and the failures", () => {
    async function prepared() {
      const { head, target } = diverge({
        base: [put("a.txt", TEXT)],
        head: [EDIT_LEFT],
        target: [EDIT_RIGHT],
      });
      const git = workspace();
      await git.sync(FULL_NAME);
      return { git, head, target };
    }

    test.each([
      ["a branch name", "trunk"],
      ["an option", "--help"],
      ["an abbreviated SHA", "abc1234"],
      ["a SHA in capital letters", "A".repeat(40)],
      ["an empty text", ""],
    ])("rejects %s as the head", async (_case, bad) => {
      const { git, target } = await prepared();

      expect(
        await messageOf(git.mergeForResolution(FULL_NAME, bad, target)),
      ).toContain(`invalid commit sha: ${bad}`);
    });

    test("rejects an option as the target", async () => {
      const { git, head } = await prepared();

      expect(
        await messageOf(
          git.mergeForResolution(
            FULL_NAME,
            head,
            "--allow-unrelated-histories",
          ),
        ),
      ).toContain("invalid commit sha: --allow-unrelated-histories");
    });

    test("throws for a commit that the clone does not have", async () => {
      const { git, head } = await prepared();

      expect(
        await messageOf(
          git.mergeForResolution(FULL_NAME, head, "1".repeat(40)),
        ),
      ).toContain("git merge-tree failed");
    });

    test("throws for histories that have no common ancestor", async () => {
      const first = commit("first", put("a.txt", "a\n"));
      gitOk(["checkout", "--quiet", "--orphan", "other"], work);
      gitOk(["rm", "--quiet", "-rf", "."], work);
      const second = commit("second", put("b.txt", "b\n"));
      gitOk(["push", "--quiet", origin, "trunk", "other"], work);
      const git = workspace();
      await git.sync(FULL_NAME);

      expect(
        await messageOf(git.mergeForResolution(FULL_NAME, first, second)),
      ).toContain("refusing to merge unrelated histories");
    });

    test("throws when the clone borrows objects from another repository", async () => {
      const { git, head, target } = await prepared();
      writeFileSync(
        join(cloneDir(), "objects", "info", "alternates"),
        `${join(folder, "elsewhere")}\n`,
      );

      expect(
        await messageOf(git.mergeForResolution(FULL_NAME, head, target)),
      ).toContain("objects/info/alternates");
    });

    test("throws for a name that is not owner/name", async () => {
      expect(
        await messageOf(
          workspace().mergeForResolution(
            "blog",
            "1".repeat(40),
            "2".repeat(40),
          ),
        ),
      ).toContain("invalid repository name: blog");
    });

    test("throws when git cannot run", async () => {
      const scratch = join(folder, "scratch");
      mkdirSync(scratch);
      const empty = join(folder, "empty-bin");
      mkdirSync(empty);

      expect(
        await messageOf(
          withTmpdir(scratch, () =>
            workspace({ PATH: empty, HOME: home }).mergeForResolution(
              FULL_NAME,
              "1".repeat(40),
              "2".repeat(40),
            ),
          ),
        ),
      ).toContain("git merge-tree could not run or did not finish");
    });
  });
});

// 約束が投げた例外の文を返す。投げなければ空の文字列。
