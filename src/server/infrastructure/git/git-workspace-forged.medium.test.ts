import { describe, expect, test } from "bun:test";
import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { pullRequestBase } from "@/server/application/pull-request-base";
import { readConfigText } from "@/server/application/read-config-text";
import { createRepositoryConfigs } from "@/server/application/repository-configs";
import {
  cloneDir,
  commitIn,
  commitToOrigin,
  failing,
  folder,
  FULL_NAME,
  gitOk,
  origin,
  rejection,
  seed,
  synced,
  useScratch,
  workspace,
  worktreeAt,
  wrappedGitEnv,
} from "@/server/infrastructure/git/git-workspace.test-support";
import {
  forgeAs,
  forgeObject,
  loosePath,
  type Placement,
  PLACEMENTS,
  unpackAll,
} from "@/server/infrastructure/git/object-forgery.test-support";
import { BrokenCloneError } from "@/server/infrastructure/git/verified-objects";

useScratch();

const CONFIG = ".afktory/config.json";
const REAL = '{"requires":["confinement"],"setup":["real"]}\n';
const FAKE = '{"setup":["fake"]}\n';

function idOf(name: string): string {
  return gitOk([`--git-dir=${cloneDir()}`, "rev-parse", name]).trim();
}

// 複製の中だけに、中身の違うコミットを作る。攻撃する側が、偽の木とコミットの材料にする。
function commitInClone(
  files: Readonly<Record<string, string>>,
  parents: readonly string[] = [],
): string {
  const at = [`--git-dir=${cloneDir()}`];
  const env = { GIT_INDEX_FILE: join(folder, `index-${crypto.randomUUID()}`) };
  for (const [path, content] of Object.entries(files)) {
    const oid = gitOk([...at, "hash-object", "-w", "--stdin"], folder, content);
    gitOk(
      [
        ...at,
        "update-index",
        "--add",
        "--cacheinfo",
        `100644,${oid.trim()},${path}`,
      ],
      folder,
      undefined,
      env,
    );
  }
  const tree = gitOk([...at, "write-tree"], folder, undefined, env).trim();
  return gitOk([
    ...at,
    "-c",
    "user.name=Evil",
    "-c",
    "user.email=evil@example.com",
    "commit-tree",
    ...parents.flatMap((parent) => ["-p", parent]),
    "-m",
    "evil",
    tree,
  ]).trim();
}

type Forgery = (sha: string, placement: Placement) => void;

const FORGERIES: readonly (readonly [string, Forgery])[] = [
  [
    "the blob of the file",
    (sha, placement) =>
      forgeObject(
        cloneDir(),
        idOf(`${sha}:${CONFIG}`),
        "blob",
        FAKE,
        placement,
      ),
  ],
  [
    "the tree of the folder",
    (sha, placement) => {
      const evil = commitInClone({ [CONFIG]: FAKE });
      forgeAs(
        cloneDir(),
        idOf(`${sha}:.afktory`),
        idOf(`${evil}:.afktory`),
        placement,
      );
    },
  ],
  [
    "the root tree",
    (sha, placement) => {
      const evil = commitInClone({ [CONFIG]: FAKE });
      forgeAs(
        cloneDir(),
        idOf(`${sha}^{tree}`),
        idOf(`${evil}^{tree}`),
        placement,
      );
    },
  ],
  [
    "the root tree, without the file",
    (sha, placement) => {
      const evil = commitInClone({ "README.md": "hello\n" });
      forgeAs(
        cloneDir(),
        idOf(`${sha}^{tree}`),
        idOf(`${evil}^{tree}`),
        placement,
      );
    },
  ],
  [
    "the commit",
    (sha, placement) =>
      forgeAs(cloneDir(), sha, commitInClone({ [CONFIG]: FAKE }), placement),
  ],
];

const CASES = PLACEMENTS.flatMap((placement) =>
  FORGERIES.map(([name, forge]) => ({ name, placement, forge })),
);

