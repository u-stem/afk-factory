import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { diffHunks } from "@/server/domain/diff-hunks";
import { filesCoveredBy } from "@/server/domain/diff-text";
import { gitBlobId } from "@/server/infrastructure/git/blob-id";
import {
  cloneDir,
  commitIn,
  commitToOrigin,
  envWithoutGit,
  folder,
  FULL_NAME,
  gitOk,
  OID,
  origin,
  rejection,
  repos,
  seed,
  synced,
  takenIn,
  useScratch,
  workspace,
  worktreeAt,
} from "@/server/infrastructure/git/git-workspace.test-support";

useScratch();

describe("readFile", () => {
  test("returns the file as it was at the commit", async () => {
    const first = commitToOrigin({ "README.md": "first\n" });
    commitToOrigin({ "README.md": "second\n" });
    await synced();

    expect(await workspace().readFile(FULL_NAME, first, "README.md")).toBe(
      "first\n",
    );
  });

  test.each([
    ["missing file", "nope.md"],
    ["folder", ".claude"],
  ])(
    "returns undefined for a path that is not a file (%s)",
    async (_case, path) => {
      const sha = commitToOrigin({ ".claude/settings.json": "{}\n" });
      await synced();

      expect(await workspace().readFile(FULL_NAME, sha, path)).toBeUndefined();
    },
  );

  test("throws for a name that is not owner/name", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });

    const read = workspace().readFile("../blog", sha, "README.md");

    expect(await rejection(read)).toEqual(
      new Error("invalid repository name: ../blog"),
    );
  });

  test("throws when git cannot start", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    await synced();

    const read = workspace({ env: envWithoutGit() }).readFile(
      FULL_NAME,
      sha,
      "README.md",
    );

    expect(await rejection(read)).toEqual(
      new Error("git cat-file could not run or did not finish"),
    );
  });
});

describe("listFiles", () => {
  test("returns every file under the folder with its path from the root", async () => {
    const sha = commitToOrigin({
      ".claude/skills/review/SKILL.md": "skill\n",
      ".claude/skills/review/ref/guide.md": "guide\n",
      ".claude/skills.md": "outside\n",
      "README.md": "hello\n",
    });
    await synced();

    expect(
      await workspace().listFiles(FULL_NAME, sha, ".claude/skills"),
    ).toEqual([
      { path: ".claude/skills/review/SKILL.md", kind: "file", oid: OID },
      { path: ".claude/skills/review/ref/guide.md", kind: "file", oid: OID },
    ]);
  });

  test("lists the blob id of a file as git computes it", async () => {
    const sha = commitToOrigin({ "docs/guide.md": "guide\n" });
    await synced();

    expect(
      (await workspace().listFiles(FULL_NAME, sha, "docs")).map(
        (entry) => entry.oid,
      ),
    ).toEqual([gitBlobId(new TextEncoder().encode("guide\n"), 40)]);
  });

  test("tells symbolic links and submodules apart from files", async () => {
    mkdirSync(join(seed, ".claude/agents"), { recursive: true });
    writeFileSync(join(seed, ".claude/agents/run.md"), "run\n");
    chmodSync(join(seed, ".claude/agents/run.md"), 0o755);
    symlinkSync("run.md", join(seed, ".claude/agents/link.md"));
    const at = [`--git-dir=${origin}`, `--work-tree=${seed}`];
    gitOk([...at, "add", "--all"]);
    gitOk([
      ...at,
      "update-index",
      "--add",
      "--cacheinfo",
      `160000,${"1".repeat(40)},.claude/agents/sub.md`,
    ]);
    gitOk([...at, "commit", "--quiet", "--message", "entries"]);
    const sha = gitOk([...at, "rev-parse", "HEAD"]).trim();
    await synced();

    expect(
      await workspace().listFiles(FULL_NAME, sha, ".claude/agents"),
    ).toEqual([
      { path: ".claude/agents/link.md", kind: "symlink", oid: OID },
      { path: ".claude/agents/run.md", kind: "file", oid: OID },
      { path: ".claude/agents/sub.md", kind: "submodule", oid: "1".repeat(40) },
    ]);
  });

  test("lists the whole repository for an empty folder path", async () => {
    const sha = commitToOrigin({
      "README.md": "hello\n",
      "docs/guide.md": "guide\n",
    });
    await synced();

    expect(await workspace().listFiles(FULL_NAME, sha, "")).toEqual([
      { path: "README.md", kind: "file", oid: OID },
      { path: "docs/guide.md", kind: "file", oid: OID },
    ]);
  });

  test.each([
    ["missing folder", ".claude/agents"],
    ["file", "README.md"],
  ])(
    "returns nothing for a path that is not a folder (%s)",
    async (_case, dir) => {
      const sha = commitToOrigin({ "README.md": "hello\n" });
      await synced();

      expect(await workspace().listFiles(FULL_NAME, sha, dir)).toEqual([]);
    },
  );
});

describe("listFiles on a commit the clone does not have", () => {
  test.each([
    ["a folder", ".claude/agents"],
    ["the whole repository", ""],
  ])("throws instead of returning nothing (%s)", async (_case, dir) => {
    commitToOrigin({ "README.md": "hello\n" });
    await synced();

    const message = await workspace()
      .listFiles(FULL_NAME, "a".repeat(40), dir)
      .then(
        () => "",
        (error: unknown) => (error instanceof Error ? error.message : ""),
      );

    expect(message).toStartWith("git ls-tree");
  });
});

