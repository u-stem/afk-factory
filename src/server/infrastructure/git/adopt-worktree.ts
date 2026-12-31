import {
  cpSync,
  existsSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

import { isFullName } from "@/server/domain/repository-name";
import { cloneDir } from "@/server/infrastructure/git/clone-path";

// 作業のフォルダの `.git` のファイルが指す、git の記録のフォルダ。
const POINTER = /^gitdir: (.+)$/m;

// 記録の `HEAD` が指すブランチ。
const HEAD_BRANCH = /^ref: refs\/heads\/(.+)$/m;

/** 前の版が共有の複製に作った、作業のフォルダの記録。 */
export type SharedRecord = {
  readonly fullName: string;
  /** git の記録のフォルダ(`<共有の複製>/worktrees/<名前>`)。 */
  readonly record: string;
  /** 作業中のブランチ。HEAD がブランチを指していなければ undefined。 */
  readonly branch: string | undefined;
};

/**
 * 作業のフォルダの git の記録が、共有の複製にあれば、それを返す。
 *
 * @param worktree 作業のフォルダの絶対パス。
 * @param reposDir 共有の複製を置くフォルダ。
 * @returns 作業のフォルダがないか、記録が共有の複製になければ undefined。
 */
export function sharedRecordOf(
  worktree: string,
  reposDir: string,
): SharedRecord | undefined {
  const file = join(worktree, ".git");
  if (!existsSync(file)) return undefined;
  const record = POINTER.exec(readFileSync(file, "utf8"))?.[1];
  if (record === undefined) return undefined;
  const shared = dirname(dirname(record));
  const fullName = `${basename(dirname(shared))}/${basename(shared, ".git")}`;
  if (!isFullName(fullName) || !isSame(shared, cloneDir(reposDir, fullName))) {
    return undefined;
  }
  // 作業のコマンドは、`.git` のファイルを書き換えられる。ほかの場所を、記録として移して消さないよう、記録の側からも確かめる。
  const back = readFileSync(join(record, "gitdir"), "utf8").trim();
  if (
    record !== join(shared, "worktrees", basename(record)) ||
    !isSame(back, file)
  ) {
    throw new Error("the record of the worktree does not belong to it");
  }
  const head = readFileSync(join(record, "HEAD"), "utf8");
  return { fullName, record, branch: HEAD_BRANCH.exec(head)?.[1] };
}

// 同じフォルダが、リンクをたどる前と後の、2つのパスを持つことがある(macOS の一時フォルダなど)。
function isSame(one: string, other: string): boolean {
  return existsSync(other) && realpathSync(one) === realpathSync(other);
}

/**
 * 作業のフォルダの git の記録を、作業ごとの複製に移す。
 *
 * 途中で止まっても、`.git` のファイルを書き換えるまでは、前の記録のまま使える。
 *
 * @param worktree 作業のフォルダの絶対パス。
 * @param record 前の記録のフォルダ。
 * @param workClone 作業ごとの複製のフォルダ。
 */
export function moveRecord(
  worktree: string,
  record: string,
  workClone: string,
): void {
  const moved = join(workClone, "worktrees", basename(record));
  cpSync(record, moved, { recursive: true });
  writeFileSync(join(worktree, ".git"), `gitdir: ${moved}\n`);
  rmSync(record, { recursive: true });
}
