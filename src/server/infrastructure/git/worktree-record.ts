import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

import { workClonePath } from "@/server/application/run-paths";
import { readPlainFile } from "@/server/infrastructure/git/plain-file";
import { replaceFile } from "@/server/infrastructure/replace-file";

// 揃え直しても残すもの。取り出したサブモジュールの git のフォルダと、参照の履歴。
const KEPT = new Set(["modules", "logs"]);

// 索引を分ける設定のときの、索引の残りを持つファイル。
const SHARED_INDEX = /^sharedindex\.[0-9a-f]+$/;

const SHA = "[0-9a-f]{40}(?:[0-9a-f]{24})?";
const SHA_LINE = new RegExp(`^(${SHA})\\n$`);
const SYMBOLIC_LINE = /^ref: (refs\/.+)\n$/;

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

async function readText(path: string): Promise<string | undefined> {
  return (await readPlainFile(path))?.toString("utf8");
}

/**
 * 作業のフォルダの HEAD を読む。
 *
 * @param record 記録のフォルダ。
 * @returns 指している参照の名前(`refs/heads/main` など)か、コミットの SHA。
 * @throws 読めないか、どちらの形でもなければ。
 */
export async function readHead(
  record: string,
): Promise<{ readonly ref: string } | { readonly sha: string }> {
  const text = (await readText(join(record, "HEAD"))) ?? "";
  const ref = SYMBOLIC_LINE.exec(text)?.[1];
  if (ref !== undefined) return { ref };
  const sha = SHA_LINE.exec(text)?.[1];
  if (sha !== undefined) return { sha };
  throw new Error("the HEAD of the worktree cannot be read");
}

/**
 * 複製の参照を、git を動かさずに読む。
 *
 * git に読ませると、複製の設定も読む。設定にあるコマンドは、参照を解決するだけでも動くことがある
 * (足りないオブジェクトを取りに行く相手の `uploadpack` など)。
 *
 * @param clone 複製のフォルダ。
 * @param ref 参照の名前(`refs/heads/main` など)。
 * @returns 指しているオブジェクトの SHA。なければ undefined。ほかの参照を指す参照も、ないものとする。
 * @throws ふつうのファイルでないものに替わっていれば。
 */
export async function readRef(
  clone: string,
  ref: string,
): Promise<string | undefined> {
  if (ref.split("/").includes("..")) return undefined;
  const loose = await readText(join(clone, ref));
  if (loose !== undefined) return SHA_LINE.exec(loose)?.[1];
  const packed = (await readText(join(clone, "packed-refs"))) ?? "";
  const lines = packed.split("\n").map((line) => line.split(" "));
  const [sha] = lines.find(([, name]) => name === ref) ?? [];
  return SHA_LINE.exec(`${sha}\n`)?.[1];
}

/**
 * 複製のオブジェクトの形式を、参照の SHA の長さから決める。複製の設定は読まない。
 *
 * @param clone 複製のフォルダ。
 */
export async function objectFormatOf(
  clone: string,
): Promise<"sha1" | "sha256"> {
  const packed = (await readText(join(clone, "packed-refs"))) ?? "";
  return /^[0-9a-f]{64} /m.test(packed) ? "sha256" : "sha1";
}

/**
 * 作業のフォルダの索引と、複製の除外のファイルを、ほかのリポジトリへ写す。なければ、写さない。
 *
 * 除外のファイル(`info/exclude`)は、コマンドを動かさない。写さないと、除外したファイルが、変更に見える。
 *
 * @param places 記録のフォルダと、複製のフォルダ。
 * @param view 写す先のリポジトリ。
 * @throws ふつうのファイルでないものに替わっていれば。
 */
export async function copyIndex(
  { record, clone }: { readonly record: string; readonly clone: string },
  view: string,
): Promise<void> {
  const names = await readdir(record);
  const indexes = names.filter(
    (name) => name === "index" || SHARED_INDEX.test(name),
  );
  await mkdir(join(view, "info"), { recursive: true });
  const exclude = join("info", "exclude");
  for (const [folder, name] of [
    ...indexes.map((index) => [record, index] as const),
    [clone, exclude] as const,
  ]) {
    const data = await readPlainFile(join(folder, name));
    if (data !== undefined) await writeFile(join(view, name), data);
  }
}

/**
 * 作業のフォルダの記録を、ブランチにいる、何も途中でない形に書き直す。
 *
 * 途中のマージや rebase の記録、作業のフォルダだけの設定(`config.worktree`)は消える。
 * `.git` と記録が指す場所も書き直すので、作業のコマンドがほかへ向けていても、元に戻る。
 *
 * @param worktree 作業のフォルダの絶対パス。
 * @param branch HEAD が指すブランチの名前。
 * @param index 写す索引のファイル。分けた索引(`core.splitIndex`)でないこと。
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
  await writeFile(join(record, "index"), await readFile(index), { flag: "wx" });
  await rm(pointer, { recursive: true, force: true });
  await replaceFile(pointer, `gitdir: ${record}\n`);
}