describe("listFiles on a commit whose tree cannot be read", () => {
  // 木のオブジェクトがない、壊れたコミットを、複製に直に足して、その SHA を返す。コミットは読めるが、木は読めない。
  function commitWithoutTree(): string {
    const clone = join(repos, "acme", "blog.git");
    const source = join(folder, "broken-commit");
    writeFileSync(
      source,
      [
        `tree ${"1".repeat(40)}`,
        "author Test <test@example.com> 1700000000 +0000",
        "committer Test <test@example.com> 1700000000 +0000",
        "",
        "broken",
        "",
      ].join("\n"),
    );
    return gitOk([
      `--git-dir=${clone}`,
      "hash-object",
      "-t",
      "commit",
      "-w",
      "--literally",
      source,
    ]).trim();
  }

  test("throws for the root, which exists whenever the commit does", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    await synced();
    const sha = commitWithoutTree();

    const message = await workspace()
      .listFiles(FULL_NAME, sha, "")
      .then(
        () => "",
        (error: unknown) => (error instanceof Error ? error.message : ""),
      );

    expect(message).toStartWith("git ls-tree failed");
  });

  test("returns nothing for a folder, because the commit probe cannot tell it from a missing one", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    await synced();
    const sha = commitWithoutTree();

    expect(await workspace().listFiles(FULL_NAME, sha, "skills")).toEqual([]);
  });
});

describe("exportDirectory", () => {
  // 動かす git のリポジトリの準備として、実行ビット、バイナリ、シンボリックリンクを含む1つのコミットを作る。
  function commitSkill(): string {
    const skill = join(seed, ".claude/skills/lint");
    mkdirSync(join(skill, "scripts"), { recursive: true });
    writeFileSync(join(skill, "SKILL.md"), "skill\n");
    writeFileSync(join(skill, "scripts/run.sh"), "#!/bin/sh\necho lint\n");
    chmodSync(join(skill, "scripts/run.sh"), 0o755);
    writeFileSync(join(skill, "icon.bin"), BINARY);
    symlinkSync("SKILL.md", join(skill, "alias.md"));
    return commitToOrigin({ "README.md": "hello\n" });
  }

  const BINARY = new Uint8Array([0, 255, 128, 10, 13, 0, 200]);

  test("puts the files of the folder under the destination without the leading path", async () => {
    const sha = commitSkill();
    await synced();
    const dest = join(folder, "out", "lint");

    await workspace().exportDirectory(
      FULL_NAME,
      sha,
      ".claude/skills/lint",
      dest,
    );

    expect(readFileSync(join(dest, "SKILL.md"), "utf8")).toBe("skill\n");
  });

  test("keeps the executable bit", async () => {
    const sha = commitSkill();
    await synced();
    const dest = join(folder, "out");

    await workspace().exportDirectory(
      FULL_NAME,
      sha,
      ".claude/skills/lint",
      dest,
    );

    expect(lstatSync(join(dest, "scripts/run.sh")).mode & 0o111).not.toBe(0);
  });

  test("keeps a binary file byte for byte", async () => {
    const sha = commitSkill();
    await synced();
    const dest = join(folder, "out");

    await workspace().exportDirectory(
      FULL_NAME,
      sha,
      ".claude/skills/lint",
      dest,
    );

    expect(new Uint8Array(readFileSync(join(dest, "icon.bin")))).toEqual(
      BINARY,
    );
  });

  test("keeps a symlink as a symlink", async () => {
    const sha = commitSkill();
    await synced();
    const dest = join(folder, "out");

    await workspace().exportDirectory(
      FULL_NAME,
      sha,
      ".claude/skills/lint",
      dest,
    );

    expect(readlinkSync(join(dest, "alias.md"))).toBe("SKILL.md");
  });

  test("does not extract a symlink that points outside the folder", async () => {
    mkdirSync(join(seed, "skill"), { recursive: true });
    symlinkSync("/etc/passwd", join(seed, "skill/escape"));
    const sha = commitToOrigin({ "skill/SKILL.md": "skill\n" });
    await synced();
    const dest = join(folder, "out");

    await workspace().exportDirectory(FULL_NAME, sha, "skill", dest);

    expect(readdirSync(dest)).toEqual(["SKILL.md"]);
  });

  test("exports the folder as it was at the commit", async () => {
    const first = commitToOrigin({ ".claude/skills/lint/SKILL.md": "first\n" });
    commitToOrigin({ ".claude/skills/lint/SKILL.md": "second\n" });
    await synced();
    const dest = join(folder, "out");

    await workspace().exportDirectory(
      FULL_NAME,
      first,
      ".claude/skills/lint",
      dest,
    );

    expect(readFileSync(join(dest, "SKILL.md"), "utf8")).toBe("first\n");
  });

  test("leaves no temporary archive behind", async () => {
    // 共有の一時フォルダは、同時に動くほかのテストやサーバーも使うので、テストの間だけ、このテストだけのフォルダに変えて戻す。
    const sha = commitSkill();
    await synced();
    const scratch = join(folder, "scratch");
    mkdirSync(scratch);
    const original = process.env.TMPDIR;
    process.env.TMPDIR = scratch;
    try {
      await workspace().exportDirectory(
        FULL_NAME,
        sha,
        ".claude/skills/lint",
        join(folder, "out"),
      );
    } finally {
      if (original === undefined) Reflect.deleteProperty(process.env, "TMPDIR");
      else process.env.TMPDIR = original;
    }

    expect(readdirSync(scratch)).toEqual([]);
  });

  test("throws for a folder that is not in the commit", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    await synced();

    const exported = workspace().exportDirectory(
      FULL_NAME,
      sha,
      ".claude/skills/lint",
      join(folder, "out"),
    );

    expect(String(await rejection(exported))).toContain("git archive failed");
  });

  test("throws for a name that is not owner/name", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });

    const exported = workspace().exportDirectory(
      "../blog",
      sha,
      ".claude",
      join(folder, "out"),
    );

    expect(await rejection(exported)).toEqual(
      new Error("invalid repository name: ../blog"),
    );
  });

  test("throws when git cannot start", async () => {
    const sha = commitSkill();
    await synced();

    const exported = workspace({ env: envWithoutGit() }).exportDirectory(
      FULL_NAME,
      sha,
      ".claude/skills/lint",
      join(folder, "out"),
    );

    expect(await rejection(exported)).toEqual(
      new Error("git archive could not run or did not finish"),
    );
  });
});

