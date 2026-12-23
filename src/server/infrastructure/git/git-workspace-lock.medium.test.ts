import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import {
  cloneDir,
  commit,
  folder,
  FULL_NAME,
  gitOk,
  inClone,
  messageOf,
  origin,
  put,
  serverEnv,
  useScratch,
  work,
  workspace,
} from "@/server/infrastructure/git/git-workspace-merge.test-support";

// 複製ごとの錠(`createGitWorkspace` の説明)の試験。
// 同時の呼び出しは、本物の git で流す。止める所を決めたい試験だけ、偽の git を前に置く。

useScratch();

// 止めた偽の git が、`release` を待つ回数の上限。1回は0.05秒なので、60秒になる。
// 上限で自分から進むと、止まっている間に進むはずの呼び出しが待たされる誤りを、見逃す。テストの上限より十分長くする。
const HOLD_TRIES = 1200;
// 止めた git の時間切れ。既定(10秒)では、時間切れで錠が放され、同じ誤りを見逃す。
const HOLD_TIMEOUT_MS = 60_000;

// origin の既定のブランチに、コミットを1つ足す。
function pushed(content: string): string {
  const sha = commit("change", put("README.md", content));
  gitOk(["push", "--quiet", origin, "trunk"], work);
  return sha;
}

// 呼ばれた引数を `calls` に記録し、`body` を動かしてから本物の git に渡す、偽の git を前に置いた環境。
function withFakeGit(body: string): Record<string, string> {
  const bin = join(folder, "bin");
  mkdirSync(bin, { recursive: true });
  placeFakeCommand(
    join(bin, "git"),
    [
      `printf '%s\\n' "$*" >> "${folder}/calls"`,
      body,
      `exec "${Bun.which("git")}" "$@"`,
    ].join("\n"),
  );
  return { ...serverEnv(), PATH: `${bin}:${process.env.PATH ?? ""}` };
}

// 複製に対する、指定のサブコマンドの呼び出しを、`release` ができるまで止める偽の git の本文。
// 止まった呼び出しごとに、`held` に1行を書く。
// `gitDir` は、止める呼び出しの `--git-dir` の後ろの形である。省くと、`cloneDir` の複製だけを止める。
function holdingCallsTo(
  subcommand: string,
  gitDir = `"${cloneDir()} "`,
): string {
  return [
    `case "$*" in *"--git-dir="${gitDir}*" ${subcommand} "*)`,
    `  echo held >> "${folder}/held"`,
    "  n=0",
    `  while [ ! -f "${folder}/release" ] && [ $n -lt ${HOLD_TRIES} ]; do sleep 0.05; n=$((n+1)); done;;`,
    "esac",
  ].join("\n");
}

// `subcommand` の `n` 回目の呼び出しだけが失敗する、偽の git の本文。
function failingNthCall(subcommand: string, n: number): string {
  return [
    `count=$(grep -c " ${subcommand} " "${folder}/calls")`,
    'for arg; do if [ "$arg" = ' +
      subcommand +
      ` ] && [ "$count" = ${n} ]; then`,
    "echo 'fake failure' >&2; exit 1",
    "fi; done",
  ].join("\n");
}

function heldCount(): number {
  return existsSync(join(folder, "held"))
    ? readFileSync(join(folder, "held"), "utf8").split("\n").length - 1
    : 0;
}

async function untilHeld(count: number): Promise<void> {
  for (let i = 0; i < 200 && heldCount() < count; i++) await Bun.sleep(25);
}

function release(): void {
  writeFileSync(join(folder, "release"), "");
}

// 2つの呼び出しを同時に始め、1つ目が止まった後も、2つ目が進まないことを見てから、止めを解く。
// 止まった呼び出しの数(錠があれば1)と、2つの答えを返す。
async function racing<A, B>(
  first: () => Promise<A>,
  second: () => Promise<B>,
): Promise<{ held: number; answers: [A, B] }> {
  const pending = Promise.all([first(), second()]);
  await untilHeld(1);
  await Bun.sleep(300);
  const held = heldCount();
  release();
  return { held, answers: await pending };
}

