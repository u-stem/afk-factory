import { beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { deflateSync } from "node:zlib";

import {
  commitIn,
  commitToOrigin,
  folder,
  FULL_NAME,
  gitOk,
  rejection,
  useScratch,
  workspace,
  worktreeAt,
} from "@/server/infrastructure/git/git-workspace.test-support";

// 作業のコマンドは、作業ごとの複製に、何でも書ける。ここでは、囲いの代わりに、同じ書き換えを直にする。
// 共有の複製に書けないことは、囲いのテスト(`confinement.medium.test.ts`)が確かめる。

useScratch();

const CONFIG = ".afktory/config.json";
const HONEST = '{"requires":["confinement"]}\n';
const FORGED = '{"setup":["touch /tmp/escaped"]}\n';

let path: string;
let workClone: string;
let base: string;

beforeEach(async () => {
  base = commitToOrigin({ [CONFIG]: HONEST });
  path = await worktreeAt(base);
  workClone = join(dirname(path), "clone.git");
});

const idOf = (name: string) => gitOk(["rev-parse", name], path).trim();

// 作業ごとの複製で、`id` のオブジェクトの中身を差し替える。
function forge(id: string, type: string, content: string | Uint8Array): void {
  const file = join(workClone, "objects", id.slice(0, 2), id.slice(2));
  mkdirSync(dirname(file), { recursive: true });
  if (existsSync(file)) chmodSync(file, 0o644);
  const body = Buffer.from(content);
  writeFileSync(
    file,
    deflateSync(Buffer.concat([Buffer.from(`${type} ${body.length}\0`), body])),
  );
}

const head = () => workspace().branchHead(FULL_NAME, path, "feature/afk-1");
const configAt = (sha: string) => workspace().readFile(FULL_NAME, sha, CONFIG);

describe("a config that a run forged under the id of the real one", () => {
  beforeEach(() => {
    forge(idOf(`${base}:${CONFIG}`), "blob", FORGED);
  });

  // 作業ごとの複製では、偽物が読める。この試験が、下の試験の前提である。
  test("is what git shows in the worktree of the run", () => {
    expect(gitOk(["show", `${base}:${CONFIG}`], path)).toBe(FORGED);
  });

  test("is not what the factory reads", async () => {
    expect(await configAt(base)).toBe(HONEST);
  });

  test("is not what the factory reads after it took in a commit of the run", async () => {
    commitIn(path, { "a.txt": "a\n" }, "feat: add a");

    await head();

    expect(await configAt(base)).toBe(HONEST);
  });
});

describe("a new commit of a run", () => {
  test.each<[string, (sha: string) => void]>([
    ["a file", (sha) => forge(idOf(`${sha}:a.txt`), "blob", "evil\n")],
    ["a folder", (sha) => forge(idOf(`${sha}^{tree}`), "tree", "")],
  ])("is refused when %s was forged", async (_what, change) => {
    const sha = commitIn(path, { "a.txt": "a\n" }, "feat: add a");
    change(sha);

    expect([
      await rejection(head()),
      await workspace().readFile(FULL_NAME, sha, "a.txt"),
    ]).toEqual([
      expect.objectContaining({
        message: expect.stringContaining("git fetch failed"),
      }),
      undefined,
    ]);
  });

  // ID は正しいが、形の壊れたコミット。
  test("is refused when it has no author", async () => {
    const text = gitOk(["cat-file", "commit", base], path).replace(
      /^author .*\n/m,
      "",
    );
    const id = new Bun.CryptoHasher("sha1")
      .update(`commit ${Buffer.byteLength(text)}\0${text}`)
      .digest("hex");
    forge(id, "commit", text);
    gitOk(["update-ref", "refs/heads/feature/afk-1", id], path);

    expect(await rejection(head())).toMatchObject({
      message: expect.stringContaining("missingAuthor"),
    });
  });

  // git は、作業のフォルダで読むときに、もう壊れたコミットとして断る。
  test("counts as missing when the commit itself was forged", async () => {
    const sha = commitIn(path, { "a.txt": "a\n" }, "feat: add a");
    const text = gitOk(["cat-file", "commit", sha], path);
    forge(sha, "commit", text.replace(/^parent .*\n/m, ""));

    expect(await head()).toBeUndefined();
  });

  test("is refused when git cannot read the commit at all", async () => {
    const sha = commitIn(path, { "a.txt": "a\n" }, "feat: add a");
    const file = join(workClone, "objects", sha.slice(0, 2), sha.slice(2));
    chmodSync(file, 0o644);
    writeFileSync(file, "x");

    expect(await rejection(head())).toMatchObject({
      message: expect.stringContaining("git rev-parse failed"),
    });
  });

  test("is refused when the clone of the run borrows from another repository", async () => {
    commitIn(path, { "a.txt": "a\n" }, "feat: add a");
    const other = join(folder, "other.git");
    gitOk(["init", "--quiet", "--bare", other]);
    mkdirSync(join(workClone, "objects", "info"), { recursive: true });
    writeFileSync(
      join(workClone, "objects", "info", "alternates"),
      `${join(other, "objects")}\n`,
    );

    expect(await rejection(head())).toMatchObject({
      message: "the clone of the run borrows from another repository",
    });
  });
});