describe("listPaths", () => {
  test("returns every tracked path, nested ones included, in name order", async () => {
    const sha = commitToOrigin({
      "src/app/main.ts": "main\n",
      "src/util.ts": "util\n",
      "README.md": "hello\n",
    });
    await synced();

    expect(await workspace().listPaths(FULL_NAME, sha)).toEqual([
      "README.md",
      "src/app/main.ts",
      "src/util.ts",
    ]);
  });

  test("keeps names with spaces and newlines whole", async () => {
    const sha = commitToOrigin({
      "docs/read me.md": "a\n",
      "odd\nname.txt": "b\n",
    });
    await synced();

    expect(await workspace().listPaths(FULL_NAME, sha)).toEqual([
      "docs/read me.md",
      "odd\nname.txt",
    ]);
  });

  test("lists symbolic links and submodules as paths", async () => {
    symlinkSync("README.md", join(seed, "link.md"));
    writeFileSync(join(seed, "README.md"), "hello\n");
    const at = [`--git-dir=${origin}`, `--work-tree=${seed}`];
    gitOk([...at, "add", "--all"]);
    gitOk([
      ...at,
      "update-index",
      "--add",
      "--cacheinfo",
      `160000,${"1".repeat(40)},vendor/sub`,
    ]);
    gitOk([...at, "commit", "--quiet", "--message", "entries"]);
    const sha = gitOk([...at, "rev-parse", "HEAD"]).trim();
    await synced();

    expect(await workspace().listPaths(FULL_NAME, sha)).toEqual([
      "README.md",
      "link.md",
      "vendor/sub",
    ]);
  });

  test("throws when git fails", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    await synced();

    expect(
      await rejection(workspace().listPaths(FULL_NAME, "1".repeat(40))),
    ).toMatchObject({
      message: expect.stringContaining("git ls-tree failed"),
    });
  });

  test.each(["-r", "--output=x"])(
    "reads a commit argument starting with a dash as a name, not an option (%s)",
    async (sha) => {
      commitToOrigin({ "README.md": "hello\n" });
      await synced();

      expect(
        await rejection(workspace().listPaths(FULL_NAME, sha)),
      ).toMatchObject({
        message: expect.stringContaining("Not a valid object name"),
      });
    },
  );
});

describe("changesSince", () => {
  test("lists the files that the new commits add, change and delete, with their status", async () => {
    const sha = commitToOrigin({
      "README.md": "hello\n",
      "old.txt": "old\n",
      "CLAUDE.md": "rules\n",
    });
    const path = await worktreeAt(sha);
    writeFileSync(join(path, "README.md"), "changed\n");
    rmSync(join(path, "old.txt"));
    gitOk(["mv", "CLAUDE.md", "docs-CLAUDE.md"], path);
    const head = commitIn(
      path,
      { ".claude/settings.json": "{}\n" },
      "chore: change",
    );
    await takenIn(path);

    expect(await workspace().changesSince(FULL_NAME, sha, head)).toEqual([
      {
        status: "A",
        path: ".claude/settings.json",
        oldMode: "000000",
        newMode: "100644",
      },
      { status: "D", path: "CLAUDE.md", oldMode: "100644", newMode: "000000" },
      { status: "M", path: "README.md", oldMode: "100644", newMode: "100644" },
      {
        status: "A",
        path: "docs-CLAUDE.md",
        oldMode: "000000",
        newMode: "100644",
      },
      { status: "D", path: "old.txt", oldMode: "100644", newMode: "000000" },
    ]);
  });

  test("reports a file replaced by a symbolic link as changed", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n", "a.txt": "a\n" });
    const path = await worktreeAt(sha);
    rmSync(join(path, "README.md"));
    symlinkSync("a.txt", join(path, "README.md"));
    const head = commitIn(path, {}, "chore: link");
    await takenIn(path);

    expect(await workspace().changesSince(FULL_NAME, sha, head)).toEqual([
      { status: "M", path: "README.md", oldMode: "100644", newMode: "120000" },
    ]);
  });

  test("lists a submodule change that .gitmodules hides", async () => {
    const at = [`--git-dir=${origin}`, `--work-tree=${seed}`];
    const link = (oid: string) =>
      gitOk([
        ...at,
        "update-index",
        "--add",
        "--cacheinfo",
        `160000,${oid},vendor/lib`,
      ]);
    mkdirSync(seed, { recursive: true });
    writeFileSync(
      join(seed, ".gitmodules"),
      '[submodule "lib"]\n\tpath = vendor/lib\n\turl = ../lib\n\tignore = all\n',
    );
    gitOk([...at, "add", ".gitmodules"]);
    link("1".repeat(40));
    gitOk([...at, "commit", "--quiet", "--message", "link"]);
    const sha = gitOk([...at, "rev-parse", "HEAD"]).trim();
    const path = await worktreeAt(sha);
    gitOk(
      ["update-index", "--cacheinfo", `160000,${"2".repeat(40)},vendor/lib`],
      path,
    );
    gitOk(["commit", "--quiet", "--message", "bump"], path);
    const head = gitOk(["rev-parse", "HEAD"], path).trim();
    await takenIn(path);

    expect(
      (await workspace().changesSince(FULL_NAME, sha, head)).map(
        (change) => change.path,
      ),
    ).toEqual(["vendor/lib"]);
  });

  test("leaves out the changes that are not committed", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    writeFileSync(join(path, "README.md"), "changed\n");

    expect(await workspace().changesSince(FULL_NAME, sha, sha)).toEqual([]);
  });

  test("leaves out the commits after the given commit", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    const verified = commitIn(path, { "a.txt": "a\n" }, "feat: add a");
    commitIn(path, { "b.txt": "b\n" }, "feat: add b");
    await takenIn(path);

    expect(await workspace().changesSince(FULL_NAME, sha, verified)).toEqual([
      { status: "A", path: "a.txt", oldMode: "000000", newMode: "100644" },
    ]);
  });
});