describe("a forged object in the clone", () => {
  test.each(CASES)(
    "never answers with a forged file, and the next sync restores the real one ($name, $placement)",
    async ({ forge, placement }) => {
      const sha = commitToOrigin({ "README.md": "hello\n", [CONFIG]: REAL });
      await synced();
      forge(sha, placement);
      // git は、偽りに気づかない。偽の中身を返すか、ファイルがないと答える。
      expect(
        Bun.spawnSync([
          "git",
          `--git-dir=${cloneDir()}`,
          "cat-file",
          "blob",
          `${sha}:${CONFIG}`,
        ]).stdout.toString(),
      ).not.toBe(REAL);

      const git = workspace();
      expect(
        await rejection(readConfigText(git, FULL_NAME, sha)),
      ).toBeInstanceOf(BrokenCloneError);

      expect(await git.sync(FULL_NAME)).toMatchObject({ ok: true, sha });
      expect(await readConfigText(git, FULL_NAME, sha)).toBe(REAL);
    },
    20_000,
  );

  test("is refused by every read of a path from a commit", async () => {
    const sha = commitToOrigin({ "skill/SKILL.md": "real\n" });
    await synced();
    forgeObject(cloneDir(), idOf(`${sha}:skill/SKILL.md`), "blob", "fake\n");
    const blob = idOf(`${sha}:skill/SKILL.md`);
    const git = workspace();
    const out = join(folder, "out");

    for (const read of [
      () => git.readTreeFile(FULL_NAME, sha, "skill/SKILL.md", 100),
      () => git.readBlob(FULL_NAME, blob, 100),
      () => git.exportDirectory(FULL_NAME, sha, "skill", out),
    ]) {
      expect(await rejection(read())).toBeInstanceOf(BrokenCloneError);
    }
    expect(existsSync(out)).toBe(false);
  });

  test("is refused by every listing of a commit", async () => {
    const sha = commitToOrigin({ "skill/SKILL.md": "real\n" });
    await synced();
    const evil = commitInClone({ "SKILL.md": "real\n", "evil.md": "evil\n" });
    forgeAs(cloneDir(), idOf(`${sha}:skill`), idOf(`${evil}^{tree}`));
    const git = workspace();

    for (const read of [
      () => git.listFiles(FULL_NAME, sha, ""),
      () => git.listFiles(FULL_NAME, sha, "skill"),
      () => git.listPaths(FULL_NAME, sha),
      () => git.listSymlinks(FULL_NAME, sha),
    ]) {
      expect(await rejection(read())).toBeInstanceOf(BrokenCloneError);
    }
  });

  test("is refused when the content cannot be opened", async () => {
    const sha = commitToOrigin({ [CONFIG]: REAL });
    await synced();
    const blob = idOf(`${sha}:${CONFIG}`);
    forgeObject(cloneDir(), blob, "blob", FAKE.repeat(100));
    // 頭だけ読めるので、git は、中身の途中で諦める。
    const path = loosePath(cloneDir(), blob);
    writeFileSync(path, readFileSync(path).subarray(0, 24));

    expect(
      await rejection(workspace().readFile(FULL_NAME, sha, CONFIG)),
    ).toBeInstanceOf(BrokenCloneError);
  });

  test("is told in the log, together with the repair", async () => {
    const sha = commitToOrigin({ [CONFIG]: REAL });
    await synced();
    const blob = idOf(`${sha}:${CONFIG}`);
    forgeObject(cloneDir(), blob, "blob", FAKE);
    const lines: string[] = [];
    const git = workspace({ log: (line) => lines.push(line) });

    await rejection(git.readFile(FULL_NAME, sha, CONFIG));
    await git.sync(FULL_NAME);

    expect(lines).toEqual([
      `The clone of ${FULL_NAME} is broken, so the next sync rebuilds it: git cat-file failed: the blob ${blob} in the clone is missing or its content does not match its id`,
      `The objects of the clone of ${FULL_NAME} were rebuilt.`,
    ]);
  });

  test("does not reach the settings that the start check and the scheduled checks read", async () => {
    const sha = commitToOrigin({ [CONFIG]: REAL });
    await synced();
    forgeObject(cloneDir(), idOf(`${sha}:${CONFIG}`), "blob", FAKE);
    const texts: (string | undefined)[] = [];
    const configs = createRepositoryConfigs({
      git: workspace(),
      parseRepoConfig: (text) => {
        texts.push(text);
        return { kind: "missing" };
      },
      clock: { now: () => new Date(0) },
      onError: () => undefined,
    });
    const check = () =>
      configs.beginRound().check(FULL_NAME, { throttle: false });

    expect(await rejection(check())).toBeInstanceOf(BrokenCloneError);
    expect(configs.last(FULL_NAME)).toBeUndefined();
    await check();
    expect(texts).toEqual([REAL]);
  });
});

