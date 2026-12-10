import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import type {
  GitWorkspace,
  MergeForResolution,
} from "@/server/application/ports/git-workspace";
import { forgeMergeAsSingleParent } from "@/server/infrastructure/git/commit-graph-forgery.test-support";
import { createGitWorkspace } from "@/server/infrastructure/git/git-workspace";

const TIMEOUT_MS = 10_000;

const FULL_NAME = "acme/blog";

const MANY_LINES = Array.from({ length: 30 }, (_, i) => `line ${i}\n`).join("");

// 利用者の git の名前。サーバーの HOME の設定に書く。
const USER = { name: "Reviewer Name", email: "reviewer@example.com" };

let folder: string;
let home: string;
let origin: string;
let work: string;
let repos: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "git-workspace-merge-"));
  home = join(folder, "home");
  origin = join(folder, "origin.git");
  work = join(folder, "work");
  repos = join(folder, "repos");
  mkdirSync(home);
  mkdirSync(work);
  gitOk(["init", "--quiet", "--bare", "--initial-branch=trunk", origin]);
  gitOk(["init", "--quiet", "--initial-branch=trunk"], work);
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

function gitOk(args: readonly string[], cwd = folder): string {
  const result = Bun.spawnSync(["git", ...args], { cwd, env: testGitEnv() });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  }
  return result.stdout.toString();
}

function cloneDir(): string {
  return join(repos, "acme", "blog.git");
}

// 複製で git を動かす。複製の中のオブジェクトを読むためのもの。
function inClone(...args: string[]): string {
  return gitOk([`--git-dir=${cloneDir()}`, ...args]);
}

// 作業のフォルダの、1段の変更。変えたら、索引まで済ませる。
type Step = () => void;

