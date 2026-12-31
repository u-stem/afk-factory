import { readFileSync } from "node:fs";
import { copyFile, mkdir, readdir, rm } from "node:fs/promises";
import { basename, join } from "node:path";

import { workClonePath } from "@/server/application/run-paths";
import { replaceFile } from "@/server/infrastructure/replace-file";

// 揃え直しても残すもの。取り出したサブモジュールの git のフォルダと、参照の履歴。
const KEPT = new Set(["modules", "logs"]);

const SYMBOLIC_HEAD = /^ref: (refs\/.+)\n$/;
const DETACHED_HEAD = /^([0-9a-f]{40}(?:[0-9a-f]{24})?)\n$/;

/**
 * 作業のフォルダの、git の記録(HEAD、索引など)を置くフォルダを返す。
 *
 * 作業のフォルダの `.git` は読まない。作業のコマンドが、ほかのリポジトリを指すように書き換えられるため。
 * 作業ごとの複製には、作業のフォルダが1つしかないので、名前は、いつも作業のフォルダの名前になる。
 *
 * @param worktree 作業のフォルダの絶対パス。
 */
export function recordOf(worktree: string): string {
  return join(workClonePath(worktree), "worktrees", basename(worktree));
}

/**
 * 作業のフォルダの HEAD を読む。
 *
 * @param record 記録のフォルダ。
 * @returns 指している参照の名前(`refs/heads/main` など)か、コミットの SHA。
 * @throws 読めないか、どちらの形でもなければ。
 */
export function readHead(
  record: string,
): { readonly ref: string } | { readonly sha: string } {
  const text = readFileSync(join(record, "HEAD"), "utf8");
  const ref = SYMBOLIC_HEAD.exec(text)?.[1];
  if (ref !== undefined) return { ref };
  const sha = DETACHED_HEAD.exec(text)?.[1];
  if (sha !== undefined) return { sha };
  throw new Error("the HEAD of the worktree cannot be read");
}

/**
 * 作業のフォルダの記録を、ブランチにいる、何も途中でない形に書き直す。
 *
 * 途中のマージや rebase の記録、作業のフォルダだけの設定(`config.worktree`)は消える。
 * `.git` と記録が指す場所も書き直すので、作業のコマンドがほかへ向けていても、元に戻る。
 *
 * @param worktree 作業のフォルダの絶対パス。
 * @param branch HEAD が指すブランチの名前。
 * @param index 写す索引のファイル。あること。
 */
export async function settleRecord(
  worktree: string,
  branch: string,
  index: string,
): Promise<void> {
  const record = recordOf(worktree);
  await mkdir(record, { recursive: true });
  for (const name of await readdir(record)) {
    if (!KEPT.has(name)) {
      await rm(join(record, name), { recursive: true, force: true });
    }
  }
  const pointer = join(worktree, ".git");
  await replaceFile(join(record, "HEAD"), `ref: refs/heads/${branch}\n`);
  await replaceFile(join(record, "commondir"), "../..\n");
  await replaceFile(join(record, "gitdir"), `${pointer}\n`);
  await copyFile(index, join(record, "index"));
  await rm(pointer, { recursive: true, force: true });
  await replaceFile(pointer, `gitdir: ${record}\n`);
}