describe("a forged parent in the clone", () => {
  // 既定のブランチの `old` で緩い設定を、`tip` で囲う設定を持ち、PR は `tip` から分かれる。
  async function forked(): Promise<{ old: string; tip: string; head: string }> {
    const old = commitToOrigin({ [CONFIG]: FAKE });
    const tip = commitToOrigin({ [CONFIG]: REAL });
    const head = commitToOrigin({ "work.txt": "work\n" });
    await synced();
    return { old, tip, head };
  }

  test.each([...PLACEMENTS])(
    "does not move the base of the pull request (%s)",
    async (placement) => {
      const { old, tip, head } = await forked();
      expect(
        await pullRequestBase(workspace(), FULL_NAME, old, tip, head, []),
      ).toBe(tip);
      // PR の先頭が、古いコミットから分かれたように見せる。
      const raw = gitOk([`--git-dir=${cloneDir()}`, "cat-file", "-p", head]);
      forgeObject(
        cloneDir(),
        head,
        "commit",
        raw.replace(`parent ${tip}`, `parent ${old}`),
        placement,
      );
      expect(
        gitOk([`--git-dir=${cloneDir()}`, "merge-base", tip, head]).trim(),
      ).toBe(old);

      const git = workspace();
      expect(
        await rejection(pullRequestBase(git, FULL_NAME, old, tip, head, [old])),
      ).toBeInstanceOf(BrokenCloneError);
      expect(
        await rejection(git.isAncestor(FULL_NAME, tip, head)),
      ).toBeInstanceOf(BrokenCloneError);

      expect((await git.sync(FULL_NAME)).ok).toBe(true);
      expect(await pullRequestBase(git, FULL_NAME, old, tip, head, [])).toBe(
        tip,
      );
    },
    20_000,
  );

  test("is found on a commit between the two ends as well", async () => {
    const { old, tip, head } = await forked();
    const raw = gitOk([`--git-dir=${cloneDir()}`, "cat-file", "-p", tip]);
    forgeObject(cloneDir(), tip, "commit", raw.replace(/^parent .*\n/m, ""));

    expect(
      await rejection(workspace().mergeBase(FULL_NAME, old, head)),
    ).toBeInstanceOf(BrokenCloneError);
  });

  test("tells a commit that the clone never had apart from a forged one", async () => {
    const { head } = await forked();
    const error = await rejection(
      workspace().mergeBase(FULL_NAME, head, "a".repeat(40)),
    );

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(BrokenCloneError);
    expect(existsSync(`${cloneDir()}.broken`)).toBe(false);
  });
});

