import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { refusalOf } from "@/cli/service/rejection.test-support";
import { runTool } from "@/cli/service/tool-process";
import {
  advanceTo,
  commitOfTag,
  createGit,
  fetchRelease,
  type Git,
  hasAddedFiles,
  isAncestor,
  isClean,
  listTags,
  readHead,
  readOriginUrl,
  rewindTo,
} from "@/cli/service/update-git";

// 本物の git を、一時フォルダの小さなリポジトリで動かす。ネットワークにも、利用者の設定にも触れない。
// origin は、同じ一時フォルダの下の、素のリポジトリである。

const PATH = process.env["PATH"] ?? "";
const folders: string[] = [];

afterEach(async () => {
  await Promise.all(
    folders
      .splice(0)
      .map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

function env(home: string): Record<string, string> {
  return {
    PATH,
    HOME: home,
    // 標準エラーの文を、訳させない(`afktory update` が git に渡す環境と同じ)。
    LC_ALL: "C",
    // 一時フォルダの上に、ほかのプロセスのリポジトリがあっても、「リポジトリでないフォルダ」を、そのリポジトリの中と見なさせない。
    GIT_CEILING_DIRECTORIES: dirname(home),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    // コミットの後に、git が裏で始める片付けを止める。終わる前に複製すると、消えたファイルを写せずに失敗する。
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: "gc.auto",
    GIT_CONFIG_VALUE_0: "0",
    GIT_CONFIG_KEY_1: "maintenance.auto",
    GIT_CONFIG_VALUE_1: "false",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
}

// 作業の場所で、git を動かす。失敗したら、投げる。
function sync(cwd: string, home: string, ...args: string[]): string {
  const result = Bun.spawnSync(["git", ...args], { cwd, env: env(home) });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}

// 認証に使う gh。取る先は手元のフォルダなので、実際には動かない。
const GH = "/nonexistent/gh";

// origin の URL を読んで、そこから取る。
async function fetchNow(git: Git): Promise<void> {
  await fetchRelease(git, "/clone", {
    url: await readOriginUrl(git),
    gh: GH,
    sleep: Bun.sleep,
  });
}

async function gitPath(): Promise<string> {
  const found = Bun.which("git");
  if (found === null) throw new Error("git is required for this test");
  return found;
}

// origin と、そのクローンを作る。origin の main に、v1.0.0 のコミットがある。
async function repositories() {
  const home = await mkdtemp(join(tmpdir(), "afktory-update-git-"));
  folders.push(home);
  const origin = join(home, "origin.git");
  const work = join(home, "work");
  const clone = join(home, "clone");
  sync(
    home,
    home,
    "init",
    "--quiet",
    "--bare",
    "--initial-branch=main",
    origin,
  );
  sync(home, home, "clone", "--quiet", origin, work);
  sync(work, home, "checkout", "--quiet", "-b", "main");
  sync(work, home, "commit", "--quiet", "--allow-empty", "-m", "first");
  sync(work, home, "tag", "v1.0.0");
  sync(work, home, "push", "--quiet", "origin", "main", "--tags");
  sync(home, home, "clone", "--quiet", origin, clone);
  const git: Git = createGit(runTool, await gitPath(), clone, env(home));
  // origin に、リリースを足す。
  const release = (tag: string): string => {
    sync(work, home, "commit", "--quiet", "--allow-empty", "-m", tag);
    sync(work, home, "tag", tag);
    sync(work, home, "push", "--quiet", "origin", "main", "--tags");
    return sync(work, home, "rev-parse", "HEAD");
  };
  return { home, origin, work, clone, git, release };
}

describe("fetchRelease", () => {
  test("brings the new tags", async () => {
    const { git, release } = await repositories();
    release("v1.1.0");

    await fetchNow(git);

    expect(await listTags(git)).toEqual(["v1.0.0", "v1.1.0"]);
  });

  test("brings origin/main without moving the branch", async () => {
    const { git, release, clone, home } = await repositories();
    const tip = release("v1.1.0");

    await fetchNow(git);

    expect([
      sync(clone, home, "rev-parse", "refs/remotes/origin/main"),
      await commitOfTag(git, "v1.0.0"),
    ]).toEqual([tip, sync(clone, home, "rev-parse", "HEAD")]);
  });

  test("updates origin/main even when the fetch settings of the clone are narrowed", async () => {
    const { git, release, clone, home } = await repositories();
    sync(
      clone,
      home,
      "config",
      "remote.origin.fetch",
      "+refs/heads/other:refs/remotes/origin/other",
    );
    const tip = release("v1.1.0");

    await fetchNow(git);

    expect(sync(clone, home, "rev-parse", "refs/remotes/origin/main")).toBe(
      tip,
    );
  });

  test("refuses when the source cannot be reached", async () => {
    const { git, origin } = await repositories();
    await rm(origin, { recursive: true, force: true });

    expect((await refusalOf(fetchNow(git))).hint).toContain(
      `fetch --tags ${origin} +refs/heads/main:refs/remotes/origin/main`,
    );
  });

  test("does not write the settings of the user or of the clone", async () => {
    const { git, release, clone } = await repositories();
    release("v1.1.0");
    const before = await readFile(join(clone, ".git", "config"), "utf8");

    await fetchNow(git);

    expect(await readFile(join(clone, ".git", "config"), "utf8")).toBe(before);
  });

  test("waits for a git that holds the lock of the ref for a moment", async () => {
    const { git, release, clone, home } = await repositories();
    const tip = release("v1.1.0");
    const lock = join(clone, ".git", "refs", "remotes", "origin", "main.lock");
    await writeFile(lock, "");
    setTimeout(() => void rm(lock, { force: true }), 300);

    await fetchNow(git);

    expect(sync(clone, home, "rev-parse", "refs/remotes/origin/main")).toBe(
      tip,
    );
  });

  test("keeps the https url when the user rewrites https://github.com/ to ssh", async () => {
    const { home } = await repositories();
    const config = join(home, "rewrite.gitconfig");
    await writeFile(
      config,
      '[url "git@github.com:"]\n\tinsteadOf = https://github.com/\n',
    );
    const url = "https://github.com/example-owner/example-repo.git";
    const calls: (readonly string[])[] = [];
    await fetchRelease(
      async (args) => {
        calls.push(args);
        return { code: 0, stdout: "" };
      },
      "/clone",
      { url, gh: GH, sleep: Bun.sleep },
    );
    const settings = (calls[0] ?? []).slice(
      0,
      (calls[0] ?? []).indexOf("fetch"),
    );
    const resolve = (...flags: string[]) =>
      Bun.spawnSync(["git", ...flags, "ls-remote", "--get-url", url], {
        cwd: home,
        env: { ...env(home), GIT_CONFIG_GLOBAL: config },
      })
        .stdout.toString()
        .trim();

    // 設定を付けないと、利用者の書き換えが効く。付けると、HTTPS のまま取る。
    expect([resolve(), resolve(...settings)]).toEqual([
      "git@github.com:example-owner/example-repo.git",
      url,
    ]);
  });

  test("lets two fetches of the same clone both succeed", async () => {
    const { git, release } = await repositories();
    const outcomes: boolean[] = [];
    for (const tag of ["v1.1.0", "v1.2.0", "v1.3.0"]) {
      release(tag);
      const results = await Promise.allSettled([fetchNow(git), fetchNow(git)]);
      outcomes.push(results.every((result) => result.status === "fulfilled"));
    }

    expect(outcomes).toEqual([true, true, true]);
  }, 20_000);
});

describe("reading the checkout", () => {
  test("reads the url of origin", async () => {
    const { git, origin } = await repositories();

    expect(await readOriginUrl(git)).toBe(origin);
  });

  test("refuses when there is no origin", async () => {
    const { git, clone, home } = await repositories();
    sync(clone, home, "remote", "remove", "origin");

    expect((await refusalOf(readOriginUrl(git))).message).toBe(
      "origin の URL を読めませんでした。",
    );
  });

  test("reads the commit that a tag points at", async () => {
    const { git, clone, home } = await repositories();

    expect(await commitOfTag(git, "v1.0.0")).toBe(
      sync(clone, home, "rev-parse", "HEAD"),
    );
  });

  test("returns undefined for a tag that does not exist", async () => {
    const { git } = await repositories();

    expect(await commitOfTag(git, "v9.9.9")).toBeUndefined();
  });

  test("reads the head on a branch, with the tag that points at it", async () => {
    const { git, clone, home } = await repositories();

    expect(await readHead(git)).toEqual({
      commit: sync(clone, home, "rev-parse", "HEAD"),
      tag: "v1.0.0",
      branch: "main",
    });
  });

  test("reads a detached head without a branch", async () => {
    const { git, clone, home } = await repositories();
    sync(clone, home, "checkout", "--quiet", "--detach");

    expect((await readHead(git)).branch).toBeUndefined();
  });

  test("reads a head without a release tag", async () => {
    const { git, clone, home } = await repositories();
    sync(clone, home, "commit", "--quiet", "--allow-empty", "-m", "local");

    expect((await readHead(git)).tag).toBeUndefined();
  });

  test("refuses to read a folder that is not a repository", async () => {
    const { home } = await repositories();
    const git = createGit(runTool, await gitPath(), home, env(home));

    expect((await refusalOf(readHead(git))).message).toBe(
      "チェックアウトの HEAD を読めませんでした。",
    );
  });

  test("refuses to list the tags of a folder that is not a repository", async () => {
    const { home } = await repositories();
    const git = createGit(runTool, await gitPath(), home, env(home));

    expect((await refusalOf(listTags(git))).message).toBe(
      "タグの一覧を読めませんでした。",
    );
  });

  test("tells a clean work tree from a dirty one", async () => {
    const { git, clone } = await repositories();
    const clean = await isClean(git);
    await writeFile(join(clone, "new.txt"), "x");

    expect([clean, await isClean(git)]).toEqual([true, false]);
  });

  test("refuses to read the state of a folder that is not a repository", async () => {
    const { home } = await repositories();
    const git = createGit(runTool, await gitPath(), home, env(home));

    expect((await refusalOf(isClean(git))).message).toBe(
      "チェックアウトの状態を読めませんでした。",
    );
  });
});

describe("isAncestor", () => {
  test("is true for an older commit", async () => {
    const { git, release } = await repositories();
    release("v1.1.0");
    await fetchNow(git);

    expect(
      await isAncestor(
        git,
        (await commitOfTag(git, "v1.0.0")) ?? "",
        "refs/remotes/origin/main",
      ),
    ).toBe(true);
  });

  test("is true for the same commit", async () => {
    const { git } = await repositories();
    const commit = (await commitOfTag(git, "v1.0.0")) ?? "";

    expect(await isAncestor(git, commit, commit)).toBe(true);
  });

  test("is false for a newer commit", async () => {
    const { git, release } = await repositories();
    release("v1.1.0");
    await fetchNow(git);

    expect(
      await isAncestor(
        git,
        (await commitOfTag(git, "v1.1.0")) ?? "",
        (await commitOfTag(git, "v1.0.0")) ?? "",
      ),
    ).toBe(false);
  });

  test("refuses when git cannot tell", async () => {
    const { git } = await repositories();

    expect(
      (await refusalOf(isAncestor(git, "0".repeat(40), "HEAD"))).message,
    ).toBe("コミットの前後を調べられませんでした。");
  });
});

describe("moving the checkout", () => {
  test("fast-forwards a branch to the commit", async () => {
    const { git, release, clone, home } = await repositories();
    const tip = release("v1.1.0");
    await fetchNow(git);

    await advanceTo(git, await readHead(git), tip);

    expect(sync(clone, home, "rev-parse", "HEAD")).toBe(tip);
  });

  test("keeps the branch when it fast-forwards", async () => {
    const { git, release, clone, home } = await repositories();
    const tip = release("v1.1.0");
    await fetchNow(git);

    await advanceTo(git, await readHead(git), tip);

    expect(sync(clone, home, "symbolic-ref", "--short", "HEAD")).toBe("main");
  });

  test("keeps a detached head detached", async () => {
    const { git, release, clone, home } = await repositories();
    const tip = release("v1.1.0");
    await fetchNow(git);
    sync(clone, home, "checkout", "--quiet", "--detach");

    await advanceTo(git, await readHead(git), tip);

    expect([
      sync(clone, home, "rev-parse", "HEAD"),
      Bun.spawnSync(["git", "symbolic-ref", "-q", "HEAD"], {
        cwd: clone,
        env: env(home),
      }).exitCode,
    ]).toEqual([tip, 1]);
  });

  test("refuses to merge when the branch has diverged", async () => {
    const { git, release, clone, home } = await repositories();
    const tip = release("v1.1.0");
    await fetchNow(git);
    sync(clone, home, "commit", "--quiet", "--allow-empty", "-m", "local");

    expect(
      (await refusalOf(advanceTo(git, await readHead(git), tip))).message,
    ).toBe("チェックアウトを新しいバージョンに進められませんでした。");
  });

  test("goes back on a branch", async () => {
    const { git, release, clone, home } = await repositories();
    const before = await readHead(git);
    const tip = release("v1.1.0");
    await fetchNow(git);
    await advanceTo(git, before, tip);

    await rewindTo(git, before);

    expect(sync(clone, home, "rev-parse", "HEAD")).toBe(before.commit);
  });

  test("keeps Ctrl-C away from every git command of going back", async () => {
    const commit = "a".repeat(40);
    const groups: (boolean | undefined)[] = [];
    const git: Git = async (args, options) => {
      groups.push(options?.killGroup);
      return { code: 0, stdout: args[0] === "rev-parse" ? `${commit}\n` : "" };
    };

    await rewindTo(git, { commit, tag: undefined, branch: "main" });

    expect(groups).toEqual([true, true, true]);
  });

  test("refuses when it goes back but the work tree is not clean", async () => {
    const { git, release, clone } = await repositories();
    const before = await readHead(git);
    const tip = release("v1.1.0");
    await fetchNow(git);
    await advanceTo(git, before, tip);
    await writeFile(join(clone, "scratch.txt"), "x");

    expect((await refusalOf(rewindTo(git, before))).message).toBe(
      "チェックアウトを元のバージョンに戻した後の状態が、元と違います。",
    );
  });

  test("goes back to a detached head", async () => {
    const { git, release, clone, home } = await repositories();
    sync(clone, home, "checkout", "--quiet", "--detach");
    const before = await readHead(git);
    const tip = release("v1.1.0");
    await fetchNow(git);
    await advanceTo(git, before, tip);

    await rewindTo(git, before);

    expect(sync(clone, home, "rev-parse", "HEAD")).toBe(before.commit);
  });

  test("refuses to go back to a commit that does not exist", async () => {
    const { git } = await repositories();

    expect(
      (
        await refusalOf(
          rewindTo(git, {
            commit: "0".repeat(40),
            tag: undefined,
            branch: "main",
          }),
        )
      ).message,
    ).toBe("チェックアウトを元のバージョンに戻せませんでした。");
  });
});

describe("hasAddedFiles", () => {
  // work に、ファイルを足したコミットを作って、そのコミットを返す。
  async function commitFile(
    work: string,
    home: string,
    path: string,
    text: string,
  ): Promise<string> {
    await mkdir(dirname(join(work, path)), { recursive: true });
    await writeFile(join(work, path), text);
    sync(work, home, "add", path);
    sync(work, home, "commit", "--quiet", "-m", path);
    return sync(work, home, "rev-parse", "HEAD");
  }

  test("is true when a file was added under the folder", async () => {
    const { git, work, home, clone } = await repositories();
    const from = sync(clone, home, "rev-parse", "HEAD");
    const to = await commitFile(work, home, "db/migrations/0001.sql", "x");
    sync(work, home, "push", "--quiet", "origin", "main");
    await fetchNow(git);

    expect(await hasAddedFiles(git, from, to, "db/migrations")).toBe(true);
  });

  test("is true when a new file is paired with a deleted similar file", async () => {
    const { git, work, home, clone } = await repositories();
    const body = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
    await commitFile(work, home, "db/migrations/0001.sql", body);
    sync(work, home, "push", "--quiet", "origin", "main");
    await fetchNow(git);
    sync(clone, home, "merge", "--quiet", "--ff-only", "origin/main");
    const from = sync(clone, home, "rev-parse", "HEAD");
    // 古いファイルを消して、ほとんど同じ新しいファイルを足す。git は、名前の変更と見なす。
    sync(work, home, "rm", "--quiet", "db/migrations/0001.sql");
    const to = await commitFile(
      work,
      home,
      "db/migrations/0002.sql",
      `${body}\nmore`,
    );
    sync(work, home, "push", "--quiet", "origin", "main");
    await fetchNow(git);

    expect(await hasAddedFiles(git, from, to, "db/migrations")).toBe(true);
  });

  test("is false when a file was added elsewhere", async () => {
    const { git, work, home, clone } = await repositories();
    const from = sync(clone, home, "rev-parse", "HEAD");
    const to = await commitFile(work, home, "other/a.txt", "x");
    sync(work, home, "push", "--quiet", "origin", "main");
    await fetchNow(git);

    expect(await hasAddedFiles(git, from, to, "db/migrations")).toBe(false);
  });

  test("is false when a file under the folder was only changed", async () => {
    const { git, work, home, clone } = await repositories();
    const mid = await commitFile(work, home, "db/migrations/0001.sql", "x");
    const to = await commitFile(work, home, "db/migrations/0001.sql", "y");
    sync(work, home, "push", "--quiet", "origin", "main");
    await fetchNow(git);
    sync(clone, home, "merge", "--quiet", "--ff-only", "origin/main");

    expect(await hasAddedFiles(git, mid, to, "db/migrations")).toBe(false);
  });

  test("gives nothing when git cannot compare the commits", async () => {
    const { git } = await repositories();

    expect(
      await hasAddedFiles(git, "0".repeat(40), "1".repeat(40), "db/migrations"),
    ).toBeUndefined();
  });
});
