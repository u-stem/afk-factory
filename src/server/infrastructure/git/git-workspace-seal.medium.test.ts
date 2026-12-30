import { beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { COMMIT_TRAILER } from "@/server/domain/commit-signature";
import {
  cloneDir,
  commit,
  diverge,
  EDIT_LEFT,
  EDIT_RIGHT,
  folder,
  FULL_NAME,
  gitOk,
  home,
  inClone,
  messageOf,
  origin,
  put,
  TEXT,
  USER,
  useScratch,
  withTmpdir,
  work,
  workspace,
} from "@/server/infrastructure/git/git-workspace-merge.test-support";

useScratch();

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
        signature: COMMIT_TRAILER,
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

  test("writes the subject of a merge of the default branch, then the co-author line", async () => {
    const { git, input } = await resolved();

    const sealed = await git.sealMerge(FULL_NAME, input);

    expect(inClone("log", "-1", "--format=%B", sealed)).toBe(
      "Merge branch 'trunk' into feature\n\nCo-Authored-By: afktory <375400908+afktory@users.noreply.github.com>\n\n",
    );
  });

  test("writes a signature of several lines as it is", async () => {
    const { git, input } = await resolved();
    const signature = "Made by the factory\n\n# Reviewed\n  by: A";

    const sealed = await git.sealMerge(FULL_NAME, { ...input, signature });

    expect(inClone("log", "-1", "--format=%B", sealed)).toBe(
      `Merge branch 'trunk' into feature\n\n${signature}\n\n`,
    );
  });

  test("writes the co-author line as a trailer that git reads", async () => {
    const { git, input } = await resolved();

    const sealed = await git.sealMerge(FULL_NAME, input);

    expect(
      inClone(
        "log",
        "-1",
        "--format=%(trailers:key=Co-Authored-By,valueonly)",
        sealed,
      ).trim(),
    ).toBe("afktory <375400908+afktory@users.noreply.github.com>");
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
    placeFakeCommand(
      join(bin, "git"),
      [
        'for arg; do if [ "$arg" = commit-tree ]; then',
        `echo ${input.target}; exit 0`,
        "fi; done",
        `exec "${Bun.which("git")}" "$@"`,
      ].join("\n"),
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
  const TRAILER =
    "Co-Authored-By: afktory <375400908+afktory@users.noreply.github.com>";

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
      signature: COMMIT_TRAILER,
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