// エージェントが worktree の設定だけで書ける、差分の出力を絞る設定を置く。
// `diff.relative` と、worktree の親を指す `core.worktree` で、worktree の下のパスだけが出る。
function plantRelativeDiff(path: string): void {
  gitOk(["config", "extensions.worktreeConfig", "true"], path);
  const file = gitOk(
    ["rev-parse", "--path-format=absolute", "--git-path", "config.worktree"],
    path,
  ).trim();
  writeFileSync(
    file,
    `[core]\n\tbare = false\n\tworktree = ${dirname(path)}\n[diff]\n\trelative = true\n`,
  );
}

describe("changesSince under a worktree config the agent planted", () => {
  // 作業のフォルダの git に問うと、ワークフローの変更が見えない。この試験が、下の試験の前提である。
  test("hides a changed workflow from a plain git diff in the worktree", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    const head = commitIn(
      path,
      { ".github/workflows/ci.yml": "on: push\njobs: {}\n" },
      "chore: workflow",
    );
    plantRelativeDiff(path);

    expect(
      gitOk(["diff", "--raw", "-z", "--no-renames", sha, head, "--"], path),
    ).toBe("");
  });

  test("still lists a changed workflow", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    const head = commitIn(
      path,
      { ".github/workflows/ci.yml": "on: push\njobs: {}\n" },
      "chore: workflow",
    );
    await takenIn(path);
    plantRelativeDiff(path);

    expect(
      (await workspace().changesSince(FULL_NAME, sha, head)).map(
        (change) => change.path,
      ),
    ).toEqual([".github/workflows/ci.yml"]);
  });
});

// 複製の中で、`path` の後の側の blob を、`content` の blob に置き換える ref を作る。
function replaceNewBlob(to: string, path: string, content: string): void {
  const real = gitOk([
    `--git-dir=${cloneDir()}`,
    "rev-parse",
    `${to}:${path}`,
  ]).trim();
  writeFileSync(join(folder, "fake"), content);
  const fake = gitOk([
    `--git-dir=${cloneDir()}`,
    "hash-object",
    "-w",
    join(folder, "fake"),
  ]).trim();
  gitOk([`--git-dir=${cloneDir()}`, "replace", real, fake]);
}

// 着手のコミットと、ワークフローを変えたコミットを、origin に作る。
// ワークフローを変え、実行の権限を付け、リンクを足し、バイナリを足し、サブモジュールを足す。
function commitTreeChanges(): { readonly from: string; readonly to: string } {
  const from = commitToOrigin({
    ".github/workflows/ci.yml": "on: push\njobs: {}\n",
    "run.sh": "echo hi\n",
  });
  writeFileSync(
    join(seed, ".github/workflows/ci.yml"),
    "on: pull_request\njobs: {}\n",
  );
  chmodSync(join(seed, "run.sh"), 0o755);
  symlinkSync("../../run.sh", join(seed, ".github/workflows/link.yml"));
  writeFileSync(join(seed, "logo.bin"), Buffer.from([0, 1, 2, 3]));
  const at = [`--git-dir=${origin}`, `--work-tree=${seed}`];
  gitOk([...at, "add", "--all"]);
  gitOk([
    ...at,
    "update-index",
    "--add",
    "--cacheinfo",
    `160000,${"1".repeat(40)},vendor/lib`,
  ]);
  gitOk([...at, "commit", "--quiet", "--message", "change"]);
  return { from, to: gitOk([...at, "rev-parse", "HEAD"]).trim() };
}

