import { afterAll, beforeAll } from "bun:test";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// 本物の git を使う試験が共有する道具。git の起動と、準備したリポジトリの使い回し。
// 使い回しの決まりは docs/development/testing.md の「ファイルごとの時間」にある。

/**
 * 試験の側で動かす git の環境を作る。利用者の git の設定を読まず、書かない。
 *
 * 自動の保守は止める。コミットや取り込みのたびに、保守のプロセスが起きて、時間がかかるため。
 *
 * @param home git に見せる HOME。試験の一時フォルダの中を指す。
 * @returns git の子に渡す環境変数のすべて。
 */
export function testGitEnv(home: string): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "",
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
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

/**
 * 試験のリポジトリの準備と確かめのために git を動かす。失敗したら例外を投げて、試験を止める。
 *
 * @param args `git` に渡す引数。
 * @param options `env` は git の環境のすべて。`stdin` は標準入力に渡す文字列。
 * @returns 標準出力。末尾の改行は残る。
 */
export function runTestGit(
  args: readonly string[],
  options: {
    readonly cwd: string;
    readonly env: Readonly<Record<string, string>>;
    readonly stdin?: string | undefined;
  },
): string {
  const { cwd, env, stdin } = options;
  const result = Bun.spawnSync(["git", ...args], {
    cwd,
    env,
    ...(stdin === undefined ? {} : { stdin: Buffer.from(stdin) }),
  });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  }
  return result.stdout.toString();
}

// `git commit` の1行目(`[trunk (root-commit) <SHA>] 題`)の SHA。
const COMMITTED = /^\[[^\]]* ([0-9a-f]{40,64})\]/;

/**
 * 索引の中身をコミットし、その SHA を返す。`rev-parse` の起動を省くため、`commit` の出力から読む。
 *
 * @param git 対象のリポジトリで git を動かし、標準出力を返す関数。
 * @param args `commit` に渡す引数。`--quiet` は渡さない。
 * @returns 省略しない SHA。
 */
export function commitIndex(
  git: (args: readonly string[]) => string,
  args: readonly string[],
): string {
  const output = git(["-c", "core.abbrev=no", "commit", ...args]);
  const sha = COMMITTED.exec(output)?.[1];
  if (sha === undefined) throw new Error(`no commit in: ${output}`);
  return sha;
}

export type Snapshots<T> = {
  /** `base` の下の `names` を写しておく。`value` は、戻すときに一緒に返す。 */
  readonly take: (
    key: string,
    base: string,
    names: readonly string[],
    value: T,
  ) => void;
  /**
   * 写しておいたものを `base` の下に置く。`configs` のファイルが指す元のフォルダは、`base` に書き換える。
   * 写しがなければ、何もせずに undefined を返す。
   */
  readonly restore: (
    key: string,
    base: string,
    configs?: readonly string[],
  ) => T | undefined;
};

/**
 * 準備したフォルダの写しを取り、後の試験で使い回す。
 *
 * 試験のファイルが、先頭で1回呼ぶ。写しは、そのファイルの試験が終わったら消す。
 * 試験に渡るのは、いつも新しい写しである。書き換えても、ほかの試験には見えない。
 *
 * @returns 写しを取る操作と、置く操作。
 */
export function useSnapshots<T>(): Snapshots<T> {
  const taken = new Map<
    string,
    { dir: string; base: string; names: readonly string[]; value: T }
  >();
  let root: string;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "git-snapshots-"));
  });

  afterAll(() => {
    taken.clear();
    rmSync(root, { recursive: true, force: true });
  });

  return {
    take(key, base, names, value) {
      const dir = join(root, String(taken.size));
      mkdirSync(dir);
      for (const name of names) {
        cpSync(join(base, name), join(dir, name), { recursive: true });
      }
      taken.set(key, { dir, base, names, value });
    },
    restore(key, base, configs = []) {
      const found = taken.get(key);
      if (found === undefined) return undefined;
      for (const name of found.names) {
        const target = join(base, name);
        rmSync(target, { recursive: true, force: true });
        cpSync(join(found.dir, name), target, { recursive: true });
      }
      for (const config of configs) {
        const path = join(base, config);
        const text = readFileSync(path, "utf8");
        writeFileSync(path, text.replaceAll(found.base, base));
      }
      return found.value;
    },
  };
}