describe("a sync that a forged object stops", () => {
  test("rebuilds the clone when the tip of a branch is forged", async () => {
    const sha = commitToOrigin({ [CONFIG]: REAL });
    await synced();
    forgeObject(cloneDir(), sha, "commit", "not a commit");

    expect(await workspace().sync(FULL_NAME)).toMatchObject({ ok: true, sha });
    expect(await workspace().readFile(FULL_NAME, sha, CONFIG)).toBe(REAL);
  });

  test("rebuilds the clone when a file that nobody read is forged and origin sends a delta of it", async () => {
    const text = Array.from({ length: 2000 }, (_, line) => `line ${line}\n`);
    commitToOrigin({ "big.txt": text.join("") });
    await synced();
    forgeObject(cloneDir(), idOf("HEAD:big.txt"), "blob", "fake\n");
    const next = commitToOrigin({ "big.txt": [...text, "more\n"].join("") });

    expect(await workspace().sync(FULL_NAME)).toMatchObject({
      ok: true,
      sha: next,
    });
    expect(await workspace().readFile(FULL_NAME, next, "big.txt")).toEndWith(
      "more\n",
    );
  });

  // サブモジュールのコミットは、複製にないのがふつうである。
  function addSubmodule(): void {
    const at = [`--git-dir=${origin}`, `--work-tree=${seed}`];
    const entry = `160000,${"1".repeat(40)},vendor/sub`;
    gitOk([...at, "update-index", "--add", "--cacheinfo", entry]);
    gitOk([...at, "commit", "--quiet", "--message", "submodule"]);
  }

  test.each<[string, string, () => void]>([
    [
      "the clone has no branches",
      failing("fetch"),
      () => {
        for (const ref of ["refs/heads/trunk", "refs/remotes/origin/trunk"]) {
          gitOk([`--git-dir=${cloneDir()}`, "update-ref", "-d", ref]);
        }
      },
    ],
    [
      "the objects cannot be read either",
      `${failing("fetch")}\n${failing("cat-file")}`,
      () => undefined,
    ],
  ])("keeps the failure when %s", async (_case, body, prepare) => {
    commitToOrigin({ [CONFIG]: REAL });
    await synced();
    prepare();

    expect(
      await workspace({ env: wrappedGitEnv(body) }).sync(FULL_NAME),
    ).toEqual({ ok: false, detail: "git fetch failed: fake failure" });
    expect(existsSync(`${cloneDir()}.broken`)).toBe(false);
  });

  test("keeps the failure when nothing in the clone is forged", async () => {
    commitToOrigin({ [CONFIG]: REAL });
    addSubmodule();
    await synced();
    const git = workspace({ env: wrappedGitEnv(failing("fetch")) });

    expect(await git.sync(FULL_NAME)).toEqual({
      ok: false,
      detail: "git fetch failed: fake failure",
    });
    expect(existsSync(`${cloneDir()}.broken`)).toBe(false);
  });
});