const OWNER_DIR = () => join(folder, "repos", "acme");
const cloneDirOf = (fullName: string) =>
  join(folder, "repos", `${fullName}.git`);

describe("first clone", () => {
  test("clones the same repository at once without a failure", async () => {
    pushed("hello\n");
    const git = workspace();

    const results = await Promise.all([
      git.sync(FULL_NAME),
      git.sync(FULL_NAME),
    ]);

    expect(results.map((result) => result.ok)).toEqual([true, true]);
  });

  test("leaves no half-written clone after cloning at once", async () => {
    pushed("hello\n");
    const git = workspace();

    await Promise.all([git.sync(FULL_NAME), git.sync(FULL_NAME)]);

    expect(readdirSync(OWNER_DIR())).toEqual(["blog.git"]);
  });

  test("drops its own copy when the clone exists by the time it is moved", async () => {
    // 複製の間に、別の呼び出しが、複製を置き終える。
    pushed("hello\n");
    const body = [
      'case " $* " in *" clone "*)',
      `  "${Bun.which("git")}" init --quiet --bare "${cloneDir()}";;`,
      "esac",
    ].join("\n");
    const git = workspace(withFakeGit(body));

    const result = await git.sync(FULL_NAME);

    expect([result.ok, readdirSync(OWNER_DIR())]).toEqual([true, ["blog.git"]]);
  });

  test("removes the half-written clones left from before", async () => {
    pushed("hello\n");
    for (const name of [
      "blog.git.partial",
      "blog.git.partial-5b0a1f0e-2d52-4d0e-8f5a-0c0d6a8d4f10",
    ]) {
      mkdirSync(join(OWNER_DIR(), name), { recursive: true });
    }

    await workspace().sync(FULL_NAME);

    expect(readdirSync(OWNER_DIR())).toEqual(["blog.git"]);
  });

  test("keeps a folder whose name only looks like a half-written clone", async () => {
    pushed("hello\n");
    mkdirSync(join(OWNER_DIR(), "blog.git.partial-notes"), {
      recursive: true,
    });

    await workspace().sync(FULL_NAME);

    expect(readdirSync(OWNER_DIR()).sort()).toEqual([
      "blog.git",
      "blog.git.partial-notes",
    ]);
  });

  test("removes its own copy when the clone fails", async () => {
    pushed("hello\n");
    mkdirSync(OWNER_DIR(), { recursive: true });
    const body = [
      "for last; do :; done",
      'case " $* " in *" clone "*) mkdir -p "$last"; echo fake >&2; exit 1;; esac',
    ].join("\n");
    const git = workspace(withFakeGit(body));

    await git.sync(FULL_NAME);

    expect(readdirSync(OWNER_DIR())).toEqual([]);
  });
});

describe("first clone under a name that differs in case", () => {
  // 先頭の `clone` を、複製が終わった後で止める偽の git の本文。途中のフォルダは、止まっている間、残る。
  function holdingFirstClone(): string {
    return [
      'case " $* " in *" clone "*)',
      `  if mkdir "${folder}/first-clone" 2>/dev/null; then`,
      `    "${Bun.which("git")}" "$@" || exit $?`,
      `    echo held >> "${folder}/held"`,
      "    n=0",
      `    while [ ! -f "${folder}/release" ] && [ $n -lt ${HOLD_TRIES} ]; do sleep 0.05; n=$((n+1)); done`,
      "    exit 0",
      "  fi;;",
      "esac",
    ].join("\n");
  }

  // 大文字小文字を区別しないファイルシステムでは、2つの名前が同じフォルダを指す。区別するところでは、別のフォルダになり、何も起きない。
  test.each([
    ["the owner differs", "Acme/blog"],
    ["the name differs", "acme/Blog"],
  ])(
    "keeps the half-written clone that another call is moving (%s)",
    async (_case, heldName) => {
      pushed("hello\n");
      const git = workspace(withFakeGit(holdingFirstClone()));
      const holder = git.sync(heldName);
      await untilHeld(1);

      await git.sync(FULL_NAME);

      const kept = readdirSync(dirname(cloneDirOf(heldName))).some((name) =>
        name.toLowerCase().includes(".partial-"),
      );
      release();
      await holder;
      expect(kept).toBe(true);
    },
  );
});

