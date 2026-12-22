// ミューテーションテストの道具を試す、一時フォルダの小さなリポジトリ。

import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  runTestGit,
  testGitEnv,
} from "@/server/infrastructure/git/test-git.test-support";

type Files = Readonly<Record<string, string>>;

/** 試しのリポジトリ。`base` が起点で、HEAD がその次のコミットである。 */
export type TestRepository = {
  readonly root: string;
  readonly base: string;
  /** 報告を書かせる場所。リポジトリの外にある。 */
  readonly reportPath: string;
  /** 道具とその子に見せる、空の一時フォルダ。 */
  readonly tmp: string;
  readonly git: (...args: string[]) => string;
  readonly remove: () => void;
};

/**
 * 2つのコミットを持つリポジトリを作る。
 *
 * @param before 起点のファイル。
 * @param after 次のコミットで足すか変えるファイル。
 * @returns 作ったリポジトリ。使い終えたら `remove` を呼ぶ。
 */
export async function createRepository(
  before: Files,
  after: Files,
): Promise<TestRepository> {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), "mutation-test-"));
  const root = join(folder, "repo");
  const tmp = join(folder, "tmp");
  mkdirSync(root);
  mkdirSync(tmp);
  const git = (...args: string[]) =>
    runTestGit(args, { cwd: root, env: testGitEnv(folder) });
  const commit = async (files: Files) => {
    for (const [path, text] of Object.entries(files)) {
      await Bun.write(join(root, path), text);
    }
    git("add", "-A");
    git("commit", "-q", "-m", "change");
  };
  git("init", "-q");
  await commit(before);
  const base = git("rev-parse", "HEAD").trim();
  await commit(after);
  return {
    root,
    base,
    reportPath: join(folder, "report.json"),
    tmp,
    git,
    remove: () => rmSync(folder, { recursive: true, force: true }),
  };
}

/**
 * プロセスが動いているか。
 *
 * @param pid 調べる pid。
 */
export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
