import { appendFileSync, existsSync, lstatSync, mkdirSync } from "node:fs";
import { cp, readdir, rm } from "node:fs/promises";
import { basename, join, relative } from "node:path";

import { readPlainFile } from "@/server/infrastructure/git/plain-file";
import { replaceFile } from "@/server/infrastructure/replace-file";

// 設定の値。`"` と `\` のほかは、そのまま書ける。
function quoted(value: string): string {
  return `"${value.replace(/["\\]/g, String.raw`\$&`)}"`;
}

/**
 * リポジトリの設定のファイルに書く、origin の URL の文を作る。
 *
 * @param url origin の URL。
 */
export function originSetting(url: string): string {
  return `[remote "origin"]\n\turl = ${quoted(url)}\n`;
}

/**
 * 作ったばかりの、作業ごとの複製に、設定と、フックを入れる道具が使うフォルダを足す。
 *
 * @param workClone `git init --bare --template=` で作った、作業ごとの複製。
 * @param url origin の URL。コマンドとエージェントが、リポジトリの名前を知るために読む。ファクトリーは読まない。
 */
export function prepareWorkClone(workClone: string, url: string): void {
  // 囲いの中からは、`info` を作れない。
  for (const folder of ["hooks", "info"]) mkdirSync(join(workClone, folder));
  // 自動の gc は、ほかのコマンドの書き込みと重なる。
  appendFileSync(
    join(workClone, "config"),
    `${originSetting(url)}[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n`,
  );
}

// 写している間に、ほかの実行の fetch が作って消す、書きかけのファイル。
const UNFINISHED = /^tmp_|\.(lock|keep)$/;

// 消えるファイルに当たったときに、写し直す回数。
const COPY_ATTEMPTS = 5;

/**
 * 共有の複製のオブジェクトを、作業ごとの複製に写す。もうあるものは、そのまま残す。
 *
 * macOS では、ファイルシステムの写し(clonefile)になるので、大きい履歴でもすぐに終わり、書き換えるまで場所を取らない。
 * 借りる形(`objects/info/alternates`)にしないのは、ほかの場所を読むリポジトリを断る道具があるため(betterleaks 2)。
 * ハードリンクにもしない。作業のコマンドが、共有の複製の中身を書き換えられるため。
 *
 * 写している間に、ほかの実行が、共有の複製に fetch することがある。書きかけのファイルは写さず、途中で消えたファイルに当たれば、写し直す。
 *
 * @param shared 共有の複製のフォルダ。
 * @param workClone 作業ごとの複製のフォルダ。
 * @param copy フォルダを写す関数。テストが、途中の失敗を起こすために替える。
 */
export async function copyObjects(
  shared: string,
  workClone: string,
  copy: typeof cp = cp,
): Promise<void> {
  for (let left = COPY_ATTEMPTS; ; left -= 1) {
    try {
      await copy(join(shared, "objects"), join(workClone, "objects"), {
        recursive: true,
        force: false,
        filter: (source) => !UNFINISHED.test(basename(source)),
      });
      return;
    } catch (error) {
      if (left <= 1 || !isMissing(error)) throw error;
    }
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/**
 * 作業ごとの複製の参照のうち、`isShared` に当たるものを、`refs` に入れ替える。ほかの参照は残す。
 *
 * git のコマンドではなく、`packed-refs` に書く。大文字と小文字だけが違うタグを、macOS のファイルシステムでも持てるため。
 * 作業のコマンドが取り直した参照は、`refs/` の下のファイルにあり、git はそちらを先に読む。`replaced` のものは消す。
 *
 * @param workClone 作業ごとの複製のフォルダ。
 * @param refs 参照の名前から SHA への表。SHA のオブジェクトは、もう写してあること。
 * @param replaced 共有の複製から写す参照の名前。`/` で終わるものは、その下のすべて。
 */
export async function writeSharedRefs(
  workClone: string,
  refs: ReadonlyMap<string, string>,
  replaced: readonly string[],
): Promise<void> {
  const isShared = (ref: string) =>
    replaced.some((name) =>
      name.endsWith("/") ? ref.startsWith(name) : ref === name,
    );
  const file = join(workClone, "packed-refs");
  const before = await readPlainFile(file);
  const kept = (before?.toString("utf8") ?? "")
    .split("\n")
    // `#` は見出し、`^` は、注釈付きのタグが指す先の控えである。控えがなければ、git はオブジェクトを読む。
    .filter((line) => /^[0-9a-f]/.test(line))
    .filter((line) => !isShared(line.slice(line.indexOf(" ") + 1)));
  const shared = [...refs].map(([ref, sha]) => `${sha} ${ref}`);
  await replaceFile(file, `${[...kept, ...shared].join("\n")}\n`);
  for (const name of replaced) {
    await rm(join(workClone, name), { recursive: true, force: true });
  }
}

// 作業のフォルダで取り出した、サブモジュールの git のフォルダの置き場。
const SUBMODULES = /^worktrees\/[^/]+\/modules\//;

// `folder` の中の `hooks` が、フックの置き場か。複製のものと、サブモジュールのものがある。
// 名前だけでは決めない。参照の置き場(`refs/heads/hooks` など)と、`hooks` で終わる名前のサブモジュールを、当てないため。
function holdsHooks(workClone: string, folder: string): boolean {
  if (folder === workClone) return true;
  return (
    SUBMODULES.test(relative(workClone, folder)) &&
    ["HEAD", "objects"].every((name) => existsSync(join(folder, name)))
  );
}

// 作業ごとの複製の中にある、最初に見つけたリンクのパス。リンクの先には入らない。入ると、輪になったリンクや、ディスクの全体を、数え続ける。
async function findLink(
  workClone: string,
  folder: string,
): Promise<string | undefined> {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (entry.name === "hooks" && holdsHooks(workClone, folder)) continue;
    const path = join(folder, entry.name);
    if (entry.isSymbolicLink()) return path;
    const found = entry.isDirectory()
      ? await findLink(workClone, path)
      : undefined;
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * 作業ごとの複製が、自分の中だけで閉じていることを確かめる。
 *
 * 作業のコマンドは、作業ごとの複製の中を書き換えられる。次のどちらも、囲いや VM の外で動く、ファクトリーの git に効く。
 * - ほかのリポジトリのオブジェクトを読ませると、中からは読めない中身が、push するコミットに入りうる
 * - 参照や記録のファイルをリンクに替えると、ファクトリーの git が、リンクの先に書く
 *
 * フックの置き場の中は見ない。フックをリンクで入れる道具があり、ファクトリーの git は、フックを読まないため。
 *
 * @param workClone 作業ごとの複製のフォルダ。
 * @throws 複製がないか、中にリンクがあるか、ほかのリポジトリのオブジェクトを借りていれば。
 */
export async function requireSelfContained(workClone: string): Promise<void> {
  if (!existsSync(workClone))
    throw new Error("the clone of the run is missing");
  const link = lstatSync(workClone).isSymbolicLink()
    ? workClone
    : await findLink(workClone, workClone);
  if (link !== undefined) {
    throw new Error(`the clone of the run has a link: ${link}`);
  }
  if (existsSync(join(workClone, "objects", "info", "alternates"))) {
    throw new Error("the clone of the run borrows from another repository");
  }
}