describe("sync", () => {
  // 複製を作ってから origin を進め、複製の参照を書く呼び出しを止めて、2つの `sync` を重ねる。
  async function twoSyncs() {
    pushed("hello\n");
    const first = await workspace().sync(FULL_NAME);
    if (!first.ok) throw new Error(first.detail);
    pushed("hello again\n");
    const git = workspace(withFakeGit(holdingCallsTo("update-ref")));
    return racing(
      () => git.sync(FULL_NAME),
      () => git.sync(FULL_NAME),
    );
  }

  test("writes the refs of the clone one call at a time", async () => {
    const { held } = await twoSyncs();

    expect(held).toBe(1);
  });

  test("ends both calls with the same answer", async () => {
    const { answers } = await twoSyncs();

    expect(answers[0]).toEqual(answers[1]);
  });

  test("leaves the refs of origin in the clone", async () => {
    await twoSyncs();

    expect(
      inClone("for-each-ref", "--format=%(refname)", "refs/remotes/origin/"),
    ).toBe("refs/remotes/origin/trunk\n");
  });

  test("reports the failure of reading the refs of the clone before the write", async () => {
    pushed("hello\n");
    const git = workspace(withFakeGit(failingNthCall("for-each-ref", 3)));

    expect(await git.sync(FULL_NAME)).toEqual({
      ok: false,
      detail: "git for-each-ref failed: fake failure",
    });
  });
});

describe("sync that started earlier and writes later", () => {
  // 複製を作り、次の `sync` を、fetch の後で止める。止めた間に、origin にブランチを足し、後から始めた `sync` を終える。
  async function olderWritesLast() {
    pushed("hello\n");
    const first = await workspace().sync(FULL_NAME);
    if (!first.ok) throw new Error(first.detail);
    // 一時のリポジトリで、fetch の後に参照を読む呼び出しのうち、最初のものだけを止める。
    const body = [
      'case "$*" in *afk-sync-*" for-each-ref "*)',
      `  if mkdir "${folder}/older" 2>/dev/null; then`,
      `    echo held >> "${folder}/held"`,
      "    n=0",
      `    while [ ! -f "${folder}/release" ] && [ $n -lt ${HOLD_TRIES} ]; do sleep 0.05; n=$((n+1)); done`,
      "  fi;;",
      "esac",
    ].join("\n");
    const git = workspace(withFakeGit(body), HOLD_TIMEOUT_MS);
    const older = git.sync(FULL_NAME);
    await untilHeld(1);
    gitOk(["push", "--quiet", origin, "HEAD:refs/heads/feature/afk-9"], work);
    const newer = await git.sync(FULL_NAME);
    release();
    return { git, older: await older, newer };
  }

  test("keeps the ref that the newer sync wrote", async () => {
    const { git } = await olderWritesLast();

    expect(await git.branchTaken(FULL_NAME, "feature/afk-9")).toBe(true);
  });

  test("succeeds for the older sync", async () => {
    const { older } = await olderWritesLast();

    expect(older.ok).toBe(true);
  });

  test("returns the branch head that the newer sync read", async () => {
    pushed("hello\n");
    const first = await workspace().sync(FULL_NAME);
    if (!first.ok) throw new Error(first.detail);
    const head = pushed("hello again\n");
    gitOk(["push", "--quiet", origin, "HEAD:refs/heads/feature/afk-9"], work);

    const result = await workspace().sync(FULL_NAME, "feature/afk-9");

    expect(result).toMatchObject({ branchHead: head });
  });
});