describe("treeDiff", () => {
  test("lists the changes with their modes", async () => {
    const { from, to } = commitTreeChanges();
    await synced();

    const entries = await workspace().treeDiff(FULL_NAME, from, to);

    expect(
      entries.map(({ status, path, oldMode, newMode }) => ({
        status,
        path,
        oldMode,
        newMode,
      })),
    ).toEqual([
      {
        status: "M",
        path: ".github/workflows/ci.yml",
        oldMode: "100644",
        newMode: "100644",
      },
      {
        status: "A",
        path: ".github/workflows/link.yml",
        oldMode: "000000",
        newMode: "120000",
      },
      { status: "A", path: "logo.bin", oldMode: "000000", newMode: "100644" },
      { status: "M", path: "run.sh", oldMode: "100644", newMode: "100755" },
      { status: "A", path: "vendor/lib", oldMode: "000000", newMode: "160000" },
    ]);
  });

  test.each([
    ["a changed line", ".github/workflows/ci.yml", [1, 1]],
    ["only the mode", "run.sh", [0, 0]],
  ])("counts the added and deleted lines (%s)", async (_case, path, counts) => {
    const { from, to } = commitTreeChanges();
    await synced();

    const entries = await workspace().treeDiff(FULL_NAME, from, to);

    const entry = entries.find((candidate) => candidate.path === path);
    expect([entry?.added, entry?.deleted]).toEqual(counts);
  });

  test("leaves the missing side without an object", async () => {
    const { from, to } = commitTreeChanges();
    await synced();

    const entries = await workspace().treeDiff(FULL_NAME, from, to);

    expect(
      entries.find((entry) => entry.path === "logo.bin")?.oldOid,
    ).toBeNull();
  });

  test("leaves the counts unknown for a file with a NUL", async () => {
    const { from, to } = commitTreeChanges();
    await synced();

    const entries = await workspace().treeDiff(FULL_NAME, from, to);

    const entry = entries.find((candidate) => candidate.path === "logo.bin");
    expect([entry?.added, entry?.deleted]).toEqual([null, null]);
  });

  test("lists a submodule change that the clone config hides", async () => {
    const { from, to } = commitTreeChanges();
    await synced();
    gitOk([
      `--git-dir=${cloneDir()}`,
      "config",
      "diff.ignoreSubmodules",
      "all",
    ]);

    const entries = await workspace().treeDiff(FULL_NAME, from, to);

    expect(entries.map((entry) => entry.path)).toContain("vendor/lib");
  });

  test("keeps the order by path against a configured order file", async () => {
    const { from, to } = commitTreeChanges();
    await synced();
    writeFileSync(join(folder, "order"), "vendor/lib\nrun.sh\n");
    gitOk([
      `--git-dir=${cloneDir()}`,
      "config",
      "diff.orderFile",
      join(folder, "order"),
    ]);

    const entries = await workspace().treeDiff(FULL_NAME, from, to);

    expect(entries.map((entry) => entry.path)).toEqual([
      ".github/workflows/ci.yml",
      ".github/workflows/link.yml",
      "logo.bin",
      "run.sh",
      "vendor/lib",
    ]);
  });

  test("counts the real objects through a replace ref", async () => {
    const { from, to } = commitTreeChanges();
    await synced();
    replaceNewBlob(to, ".github/workflows/ci.yml", "on: fake\n");

    const entries = await workspace().treeDiff(FULL_NAME, from, to);

    const entry = entries.find(
      (candidate) => candidate.path === ".github/workflows/ci.yml",
    );
    expect([entry?.added, entry?.deleted]).toEqual([1, 1]);
  });

  test.each(["--all", "feature/afk-1", "abc"])(
    "refuses a start that is not a commit sha (%s)",
    async (value) => {
      const { to } = commitTreeChanges();
      await synced();

      expect(
        await rejection(workspace().treeDiff(FULL_NAME, value, to)),
      ).toMatchObject({ message: `invalid commit sha: ${value}` });
    },
  );

  test.each(["--all", "feature/afk-1", "abc"])(
    "refuses an end that is not a commit sha (%s)",
    async (value) => {
      const { from } = commitTreeChanges();
      await synced();

      expect(
        await rejection(workspace().treeDiff(FULL_NAME, from, value)),
      ).toMatchObject({ message: `invalid commit sha: ${value}` });
    },
  );
});

describe("textDiff", () => {
  test("writes a section for every file of the tree diff", async () => {
    const { from, to } = commitTreeChanges();
    await synced();

    const text = await workspace().textDiff(FULL_NAME, from, to);
    const entries = await workspace().treeDiff(FULL_NAME, from, to);

    expect(
      filesCoveredBy(text, [{ start: 0, end: text.length }]).toSorted(),
    ).toEqual(entries.map((entry) => entry.path).toSorted());
  });

  test("keeps the a/ and b/ prefixes against the clone config", async () => {
    const { from, to } = commitTreeChanges();
    await synced();
    gitOk([`--git-dir=${cloneDir()}`, "config", "diff.noprefix", "true"]);

    const text = await workspace().textDiff(FULL_NAME, from, to);

    expect(text).toContain("+++ b/.github/workflows/ci.yml");
  });

  test("shows the real objects through a replace ref", async () => {
    const { from, to } = commitTreeChanges();
    await synced();
    replaceNewBlob(to, ".github/workflows/ci.yml", "on: fake\n");

    const text = await workspace().textDiff(FULL_NAME, from, to);

    expect(text).toContain("+on: pull_request");
    expect(text).not.toContain("on: fake");
  });

  test("returns nothing between the same commits", async () => {
    const { to } = commitTreeChanges();
    await synced();

    expect(await workspace().textDiff(FULL_NAME, to, to)).toBe("");
  });

  test.each(["--all", "feature/afk-1", "abc"])(
    "refuses a commit that is not a sha (%s)",
    async (value) => {
      const { to } = commitTreeChanges();
      await synced();

      expect(
        await rejection(workspace().textDiff(FULL_NAME, value, to)),
      ).toMatchObject({ message: `invalid commit sha: ${value}` });
    },
  );
});

// CI のファイルの変更の見本。名前に pathspec の記号を持つファイル、ファイルからリンクに変えたもの、空の追加がある。
function commitWorkflowChanges(): {
  readonly from: string;
  readonly to: string;
} {
  const lines = Array.from({ length: 20 }, (_, index) => `step ${index}`);
  const from = commitToOrigin({
    ".github/workflows/long.yml": `${lines.join("\n")}\n`,
    ".github/workflows/we*ird[1].yml": "old\n",
    ".github/workflows/weXird1.yml": "old\n",
  });
  writeFileSync(
    join(seed, ".github/workflows/long.yml"),
    `${lines.join("\n").replace("step 10", "step ten")}\n`,
  );
  writeFileSync(join(seed, ".github/workflows/we*ird[1].yml"), "new\n");
  writeFileSync(join(seed, ".github/workflows/weXird1.yml"), "new\n");
  writeFileSync(join(seed, ".github/workflows/empty.yml"), "");
  writeFileSync(join(seed, ".gitattributes"), "*.yml -diff\n");
  const at = [`--git-dir=${origin}`, `--work-tree=${seed}`];
  gitOk([...at, "add", "--all"]);
  gitOk([...at, "commit", "--quiet", "--message", "change"]);
  return { from, to: gitOk([...at, "rev-parse", "HEAD"]).trim() };
}