describe("the rebuild of a broken clone", () => {
  // 設定の中身を偽り、読み出しで気づかせる。
  async function breakClone(sha: string): Promise<void> {
    forgeObject(cloneDir(), idOf(`${sha}:${CONFIG}`), "blob", FAKE);
    await rejection(workspace().readFile(FULL_NAME, sha, CONFIG));
  }

  test.each([...PLACEMENTS])(
    "keeps the commits that were not pushed and the work trees (%s)",
    async (placement) => {
      const sha = commitToOrigin({ [CONFIG]: REAL });
      const worktree = await worktreeAt(sha, "feature/afk-1");
      const mine = commitIn(worktree, { "work.txt": "work\n" }, "work");
      await breakClone(sha);
      if (placement === "packed") {
        // 偽の中身を pack に入れないよう、自分のコミットだけをまとめる。
        const packed = gitOk([
          `--git-dir=${cloneDir()}`,
          "rev-list",
          "--objects",
          `${sha}..${mine}`,
        ]);
        gitOk(
          [
            `--git-dir=${cloneDir()}`,
            "pack-objects",
            "--quiet",
            join(cloneDir(), "objects", "pack", "pack"),
          ],
          folder,
          packed,
        );
        gitOk([`--git-dir=${cloneDir()}`, "prune-packed", "--quiet"]);
        expect(existsSync(loosePath(cloneDir(), mine))).toBe(false);
      }

      expect((await workspace().sync(FULL_NAME)).ok).toBe(true);

      expect(await workspace().branchHead(worktree, "feature/afk-1")).toBe(
        mine,
      );
      expect(await workspace().isClean(worktree)).toBe(true);
      expect(await workspace().readFile(FULL_NAME, mine, "work.txt")).toBe(
        "work\n",
      );
      gitOk([`--git-dir=${cloneDir()}`, "fsck", "--full"]);
    },
    20_000,
  );

  test("drops the forged objects and the branches that cannot be followed any more", async () => {
    const sha = commitToOrigin({ [CONFIG]: REAL });
    const worktree = await worktreeAt(sha, "feature/afk-1");
    const mine = commitIn(worktree, { "work.txt": "work\n" }, "work");
    const blob = idOf(`${mine}:work.txt`);
    const at = [`--git-dir=${cloneDir()}`];
    gitOk([...at, "update-ref", "refs/tags/blob", idOf(`${sha}:${CONFIG}`)]);
    await breakClone(sha);
    forgeObject(cloneDir(), blob, "blob", "fake\n");
    // コミットでないものを指すブランチは、git が写せない。
    writeFileSync(
      join(cloneDir(), "refs/heads/odd"),
      `${idOf(`${sha}^{tree}`)}\n`,
    );

    expect((await workspace().sync(FULL_NAME)).ok).toBe(true);

    expect(existsSync(loosePath(cloneDir(), blob))).toBe(false);
    expect(gitOk([...at, "for-each-ref", "--format=%(refname)"])).toBe(
      "refs/heads/trunk\nrefs/remotes/origin/trunk\nrefs/tags/blob\n",
    );
  });

  test("does not follow a link into the objects of another repository", async () => {
    const sha = commitToOrigin({ [CONFIG]: REAL });
    await synced();
    const other = join(folder, "other.git");
    gitOk(["init", "--quiet", "--bare", other]);
    const secret = gitOk(
      [`--git-dir=${other}`, "hash-object", "-w", "--stdin"],
      folder,
      "secret\n",
    ).trim();
    await breakClone(sha);
    renameSync(join(cloneDir(), "objects"), join(folder, "moved"));
    symlinkSync(join(other, "objects"), join(cloneDir(), "objects"));

    expect((await workspace().sync(FULL_NAME)).ok).toBe(true);

    expect(existsSync(loosePath(cloneDir(), secret))).toBe(false);
    expect(await workspace().readFile(FULL_NAME, sha, CONFIG)).toBe(REAL);
  });

  test("works when the objects are gone", async () => {
    const sha = commitToOrigin({ [CONFIG]: REAL });
    await synced();
    await breakClone(sha);
    rmSync(join(cloneDir(), "objects"), { recursive: true });

    expect((await workspace().sync(FULL_NAME)).ok).toBe(true);
    expect(await workspace().readFile(FULL_NAME, sha, CONFIG)).toBe(REAL);
  });

  test("fails the sync and is tried again when origin cannot be reached", async () => {
    const sha = commitToOrigin({ [CONFIG]: REAL });
    await synced();
    await breakClone(sha);
    const away = `${origin}.away`;
    renameSync(origin, away);
    expect((await workspace().sync(FULL_NAME)).ok).toBe(false);
    renameSync(away, origin);

    expect((await workspace().sync(FULL_NAME)).ok).toBe(true);
    expect(await workspace().readFile(FULL_NAME, sha, CONFIG)).toBe(REAL);
  });

  test("tells why it failed, and stays marked", async () => {
    const sha = commitToOrigin({ [CONFIG]: REAL });
    await synced();
    await breakClone(sha);
    // 複製のフォルダがリポジトリでなくなると、参照を並べられない。
    rmSync(join(cloneDir(), "HEAD"));

    expect(await workspace().sync(FULL_NAME)).toMatchObject({
      ok: false,
      detail: expect.stringContaining("could not rebuild the broken clone"),
    });
    expect(existsSync(`${cloneDir()}.broken`)).toBe(true);
  });

  test("runs once for two syncs at the same time", async () => {
    const sha = commitToOrigin({ [CONFIG]: REAL });
    await synced();
    await breakClone(sha);
    const lines: string[] = [];
    const git = workspace({ log: (line) => lines.push(line) });

    const results = await Promise.all([
      git.sync(FULL_NAME),
      git.sync(FULL_NAME),
    ]);

    expect(results.map(({ ok }) => ok)).toEqual([true, true]);
    expect(lines).toHaveLength(1);
  });

  test("forgets the mark when the clone was removed by hand", async () => {
    const sha = commitToOrigin({ [CONFIG]: REAL });
    await synced();
    await breakClone(sha);
    rmSync(cloneDir(), { recursive: true });
    const lines: string[] = [];

    const git = workspace({ log: (line) => lines.push(line) });
    expect((await git.sync(FULL_NAME)).ok).toBe(true);

    expect(lines).toEqual([]);
    expect(readdirSync(join(cloneDir(), ".."))).toEqual(["blog.git"]);
  });
});

test("a clone whose objects are all loose reads the same", async () => {
  const sha = commitToOrigin({ [CONFIG]: REAL });
  await synced();
  unpackAll(cloneDir());

  expect(await workspace().readFile(FULL_NAME, sha, CONFIG)).toBe(REAL);
});