function put(path: string, content: string | Uint8Array): Step {
  return () => {
    const target = join(work, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
    gitOk(["add", "--", path], work);
  };
}

function drop(path: string): Step {
  return () => {
    gitOk(["rm", "--quiet", "--", path], work);
  };
}

function move(from: string, to: string): Step {
  return () => {
    gitOk(["mv", from, to], work);
  };
}

function link(path: string, target: string): Step {
  return () => {
    rmSync(join(work, path), { force: true });
    symlinkSync(target, join(work, path));
    gitOk(["add", "--", path], work);
  };
}

function executable(path: string): Step {
  return () => {
    chmodSync(join(work, path), 0o755);
    gitOk(["add", "--", path], work);
  };
}

function gitlink(path: string, sha: string): Step {
  return () => {
    gitOk(
      ["update-index", "--add", "--cacheinfo", `160000,${sha},${path}`],
      work,
    );
  };
}

function commit(message: string, ...steps: Step[]): string {
  for (const step of steps) step();
  gitOk(["commit", "--quiet", "--allow-empty", "--message", message], work);
  return gitOk(["rev-parse", "HEAD"], work).trim();
}

/**
 * 既定のブランチ(`trunk`)とブランチ(`feature`)が、共通の祖先から分かれた履歴を作り、origin に送る。
 *
 * @returns 共通の祖先と、ブランチの先頭(`head`)と、既定のブランチの先頭(`target`)。
 */
function diverge(steps: {
  readonly base: readonly Step[];
  readonly head: readonly Step[];
  readonly target: readonly Step[];
}) {
  const base = commit("base", ...steps.base);
  gitOk(["checkout", "--quiet", "-b", "feature"], work);
  const head = commit("head", ...steps.head);
  gitOk(["checkout", "--quiet", "trunk"], work);
  const target = commit("target", ...steps.target);
  gitOk(["push", "--quiet", origin, "trunk", "feature"], work);
  return { base, head, target };
}

function serverEnv(): Record<string, string> {
  return { PATH: process.env.PATH ?? "", HOME: home };
}

function workspace(env: Record<string, string> = serverEnv()): GitWorkspace {
  return createGitWorkspace({
    reposDir: repos,
    env,
    timeoutMs: TIMEOUT_MS,
    cloneUrl: () => pathToFileURL(origin).href,
  });
}

// 履歴を作り、複製を作って、衝突を調べる。
async function mergeOf(
  steps: Parameters<typeof diverge>[0],
  git: GitWorkspace = workspace(),
): Promise<{ result: MergeForResolution; head: string; target: string }> {
  const { head, target } = diverge(steps);
  const synced = await git.sync(FULL_NAME);
  if (!synced.ok) throw new Error(synced.detail);
  return {
    result: await git.mergeForResolution(FULL_NAME, head, target),
    head,
    target,
  };
}

const TEXT = "1\n2\n3\n";

const EDIT_LEFT = put("a.txt", "1\nL\n3\n");
const EDIT_RIGHT = put("a.txt", "1\nR\n3\n");

describe("mergeForResolution", () => {
  test("says clean for a merge that has no conflict", async () => {
    const { result } = await mergeOf({
      base: [put("a.txt", TEXT), put("b.txt", TEXT)],
      head: [put("a.txt", "1\nL\n3\n")],
      target: [put("b.txt", "1\nR\n3\n")],
    });

    expect(result).toEqual({ kind: "clean" });
  });

  test("says clean for a merge that is automatic in one file", async () => {
    const lines = Array.from({ length: 20 }, (_, i) => `l${i}\n`);
    const { result } = await mergeOf({
      base: [put("a.txt", lines.join(""))],
      head: [put("a.txt", `X\n${lines.slice(1).join("")}`)],
      target: [put("a.txt", `${lines.slice(0, 19).join("")}Y\n`)],
    });

    expect(result).toEqual({ kind: "clean" });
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
      "afk-factory <noreply@afk-factory.invalid> 0 | afk-factory <noreply@afk-factory.invalid> 0 | Merge the target into the head for the resolution of the conflict",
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

      expect(await git.mergeForResolution(FULL_NAME, head, target)).toEqual({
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
async function messageOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

// `TMPDIR` を一時の置き場にして `run` を動かす。一時のリポジトリの片付けを、確かめるため。
async function withTmpdir<T>(
  scratch: string,
  run: () => Promise<T>,
): Promise<T> {
  const original = process.env.TMPDIR;
  process.env.TMPDIR = scratch;
  try {
    return await run();
  } finally {
    if (original === undefined) Reflect.deleteProperty(process.env, "TMPDIR");
    else process.env.TMPDIR = original;
  }
}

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

describe("sealMerge", () => {
  const AT = new Date("2026-12-10T09:30:00.000Z");

  beforeEach(() => {
    writeFileSync(
      join(home, ".gitconfig"),
      `[user]\n\tname = ${USER.name}\n\temail = ${USER.email}\n`,
    );
  });

  // 衝突を解消した作業を、`resolved` のコミットにして、複製に取り込む。
  async function resolved() {
    const { head, target } = diverge({
      base: [put("a.txt", TEXT)],
      head: [EDIT_LEFT],
      target: [EDIT_RIGHT],
    });
    gitOk(["checkout", "--quiet", "feature"], work);
    const fixed = commit("resolve", put("a.txt", "1\nL and R\n3\n"));
    gitOk(["push", "--quiet", origin, "feature"], work);
    const git = workspace();
    await git.sync(FULL_NAME);
    return {
      git,
      input: {
        head: fixed,
        previousHead: head,
        target,
        defaultBranch: "trunk",
        branch: "feature",
        author: { name: USER.name, email: USER.email },
        at: AT,
      },
    };
  }

  test("makes a commit that has the tree of the head", async () => {
    const { git, input } = await resolved();

    const sealed = await git.sealMerge(FULL_NAME, input);

    expect(inClone("rev-parse", `${sealed}^{tree}`)).toBe(
      inClone("rev-parse", `${input.head}^{tree}`),
    );
  });

  test("makes a commit whose parents are the previous head and the target", async () => {
    const { git, input } = await resolved();

    const sealed = await git.sealMerge(FULL_NAME, input);

    expect(inClone("rev-list", "--parents", "-n", "1", sealed).trim()).toBe(
      `${sealed} ${input.previousHead} ${input.target}`,
    );
  });

  test("writes the subject of a merge of the default branch", async () => {
    const { git, input } = await resolved();

    const sealed = await git.sealMerge(FULL_NAME, input);

    expect(inClone("log", "-1", "--format=%B", sealed)).toBe(
      "Merge branch 'trunk' into feature\n\n",
    );
  });

  test("writes the author it was given as the author and the committer", async () => {
    const { git, input } = await resolved();

    const sealed = await git.sealMerge(FULL_NAME, input);

    expect(
      inClone("log", "-1", "--format=%an <%ae> | %cn <%ce>", sealed).trim(),
    ).toBe(`${USER.name} <${USER.email}> | ${USER.name} <${USER.email}>`);
  });

  test("writes the date that the caller gave", async () => {
    const { git, input } = await resolved();

    const sealed = await git.sealMerge(FULL_NAME, input);

    expect(inClone("log", "-1", "--format=%at %ct", sealed).trim()).toBe(
      `${AT.getTime() / 1000} ${AT.getTime() / 1000}`,
    );
  });

  test("makes the same commit for the same input", async () => {
    const { git, input } = await resolved();
    const first = await git.sealMerge(FULL_NAME, input);

    expect(await git.sealMerge(FULL_NAME, input)).toBe(first);
  });

  test("makes another commit for another date", async () => {
    const { git, input } = await resolved();
    const first = await git.sealMerge(FULL_NAME, input);

    expect(
      await git.sealMerge(FULL_NAME, {
        ...input,
        at: new Date(AT.getTime() + 1000),
      }),
    ).not.toBe(first);
  });

  test("leaves the commit readable in the clone, after the temporary repository is gone", async () => {
    const { git, input } = await resolved();
    const scratch = join(folder, "scratch");
    mkdirSync(scratch);

    const sealed = await withTmpdir(scratch, () =>
      git.sealMerge(FULL_NAME, input),
    );

    expect(inClone("cat-file", "-t", sealed).trim()).toBe("commit");
  });

  test("removes the temporary repository", async () => {
    const { git, input } = await resolved();
    const scratch = join(folder, "scratch");
    mkdirSync(scratch);

    await withTmpdir(scratch, () => git.sealMerge(FULL_NAME, input));

    expect(readdirSync(scratch)).toEqual([]);
  });

  test("does not create a reference", async () => {
    const { git, input } = await resolved();
    const before = inClone("for-each-ref");

    await git.sealMerge(FULL_NAME, input);

    expect(inClone("for-each-ref")).toBe(before);
  });

  test.each([
    ["head", { head: "feature" }],
    ["previousHead", { previousHead: "--help" }],
    ["target", { target: "trunk" }],
  ])("rejects a %s that is not a SHA", async (_name, override) => {
    const { git, input } = await resolved();

    expect(
      await messageOf(git.sealMerge(FULL_NAME, { ...input, ...override })),
    ).toContain("invalid commit sha");
  });

  test.each([
    ["an option", "--help"],
    ["a space", "a b"],
    ["a line break", "a\nb"],
    ["an empty name", ""],
    ["a quote", "a'b"],
  ])("rejects a branch name that has %s", async (_case, name) => {
    const { git, input } = await resolved();

    expect(
      await messageOf(git.sealMerge(FULL_NAME, { ...input, branch: name })),
    ).toContain(`invalid branch name: ${name}`);
  });

  test("rejects a default branch name that cannot be a branch name", async () => {
    const { git, input } = await resolved();

    expect(
      await messageOf(
        git.sealMerge(FULL_NAME, { ...input, defaultBranch: "-x" }),
      ),
    ).toContain("invalid branch name: -x");
  });

  test("rejects a date that is not a date", async () => {
    const { git, input } = await resolved();

    expect(
      await messageOf(
        git.sealMerge(FULL_NAME, { ...input, at: new Date(Number.NaN) }),
      ),
    ).toContain("invalid date");
  });

  test("rejects a date before 1970", async () => {
    const { git, input } = await resolved();

    expect(
      await messageOf(
        git.sealMerge(FULL_NAME, { ...input, at: new Date(-1000) }),
      ),
    ).toContain("invalid date");
  });

  test("does not read the git config of the user, so that the author is the one it was given", async () => {
    const { git, input } = await resolved();
    writeFileSync(
      join(home, ".gitconfig"),
      "[user]\n\tname = Intruder\n\temail = intruder@example.com\n",
    );

    const sealed = await git.sealMerge(FULL_NAME, input);

    expect(inClone("log", "-1", "--format=%an", sealed).trim()).toBe(USER.name);
  });

  test.each([
    ["a name that has a line break", { name: "A\nB", email: USER.email }],
    ["a name that has an angle bracket", { name: "A <b>", email: USER.email }],
    ["an empty name", { name: "", email: USER.email }],
    ["an email address that is not one", { name: USER.name, email: "nobody" }],
  ])("rejects an author that has %s", async (_case, author) => {
    const { git, input } = await resolved();

    expect(
      await messageOf(git.sealMerge(FULL_NAME, { ...input, author })),
    ).toContain("invalid author of the merge");
  });

  test("throws for a commit that the clone does not have", async () => {
    const { git, input } = await resolved();

    expect(
      await messageOf(
        git.sealMerge(FULL_NAME, { ...input, previousHead: "1".repeat(40) }),
      ),
    ).toContain("git commit-tree failed");
  });

  test("throws when the clone borrows objects from another repository", async () => {
    const { git, input } = await resolved();
    writeFileSync(
      join(cloneDir(), "objects", "info", "alternates"),
      `${join(folder, "elsewhere")}\n`,
    );

    expect(await messageOf(git.sealMerge(FULL_NAME, input))).toContain(
      "objects/info/alternates",
    );
  });

  test("throws when the tree of the new commit is not the tree of the head", async () => {
    const { input } = await resolved();
    // 偽の git が、commit-tree の答えを、木の違うコミット(target)にすり替える。
    const bin = join(folder, "bin");
    mkdirSync(bin);
    writeFileSync(
      join(bin, "git"),
      [
        "#!/bin/sh",
        'for arg; do if [ "$arg" = commit-tree ]; then',
        `echo ${input.target}; exit 0`,
        "fi; done",
        `exec "${Bun.which("git")}" "$@"`,
      ].join("\n"),
      { mode: 0o755 },
    );
    const tricked = workspace({
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      HOME: home,
    });

    expect(await messageOf(tricked.sealMerge(FULL_NAME, input))).toContain(
      "the tree of the merge commit is not the tree of the head",
    );
  });
});

describe("readIdentity", () => {
  function writeUserConfig(text: string) {
    writeFileSync(join(home, ".gitconfig"), text);
  }

  test("reads the name and the email address of the global config", async () => {
    writeUserConfig(`[user]\n\tname = ${USER.name}\n\temail = ${USER.email}\n`);

    expect(await workspace().readIdentity()).toEqual({
      name: USER.name,
      email: USER.email,
    });
  });

  test("does not read the config of the clone", async () => {
    writeUserConfig(`[user]\n\tname = ${USER.name}\n\temail = ${USER.email}\n`);
    diverge({
      base: [put("a.txt", TEXT)],
      head: [EDIT_LEFT],
      target: [EDIT_RIGHT],
    });
    gitOk(["push", "--quiet", origin, "trunk", "feature"], work);
    await workspace().sync(FULL_NAME);
    gitOk([
      "config",
      "--file",
      join(cloneDir(), "config"),
      "user.name",
      "Intruder",
    ]);

    expect((await workspace().readIdentity()).name).toBe(USER.name);
  });

  test("does not read a file that the config includes", async () => {
    writeFileSync(
      join(home, "extra"),
      `[user]\n\tname = Included\n\temail = included@example.com\n`,
    );
    writeUserConfig(`[include]\n\tpath = ${join(home, "extra")}\n`);

    expect(await messageOf(workspace().readIdentity())).toContain(
      "the git name or email of the user is not set or not usable",
    );
  });

  test("throws when the user has no git name", async () => {
    writeUserConfig(`[user]\n\temail = ${USER.email}\n`);

    expect(await messageOf(workspace().readIdentity())).toContain(
      "the git name or email of the user is not set or not usable",
    );
  });

  test("throws when the user has a name but no email", async () => {
    writeUserConfig(`[user]\n\tname = ${USER.name}\n`);

    expect(await messageOf(workspace().readIdentity())).toContain(
      "the git name or email of the user is not set or not usable",
    );
  });

  test("throws when there is no config", async () => {
    rmSync(join(home, ".gitconfig"), { force: true });

    expect(await messageOf(workspace().readIdentity())).toContain(
      "the git name or email of the user is not set or not usable",
    );
  });

  test("throws for a name that has a line break", async () => {
    writeUserConfig(`[user]\n\tname = "A\\nB"\n\temail = ${USER.email}\n`);

    expect(await messageOf(workspace().readIdentity())).toContain(
      "not set or not usable",
    );
  });

  test("throws for a name that has an angle bracket", async () => {
    writeUserConfig(`[user]\n\tname = A <b>\n\temail = ${USER.email}\n`);

    expect(await messageOf(workspace().readIdentity())).toContain(
      "not set or not usable",
    );
  });
});

describe("readCommitObject", () => {
  test("reads the whole raw object of a commit", async () => {
    const { head } = diverge({
      base: [put("a.txt", TEXT)],
      head: [EDIT_LEFT],
      target: [EDIT_RIGHT],
    });
    const git = workspace();
    gitOk(["push", "--quiet", origin, "feature"], work);
    await git.sync(FULL_NAME);

    const object = await git.readCommitObject(FULL_NAME, head);

    expect(object).toBe(inClone("cat-file", "commit", head));
  });

  test("rejects a revision that is not a SHA", async () => {
    expect(
      await messageOf(workspace().readCommitObject(FULL_NAME, "HEAD")),
    ).toContain("invalid commit sha");
  });

  test("throws for a commit that the clone does not have", async () => {
    diverge({
      base: [put("a.txt", TEXT)],
      head: [EDIT_LEFT],
      target: [EDIT_RIGHT],
    });
    const git = workspace();
    await git.sync(FULL_NAME);

    expect(
      await messageOf(git.readCommitObject(FULL_NAME, "1".repeat(40))),
    ).toContain("git cat-file failed");
  });
});

describe("the pull request after a conflict resolution", () => {
  const TRAILER = "Co-Authored-By: Claude <noreply@anthropic.com>";

  test("lists the commits of the pull request, with the merge commit that has two parents, along the first parent only", async () => {
    writeFileSync(
      join(home, ".gitconfig"),
      `[user]\n\tname = ${USER.name}\n\temail = ${USER.email}\n`,
    );
    const base = commit("base", put("a.txt", TEXT));
    gitOk(["checkout", "--quiet", "-b", "feature"], work);
    const head = commit(`work\n\n${TRAILER}`, EDIT_LEFT);
    gitOk(["checkout", "--quiet", "trunk"], work);
    const target = commit("main", EDIT_RIGHT);
    gitOk(["push", "--quiet", origin, "trunk", "feature"], work);
    const git = workspace();
    await git.sync(FULL_NAME);
    const sealed = await git.sealMerge(FULL_NAME, {
      head,
      previousHead: head,
      target,
      defaultBranch: "trunk",
      branch: "feature",
      author: { name: USER.name, email: USER.email },
      at: new Date("2026-12-10T09:30:00.000Z"),
    });
    // 複製から origin へ、PR の参照として送る。
    gitOk([
      `--git-dir=${cloneDir()}`,
      "push",
      "--quiet",
      origin,
      `${sealed}:refs/pull/7/head`,
    ]);

    const read = await git.pullRequestCommits(FULL_NAME, 7, base);

    expect(
      read.ok ? read.commits.map((c) => [c.sha, c.parentCount]) : read,
    ).toEqual([
      [head, 1],
      [sealed, 2],
    ]);
  });
});

describe("version", () => {
  // 偽の git。`git version` にだけ、決めた文を答える。
  function fakeVersion(text: string): Record<string, string> {
    const bin = join(folder, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(
      join(bin, "git"),
      [
        "#!/bin/sh",
        `for arg; do if [ "$arg" = version ]; then printf '%s\\n' '${text}'; exit 0; fi; done`,
        `exec "${Bun.which("git")}" "$@"`,
      ].join("\n"),
      { mode: 0o755 },
    );
    return { PATH: `${bin}:${process.env.PATH ?? ""}`, HOME: home };
  }

  test("reads the version of the git on the PATH", async () => {
    expect(await workspace().version()).toMatchObject({
      major: expect.any(Number),
      minor: expect.any(Number),
      patch: expect.any(Number),
    });
  });

  test("reads a version that a fake git prints", async () => {
    expect(
      await workspace(
        fakeVersion("git version 2.37.1 (Apple Git-137)"),
      ).version(),
    ).toEqual({ major: 2, minor: 37, patch: 1 });
  });

  test("throws for an output that is not a version", async () => {
    expect(
      await messageOf(workspace(fakeVersion("not a git")).version()),
    ).toContain("could not read the version of git");
  });

  test("says that 2.38 can resolve a conflict", async () => {
    expect(
      await workspace(
        fakeVersion("git version 2.38.0"),
      ).supportsMergeResolution(),
    ).toBe(true);
  });

  test("says that 2.37 cannot resolve a conflict", async () => {
    expect(
      await workspace(
        fakeVersion("git version 2.37.9"),
      ).supportsMergeResolution(),
    ).toBe(false);
  });

  test("says that the git of this machine can resolve a conflict", async () => {
    expect(await workspace().supportsMergeResolution()).toBe(true);
  });
});