describe("fullContextDiff", () => {
  async function diffOf(paths: readonly string[], maxBytes = 10_000) {
    const { from, to } = commitWorkflowChanges();
    await synced();
    return workspace().fullContextDiff(FULL_NAME, from, to, paths, maxBytes);
  }

  const hunksOf = async (paths: readonly string[]) =>
    diffHunks((await diffOf(paths)) ?? "");

  test("writes the whole file around a changed line, despite .gitattributes", async () => {
    const hunks = await hunksOf([".github/workflows/long.yml"]);

    expect(
      hunks.map(({ lines }) => [lines.length, lines[0], lines.at(-1)]),
    ).toEqual([[21, " step 0", " step 19"]]);
  });

  test("takes the paths literally", async () => {
    const hunks = await hunksOf([".github/workflows/we*ird[1].yml"]);

    expect(hunks.map(({ newPath }) => newPath)).toEqual([
      ".github/workflows/we*ird[1].yml",
    ]);
  });

  test("writes no hunk for an added empty file", async () => {
    const text = await diffOf([".github/workflows/empty.yml"]);

    expect([
      text?.includes("new file mode 100644"),
      diffHunks(text ?? "").length,
    ]).toEqual([true, 0]);
  });

  test("returns nothing for no paths, not the diff of every file", async () => {
    expect(await diffOf([])).toBe("");
  });

  test("throws for a commit that the clone does not have", async () => {
    const from = commitToOrigin({ "a.yml": "on: push\n" });
    await synced();

    expect(
      await rejection(
        workspace().fullContextDiff(
          FULL_NAME,
          from,
          "0".repeat(39) + "1",
          ["a.yml"],
          1000,
        ),
      ),
    ).toBeInstanceOf(Error);
  });

  test("gives up when the diff is larger than the limit", async () => {
    expect(await diffOf([".github/workflows/long.yml"], 20)).toBeUndefined();
  });

  test.each(["--all", "feature/afk-1", "abc"])(
    "refuses a commit that is not a sha (%s)",
    async (value) => {
      const { to } = commitTreeChanges();
      await synced();

      expect(
        await rejection(
          workspace().fullContextDiff(FULL_NAME, value, to, ["a.yml"], 1),
        ),
      ).toMatchObject({ message: `invalid commit sha: ${value}` });
    },
  );
});

describe("writeTextDiff", () => {
  test("writes the same text as textDiff into a folder that it makes, and returns it", async () => {
    const { from, to } = commitTreeChanges();
    await synced();
    const file = join(folder, "patches", "sibling-1.patch");

    const returned = await workspace().writeTextDiff(FULL_NAME, from, to, file);

    const text = await workspace().textDiff(FULL_NAME, from, to);
    expect([returned, readFileSync(file, "utf8")]).toEqual([text, text]);
  });

  // 属性で差分から外したコードを、レビューの読み手に隠させないため。
  test("shows a file that the attributes of the repository leave out of diffs", async () => {
    const from = commitToOrigin({ ".gitattributes": "*.ts -diff\n" });
    const to = commitToOrigin({ "a.ts": "one\n" });
    await synced();

    const text = await workspace().writeTextDiff(
      FULL_NAME,
      from,
      to,
      join(folder, "review.patch"),
    );

    expect(text).toContain("+one\n");
  });

  test("shows the hidden characters as marks only in the file", async () => {
    const from = commitToOrigin({ "a.ts": "one\n" });
    const to = commitToOrigin({ "a.ts": "one\u200b\n" });
    await synced();
    const file = join(folder, "sibling-1.patch");

    const returned = await workspace().writeTextDiff(FULL_NAME, from, to, file);

    expect([
      returned.includes("+one\u200b\n"),
      readFileSync(file, "utf8").includes("+one<hidden U+200B>\n"),
    ]).toEqual([true, true]);
  });
});