describe("worktrees", () => {
  const runs = () => join(folder, "runs");
  const other = () => join(runs(), "other");

  // 複製して、worktree を1つ作る。
  async function withOneWorktree() {
    const sha = pushed("hello\n");
    const synced = await workspace().sync(FULL_NAME);
    if (!synced.ok) throw new Error(synced.detail);
    const path = join(runs(), "first");
    if (
      !(await workspace().createWorktree(FULL_NAME, path, "feature/afk-1", sha))
    ) {
      throw new Error("could not create the worktree");
    }
    return { sha, path };
  }

  test("adds and removes worktrees one call at a time", async () => {
    const { sha, path } = await withOneWorktree();
    const git = workspace(withFakeGit(holdingCallsTo("worktree")));

    const { held } = await racing(
      () => git.createWorktree(FULL_NAME, other(), "feature/afk-2", sha),
      () => git.removeWorktree(FULL_NAME, path, "feature/afk-1"),
    );

    expect(held).toBe(1);
  });

  test("finishes both an add and a remove that were asked at once", async () => {
    const { sha, path } = await withOneWorktree();
    const git = workspace(withFakeGit(holdingCallsTo("worktree")));

    await racing(
      () => git.createWorktree(FULL_NAME, other(), "feature/afk-2", sha),
      () => git.removeWorktree(FULL_NAME, path, "feature/afk-1"),
    );

    expect([existsSync(path), existsSync(join(other(), ".git"))]).toEqual([
      false,
      true,
    ]);
  });

  // 大文字小文字を区別しないファイルシステムでは、2つの綴りが、同じ複製を指す。
  test("adds the worktrees of two spellings of one repository one at a time", async () => {
    const { sha } = await withOneWorktree();
    await workspace().sync("Acme/blog");
    const git = workspace(withFakeGit(holdingCallsTo("worktree", "")));

    const { held } = await racing(
      () => git.createWorktree(FULL_NAME, other(), "feature/afk-2", sha),
      () =>
        git.createWorktree(
          "Acme/blog",
          join(runs(), "third"),
          "feature/afk-3",
          sha,
        ),
    );

    expect(held).toBe(1);
  });

  test("restores and removes worktrees one call at a time", async () => {
    const { sha, path } = await withOneWorktree();
    const git = workspace(withFakeGit(holdingCallsTo("worktree")));

    const { held } = await racing(
      () => git.restoreWorktree(FULL_NAME, other(), "feature/afk-2", sha),
      () => git.removeWorktree(FULL_NAME, path, "feature/afk-1"),
    );

    expect(held).toBe(1);
  });

  test("does not make the worktrees of another clone wait", async () => {
    const { sha } = await withOneWorktree();
    const git = workspace(withFakeGit(holdingCallsTo("worktree")));
    const holder = git.createWorktree(FULL_NAME, other(), "feature/afk-2", sha);
    await untilHeld(1);

    // 別の複製の worktree の片付けは、錠を待たずに終わる。
    const finished = await git.removeWorktree(
      "acme/other",
      join(folder, "none"),
      null,
    );

    release();
    await holder;
    expect(finished).toBeUndefined();
  });

  test("lets the next call take the lock after a call that threw", async () => {
    const { sha, path } = await withOneWorktree();
    const git = workspace(withFakeGit(failingNthCall("worktree", 1)));
    const failed = messageOf(
      git.removeWorktree(FULL_NAME, path, "feature/afk-1"),
    );

    const next = git.createWorktree(FULL_NAME, other(), "feature/afk-2", sha);

    expect([await failed, await next]).toEqual([
      "git worktree failed: fake failure",
      true,
    ]);
  });
});
