import { beforeEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import {
  commitIn,
  commitToOrigin,
  failing,
  folder,
  FULL_NAME,
  gitOk,
  home,
  rejection,
  useScratch,
  workspace,
  worktreeAt,
  wrappedGitEnv,
} from "@/server/infrastructure/git/git-workspace.test-support";

// 作業のコマンドは、VM の中からも、作業ごとの複製の設定を書ける。ファクトリーの git は、VM の外で動く。
// 設定に仕込んだコマンドが、ファクトリーの git から動かないことを確かめる。

useScratch();

const BRANCH = "feature/afk-1";

let base: string;
let path: string;
let workClone: string;
let record: string;
let mark: string;

beforeEach(async () => {
  base = commitToOrigin({ "a.txt": "a\n", "b.txt": "b\n" });
  path = await worktreeAt(base);
  workClone = join(dirname(path), "clone.git");
  record = join(workClone, "worktrees", "worktree");
  mark = join(folder, "ran");
  writeFileSync(join(path, ".gitattributes"), "* filter=x diff=x\n");
  // 大きさが同じで、時刻だけが違うファイルでは、git は中身を読み、フィルタを通す。
  writeFileSync(join(path, "a.txt"), "x\n");
  utimesSync(join(path, "b.txt"), 1, 1);
});

const planted = () =>
  [
    `[filter "x"]\n\tclean = touch ${mark} && cat\n\tsmudge = touch ${mark} && cat`,
    `[diff]\n\texternal = touch ${mark}`,
    `[diff "x"]\n\ttextconv = touch ${mark}; cat\n\tcommand = touch ${mark}`,
    `[core]\n\tfsmonitor = touch ${mark}\n`,
  ].join("\n");

// 仕込む場所。どれも、作業のコマンドが書ける。
const PLACES: readonly (readonly [string, () => void])[] = [
  [
    "the clone",
    () => appendFileSync(join(workClone, "config"), `\n${planted()}`),
  ],
  [
    "the worktree alone",
    () => {
      appendFileSync(
        join(workClone, "config"),
        "\n[extensions]\n\tworktreeConfig = true\n",
      );
      writeFileSync(
        join(record, "config.worktree"),
        `${planted()}\tbare = false\n`,
      );
    },
  ],
  [
    "another repository that the worktree points to",
    () => {
      const other = join(dirname(path), "other.git");
      gitOk(["clone", "--quiet", "--bare", workClone, other]);
      appendFileSync(join(other, "config"), `\n${planted()}`);
      writeFileSync(join(record, "commondir"), `${other}\n`);
    },
  ],
];

const STEPS: readonly (readonly [string, () => Promise<unknown>])[] = [
  ["isClean", () => workspace().isClean(path)],
  ["changedPaths", () => workspace().changedPaths(path)],
  ["isIgnored", () => workspace().isIgnored(path, "a.txt")],
  ["currentBranch", () => workspace().currentBranch(path)],
  ["branchHead", () => workspace().branchHead(FULL_NAME, path, BRANCH)],
  [
    "writePatch",
    () => workspace().writePatch(path, base, join(folder, "changes.patch")),
  ],
  [
    "restoreWorktree",
    () => workspace().restoreWorktree(FULL_NAME, path, BRANCH, base),
  ],
];

describe.each(PLACES)("a command in the settings of %s", (_place, plant) => {
  beforeEach(plant);

  // 下の試験の前提。仕込みは、作業のフォルダでふつうに動かす git では、動く。
  test("is run by a git of the worktree", () => {
    gitOk(["add", "--all"], path);

    expect(existsSync(mark)).toBe(true);
  });

  test.each(STEPS)("is not run by %s", async (_name, step) => {
    await step();

    expect(existsSync(mark)).toBe(false);
  });
});

// 足りないオブジェクトを取りに行く相手(promisor の remote)を、設定に書く。
// ないコミットを指す参照を解決するだけで、取りに行くコマンドが動く。
describe.each<[string, () => string]>([
  ["uploadpack", () => `url = ${workClone}\n\tuploadpack = ${mark}.sh`],
  ["an ext URL", () => `url = "ext::${mark}.sh"`],
  ["an ssh command", () => `url = ssh://host/x`],
])("a command that fetches what is missing (%s)", (_what, remote) => {
  beforeEach(() => {
    writeFileSync(`${mark}.sh`, `#!/bin/sh\ntouch ${mark}\n`, { mode: 0o755 });
    appendFileSync(
      join(workClone, "config"),
      [
        "\n[core]\n\trepositoryformatversion = 1",
        `\tsshCommand = ${mark}.sh`,
        '[extensions]\n\tpartialClone = evil\n[protocol "ext"]\n\tallow = always',
        `[remote "evil"]\n\tpromisor = true\n\t${remote()}\n`,
      ].join("\n"),
    );
    writeFileSync(
      join(workClone, "refs", "heads", BRANCH),
      `${"1".repeat(40)}\n`,
    );
  });

  test("is run by a git of the worktree", () => {
    expect(() =>
      gitOk(["rev-parse", "--verify", "HEAD^{commit}"], path),
    ).toThrow();
    expect(existsSync(mark)).toBe(true);
  });

  test.each(STEPS)("is not run by %s", async (_name, step) => {
    await rejection(step());

    expect(existsSync(mark)).toBe(false);
  });
});

// 名前付きパイプは、書く相手が来るまで、読む側を待たせる。サーバーの全体が止まる。
describe.each([
  ["HEAD", () => join(record, "HEAD")],
  ["index", () => join(record, "index")],
  ["exclude", () => join(workClone, "info", "exclude")],
  ["packed-refs", () => join(workClone, "packed-refs")],
])("a pipe in place of %s", (_what, fileOf) => {
  beforeEach(() => {
    rmSync(fileOf(), { force: true });
    Bun.spawnSync(["mkfifo", fileOf()]);
  });

  test.each(STEPS)("does not hold %s", async (_name, step) => {
    const ended = rejection(step()).then(() => "ended");

    expect(
      await Promise.race([ended, Bun.sleep(4000).then(() => "held")]),
    ).toBe("ended");
  });
});

describe("restoreWorktree", () => {
  const restore = () =>
    workspace().restoreWorktree(FULL_NAME, path, BRANCH, base);
  const status = () => gitOk(["status", "--porcelain", "--branch"], path);

  test("leaves a worktree that git finds clean", async () => {
    commitIn(path, { "c.txt": "c\n" }, "feat: add c");

    await restore();

    expect([status(), gitOk(["rev-parse", "HEAD"], path).trim()]).toEqual([
      `## ${BRANCH}\n`,
      base,
    ]);
  });

  test("ends a merge that was not finished", async () => {
    gitOk(["add", "--all"], path);
    gitOk(["commit", "--quiet", "--message", "feat: ours"], path);
    gitOk(["checkout", "--quiet", "-B", "theirs", base], path);
    commitIn(path, { "a.txt": "theirs\n" }, "feat: theirs");
    gitOk(["checkout", "--quiet", BRANCH], path);
    // 衝突して、途中で止まる。
    expect(() => gitOk(["merge", "--quiet", "theirs"], path)).toThrow();
    const before = existsSync(join(record, "MERGE_HEAD"));

    await restore();

    expect([before, existsSync(join(record, "MERGE_HEAD")), status()]).toEqual([
      true,
      false,
      `## ${BRANCH}\n`,
    ]);
  });

  // Git LFS は、足りないファイルを origin から取る。
  test("tells a filter of the user where origin is", async () => {
    const seen = join(folder, "seen");
    writeFileSync(
      join(home, ".gitconfig"),
      `[filter "x"]\n\tclean = cat\n\tsmudge = git config remote.origin.url > ${seen} && cat\n`,
    );
    const sha = commitToOrigin({
      ".gitattributes": "* filter=x\n",
      "a.txt": "b\n",
    });
    await workspace().sync(FULL_NAME);

    await workspace().restoreWorktree(FULL_NAME, path, BRANCH, sha);

    expect(readFileSync(seen, "utf8").trim()).toBe(
      gitOk(["config", "remote.origin.url"], path).trim(),
    );
  });

  // 書き直しの途中でサーバーが止まるか、作業のコマンドが壊した後である。
  test.each([
    ["is gone", () => rmSync(join(record, "HEAD"))],
    ["is broken", () => writeFileSync(join(record, "HEAD"), "x\n")],
  ])("repairs a worktree whose HEAD %s", async (_what, breakHead) => {
    breakHead();

    await restore();

    expect(status()).toBe(`## ${BRANCH}\n`);
  });

  test("points a worktree back to its own clone", async () => {
    const other = join(folder, "other");
    gitOk(["clone", "--quiet", workClone, other]);
    const before = readFileSync(join(other, ".git", "HEAD"), "utf8");
    rmSync(join(path, ".git"));
    mkdirSync(join(path, ".git"));
    writeFileSync(join(record, "commondir"), `${join(other, ".git")}\n`);

    await restore();

    expect([
      gitOk(
        ["rev-parse", "--path-format=absolute", "--git-common-dir"],
        path,
      ).trim(),
      readFileSync(join(other, ".git", "HEAD"), "utf8"),
    ]).toEqual([realpathSync(workClone), before]);
  });
});

// 索引を分ける設定では、索引の残りが、別のファイルにある。
describe("a split index", () => {
  const status = () => gitOk(["status", "--porcelain"], path);

  test("is read", async () => {
    gitOk(["add", "--all"], path);
    gitOk(["update-index", "--split-index"], path);
    gitOk(["commit", "--quiet", "--message", "feat: change"], path);

    expect(await workspace().isClean(path)).toBe(true);
  });

  test.each([
    [
      "the worktree has one",
      () => gitOk(["update-index", "--split-index"], path),
    ],
    [
      "the user asks for one",
      () =>
        writeFileSync(
          join(home, ".gitconfig"),
          "[core]\n\tsplitIndex = true\n",
        ),
    ],
  ])("is written as a whole when %s", async (_when, arrange) => {
    arrange();

    await workspace().restoreWorktree(FULL_NAME, path, BRANCH, base);

    expect(status()).toBe("");
  });
});

describe("isClean", () => {
  beforeEach(() => {
    gitOk(["add", "--all"], path);
    gitOk(["commit", "--quiet", "--message", "feat: change"], path);
  });

  test("leaves out what the clone excludes", async () => {
    writeFileSync(join(workClone, "info", "exclude"), "new.txt\n");
    writeFileSync(join(path, "new.txt"), "new\n");

    expect(await workspace().isClean(path)).toBe(true);
  });

  // git は、索引と同じ時刻に変わったファイルを疑って、中身を読み直す。索引の写しの時刻が進むと、読み直さない。
  test("sees a change of the same size in the second of the commit", async () => {
    await Bun.sleep(1000 - (Date.now() % 1000));
    writeFileSync(join(path, "a.txt"), "1\n");
    gitOk(["commit", "--quiet", "--all", "--message", "feat: one"], path);
    writeFileSync(join(path, "a.txt"), "2\n");
    await Bun.sleep(1100);

    expect([
      await workspace().isClean(path),
      await workspace().changedPaths(path),
    ]).toEqual([false, ["a.txt"]]);
  });

  test("sees a change that is only staged", async () => {
    writeFileSync(join(path, "a.txt"), "staged\n");
    gitOk(["add", "a.txt"], path);

    expect(await workspace().isClean(path)).toBe(false);
  });

  test("sees the files of a branch that has no commit", async () => {
    gitOk(["checkout", "--quiet", "--orphan", "empty"], path);

    expect(await workspace().isClean(path)).toBe(false);
  });

  test("sees no change on a commit that is on no branch", async () => {
    gitOk(["checkout", "--quiet", "--detach"], path);

    expect(await workspace().isClean(path)).toBe(true);
  });

  test("throws when git cannot make a repository for it", async () => {
    const env = wrappedGitEnv(failing("init"));

    expect(await rejection(workspace({ env }).isClean(path))).toMatchObject({
      message: expect.stringContaining("fake failure"),
    });
  });

  test("does not depend on the settings of the clone", async () => {
    writeFileSync(join(workClone, "config"), "[");

    expect(await workspace().isClean(path)).toBe(true);
  });

  test("does not change the index of the worktree", async () => {
    const before = readFileSync(join(record, "index"));
    utimesSync(join(path, "b.txt"), 2, 2);

    await workspace().isClean(path);

    expect(readFileSync(join(record, "index")).equals(before)).toBe(true);
  });
});