describe("nameUses", () => {
  test("finds the lines that use a name as a whole word", async () => {
    const commit = commitToOrigin({
      "src/a.ts":
        "isReady();\nisReadyNow();\nconst a = isReady() || isReady();\n",
      "src/my file.ts": "x\nLIMITS\n",
    });
    await synced();

    expect(
      await workspace().nameUses(FULL_NAME, commit, ["isReady", "LIMITS"]),
    ).toEqual([
      { name: "isReady", path: "src/a.ts", line: 1 },
      { name: "isReady", path: "src/a.ts", line: 3 },
      { name: "LIMITS", path: "src/my file.ts", line: 2 },
    ]);
  });

  test("reads a name as it is, not as a pattern", async () => {
    const commit = commitToOrigin({ "a.ts": "xaay\n$store\n" });
    await synced();

    expect(
      await workspace().nameUses(FULL_NAME, commit, ["x.*y", "$store"]),
    ).toEqual([{ name: "$store", path: "a.ts", line: 2 }]);
  });

  test("reads the commit, not the newest state", async () => {
    const first = commitToOrigin({ "a.ts": "isReady\n" });
    commitToOrigin({ "a.ts": "gone\n" });
    await synced();

    expect(
      await workspace().nameUses(FULL_NAME, first, ["isReady"]),
    ).toHaveLength(1);
  });

  test.each([
    ["a name that nothing uses", ["missing"]],
    ["no name", []],
  ])("finds nothing for %s", async (_case, names) => {
    const commit = commitToOrigin({ "a.ts": "isReady\n" });
    await synced();

    expect(await workspace().nameUses(FULL_NAME, commit, names)).toEqual([]);
  });

  test("gives up when far too many lines use the names", async () => {
    const commit = commitToOrigin({ "a.ts": "isReady\n".repeat(600_000) });
    await synced();

    expect(
      await rejection(workspace().nameUses(FULL_NAME, commit, ["isReady"])),
    ).toMatchObject({ message: "git grep could not run or did not finish" });
  });

  test("fails for a commit that the clone does not have", async () => {
    commitToOrigin({ "a.ts": "isReady\n" });
    await synced();

    expect(
      await rejection(
        workspace().nameUses(FULL_NAME, "1".repeat(40), ["isReady"]),
      ),
    ).toBeInstanceOf(Error);
  });

  test("refuses a commit that is not a sha", async () => {
    commitToOrigin({ "a.ts": "isReady\n" });
    await synced();

    expect(
      await rejection(workspace().nameUses(FULL_NAME, "--all", ["isReady"])),
    ).toMatchObject({ message: "invalid commit sha: --all" });
  });
});

describe("listSymlinks", () => {
  test("lists the symbolic links of the commit, also at a nested path", async () => {
    const { to } = commitTreeChanges();
    await synced();

    expect(await workspace().listSymlinks(FULL_NAME, to)).toEqual([
      { path: ".github/workflows/link.yml" },
    ]);
  });

  test.each(["--all", "feature/afk-1", "abc"])(
    "refuses a value that is not a commit sha (%s)",
    async (value) => {
      commitTreeChanges();
      await synced();

      expect(
        await rejection(workspace().listSymlinks(FULL_NAME, value)),
      ).toMatchObject({ message: `invalid commit sha: ${value}` });
    },
  );
});

describe("listSymlinks (none)", () => {
  test("returns no link for a commit without one", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    await synced();

    expect(await workspace().listSymlinks(FULL_NAME, sha)).toEqual([]);
  });
});

describe("readBlob", () => {
  // 差分から、パスの後の側のオブジェクトを引く。
  async function newOidOf(path: string): Promise<string> {
    const { from, to } = commitTreeChanges();
    await synced();
    const entries = await workspace().treeDiff(FULL_NAME, from, to);
    const oid = entries.find((entry) => entry.path === path)?.newOid;
    if (oid == null) throw new Error(`no object for ${path}`);
    return oid;
  }

  test("reads a text file", async () => {
    const oid = await newOidOf(".github/workflows/ci.yml");

    expect(await workspace().readBlob(FULL_NAME, oid, 1024)).toEqual({
      kind: "text",
      text: "on: pull_request\njobs: {}\n",
    });
  });

  test("tells a file with a NUL as binary", async () => {
    const oid = await newOidOf("logo.bin");

    expect(await workspace().readBlob(FULL_NAME, oid, 1024)).toEqual({
      kind: "binary",
    });
  });

  test("reads the real object through a replace ref", async () => {
    const oid = await newOidOf(".github/workflows/ci.yml");
    writeFileSync(join(folder, "fake"), "on: fake\n");
    const fake = gitOk([
      `--git-dir=${cloneDir()}`,
      "hash-object",
      "-w",
      join(folder, "fake"),
    ]).trim();
    gitOk([`--git-dir=${cloneDir()}`, "replace", oid, fake]);

    expect(await workspace().readBlob(FULL_NAME, oid, 1024)).toEqual({
      kind: "text",
      text: "on: pull_request\njobs: {}\n",
    });
  });

  test("does not read a file over the limit", async () => {
    const oid = await newOidOf(".github/workflows/ci.yml");

    expect(await workspace().readBlob(FULL_NAME, oid, 4)).toEqual({
      kind: "too_large",
    });
  });

  // 中身を、複製のオブジェクトに直に置く。
  async function storedOidOf(text: string): Promise<string> {
    commitTreeChanges();
    await synced();
    writeFileSync(join(folder, "stored"), text);
    return gitOk([
      `--git-dir=${cloneDir()}`,
      "hash-object",
      "-w",
      join(folder, "stored"),
    ]).trim();
  }

  test.each([
    ["drops the byte order mark", undefined, "on: push\n"],
    [
      "keeps the byte order mark on request",
      { keepBom: true },
      "\ufeffon: push\n",
    ],
  ])("%s", async (_case, options, text) => {
    const oid = await storedOidOf("\ufeffon: push\n");

    expect(await workspace().readBlob(FULL_NAME, oid, 1024, options)).toEqual({
      kind: "text",
      text,
    });
  });

  test.each([
    ["a text without a line feed at its end", "on: push"],
    ["an empty text", ""],
  ])("reads %s as it is with the byte order mark", async (_case, text) => {
    const oid = await storedOidOf(text);

    expect(
      await workspace().readBlob(FULL_NAME, oid, 1024, { keepBom: true }),
    ).toEqual({ kind: "text", text });
  });

  test("refuses an object that is not a file", async () => {
    const { to } = commitTreeChanges();
    await synced();
    const tree = gitOk([
      `--git-dir=${cloneDir()}`,
      "rev-parse",
      `${to}^{tree}`,
    ]).trim();

    await expect(
      workspace().readBlob(FULL_NAME, tree, 1024, { keepBom: true }),
    ).rejects.toThrow("not a blob");
  });
});

describe("readTreeFile", () => {
  // 設定のファイルを、いろいろな種類で置いたコミットを、origin に作る。
  // 普通のファイル、シンボリックリンク、サブモジュール、フォルダ、バイナリ、大きいファイル。
  function commitConfigFiles(): string {
    commitToOrigin({
      ".npmrc": "registry=https://npm.example/\n",
      "app/bunfig.toml": "[install]\n",
      "bin/.npmrc": Buffer.from([0, 1, 2]).toString("latin1"),
      "big/.npmrc": "x".repeat(2_000),
      "dir/.npmrc/inner": "inner\n",
      "jp/.npmrc": "# あいう\n",
    });
    symlinkSync("../.npmrc", join(seed, "app/.npmrc"));
    const at = [`--git-dir=${origin}`, `--work-tree=${seed}`];
    gitOk([...at, "add", "--all"]);
    gitOk([
      ...at,
      "update-index",
      "--add",
      "--cacheinfo",
      `160000,${"1".repeat(40)},sub/.npmrc`,
    ]);
    gitOk([...at, "commit", "--quiet", "--message", "config files"]);
    return gitOk([...at, "rev-parse", "HEAD"]).trim();
  }

  async function read(path: string, maxBytes = 1_000) {
    const sha = commitConfigFiles();
    await synced();
    return workspace().readTreeFile(FULL_NAME, sha, path, maxBytes);
  }

  test("reads a regular file", async () => {
    expect(await read(".npmrc")).toEqual({
      kind: "text",
      text: "registry=https://npm.example/\n",
    });
  });

  test("reads a regular file in a folder", async () => {
    expect(await read("app/bunfig.toml")).toEqual({
      kind: "text",
      text: "[install]\n",
    });
  });

  test("does not read the target of a symbolic link", async () => {
    expect(await read("app/.npmrc")).toEqual({ kind: "not_regular" });
  });

  test("does not read a submodule", async () => {
    expect(await read("sub/.npmrc")).toEqual({ kind: "not_regular" });
  });

  test("does not read a folder", async () => {
    expect(await read("dir/.npmrc")).toEqual({ kind: "not_regular" });
  });

  test("says that a missing file is absent", async () => {
    expect(await read("none/.npmrc")).toEqual({ kind: "absent" });
  });

  test("does not take a longer name for the path", async () => {
    expect(await read(".npm")).toEqual({ kind: "absent" });
  });

  test("tells a file with a NUL as binary", async () => {
    expect(await read("bin/.npmrc")).toEqual({ kind: "binary" });
  });

  test("does not read a file over the limit", async () => {
    expect(await read("big/.npmrc")).toEqual({ kind: "too_large" });
  });

  test("checks the size in bytes, not in characters", async () => {
    // 「# あいう\n」は、7文字で、13バイト。
    expect(await read("jp/.npmrc", 10)).toEqual({ kind: "too_large" });
  });

  test("reads a file that is exactly at the limit", async () => {
    expect((await read("jp/.npmrc", 13)).kind).toBe("text");
  });

  test("throws when git cannot read the commit, instead of saying absent", async () => {
    commitConfigFiles();
    await synced();

    expect(
      await rejection(
        workspace().readTreeFile(FULL_NAME, "f".repeat(40), ".npmrc", 1_000),
      ),
    ).toBeInstanceOf(Error);
  });

  test.each(["--all", "feature/afk-1", "abc"])(
    "refuses a value that is not a commit sha (%s)",
    async (value) => {
      commitConfigFiles();
      await synced();

      expect(
        await rejection(
          workspace().readTreeFile(FULL_NAME, value, ".npmrc", 1_000),
        ),
      ).toMatchObject({ message: `invalid commit sha: ${value}` });
    },
  );

  test("reads the real object through a replace ref", async () => {
    const sha = commitConfigFiles();
    await synced();
    const oid = gitOk([
      `--git-dir=${cloneDir()}`,
      "rev-parse",
      `${sha}:.npmrc`,
    ]).trim();
    writeFileSync(join(folder, "fake"), "registry=https://fake.example/\n");
    const fake = gitOk([
      `--git-dir=${cloneDir()}`,
      "hash-object",
      "-w",
      join(folder, "fake"),
    ]).trim();
    gitOk([`--git-dir=${cloneDir()}`, "replace", oid, fake]);

    expect(
      await workspace().readTreeFile(FULL_NAME, sha, ".npmrc", 1_000),
    ).toEqual({ kind: "text", text: "registry=https://npm.example/\n" });
  });
});

describe("blobSizes", () => {
  // 差分から、パスの後の側のオブジェクトを引く。
  async function newOidOf(path: string): Promise<string> {
    const { from, to } = commitTreeChanges();
    await synced();
    const entries = await workspace().treeDiff(FULL_NAME, from, to);
    const oid = entries.find((entry) => entry.path === path)?.newOid;
    if (oid == null) throw new Error(`no object for ${path}`);
    return oid;
  }

  test("reads the sizes of the blobs", async () => {
    const oid = await newOidOf(".github/workflows/ci.yml");

    expect(await workspace().blobSizes(FULL_NAME, [oid])).toEqual(
      new Map([[oid, "on: pull_request\njobs: {}\n".length]]),
    );
  });

  test("reads nothing for no blob", async () => {
    expect(await workspace().blobSizes(FULL_NAME, [])).toEqual(new Map());
  });

  test("fails for an object that is not in the clone", async () => {
    await newOidOf(".github/workflows/ci.yml");

    const error = await workspace()
      .blobSizes(FULL_NAME, ["1".repeat(40)])
      .then(
        () => undefined,
        (reason: unknown) => reason,
      );

    expect(error).toBeInstanceOf(Error);
  });
});
