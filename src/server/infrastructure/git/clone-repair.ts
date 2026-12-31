import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";

// 複製が壊れている印。複製の隣に置く。複製の中に置くと、囲いの中のコマンドが消せるため。
const BROKEN_SUFFIX = ".broken";

// loose のオブジェクトを開いた大きさの上限(バイト)。GitHub が受けないほど大きいものは、作業に使わないので移さない。
const MAX_LOOSE_BYTES = 512 * 1024 * 1024;

/**
 * 複製が壊れている印を付ける。次の `sync` が、複製を立て直す。
 *
 * ファイルに書くのは、サーバーを起こし直しても、同じ複製で実行をもう1つ失敗させないため。
 *
 * @param repo bare の複製のフォルダ。
 */
export function markBroken(repo: string): void {
  writeFileSync(`${repo}${BROKEN_SUFFIX}`, "");
}

/**
 * 複製が壊れている印があるかを返す。
 *
 * @param repo bare の複製のフォルダ。
 */
export function isMarkedBroken(repo: string): boolean {
  return existsSync(`${repo}${BROKEN_SUFFIX}`);
}

/**
 * 複製が壊れている印を外す。
 *
 * @param repo bare の複製のフォルダ。
 */
export function clearBroken(repo: string): void {
  rmSync(`${repo}${BROKEN_SUFFIX}`, { force: true });
}

/**
 * 複製のオブジェクトの置き場を、取り込み直したものに入れ替える。
 *
 * 参照、worktree の記録、設定は、そのまま残る。ほかの実行の作業のフォルダが、複製の場所を指しているため。
 *
 * @param repo bare の複製のフォルダ。
 * @param fresh 取り込み直した bare の複製のフォルダ。
 * @returns 外した、前の置き場。`fresh` の中にあるので、`fresh` と一緒に消える。前の置き場がなかったときは、ないフォルダのパス。
 */
export function swapObjects(repo: string, fresh: string): string {
  const live = join(repo, "objects");
  const replaced = join(fresh, "replaced-objects");
  // リンクに替えられていれば、リンクそのものを外す。
  if (lstatSync(live, { throwIfNoEntry: false }) !== undefined) {
    renameSync(live, replaced);
  }
  try {
    renameSync(join(fresh, "objects"), live);
  } catch (error) {
    // 置き場のない複製を残さない。
    if (existsSync(replaced)) renameSync(replaced, live);
    throw error;
  }
  return replaced;
}

// リンクをたどらずに、フォルダの中の名前を返す。フォルダでなければ空。
// リンクをたどると、ほかのリポジトリのオブジェクトを、この複製に写してしまうため。
function namesIn(dir: string): string[] {
  return lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() === true
    ? readdirSync(dir)
    : [];
}

function isPlainFile(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isFile() === true;
}

// loose のオブジェクトの中身が、名前の ID と合うか。開けないものも、合わないものとして扱う。
function isGenuineLoose(data: Uint8Array, oid: string): boolean {
  try {
    const opened = inflateSync(data, { maxOutputLength: MAX_LOOSE_BYTES });
    const hasher = new Bun.CryptoHasher(oid.length === 64 ? "sha256" : "sha1");
    return hasher.update(opened).digest("hex") === oid;
  } catch {
    return false;
  }
}

/**
 * 外した置き場の loose のオブジェクトのうち、中身が ID と合うものだけを、複製に移す。
 *
 * push していないコミットは、origin から取り込み直せないため。
 *
 * @param replaced 外した置き場(`swapObjects`)。
 * @param repo bare の複製のフォルダ。
 */
export async function keepGenuineLoose(
  replaced: string,
  repo: string,
): Promise<void> {
  for (const prefix of namesIn(replaced)) {
    if (!/^[0-9a-f]{2}$/.test(prefix)) continue;
    const folder = join(repo, "objects", prefix);
    for (const name of namesIn(join(replaced, prefix))) {
      const from = join(replaced, prefix, name);
      const to = join(folder, name);
      if (!isPlainFile(from) || existsSync(to)) continue;
      const data = await Bun.file(from).bytes();
      if (!isGenuineLoose(data, `${prefix}${name}`)) continue;
      mkdirSync(folder, { recursive: true });
      // 書きかけのファイルを、ほかの実行の git に読ませない。確かめたバイトを書き、元のファイルは読み直さない。
      const partial = `${to}.${crypto.randomUUID()}`;
      writeFileSync(partial, data);
      chmodSync(partial, 0o444);
      renameSync(partial, to);
    }
  }
}

/**
 * 外した置き場の、pack のファイルを返す。
 *
 * 索引(`.idx`)は、どの ID がどの中身かを偽れるので、使わない。中身から ID を求め直す `git unpack-objects` に渡す。
 *
 * @param replaced 外した置き場(`swapObjects`)。
 * @returns `.pack` のファイルのパス。
 */
export function replacedPacks(replaced: string): string[] {
  const folder = join(replaced, "pack");
  return namesIn(folder)
    .filter((name) => name.endsWith(".pack"))
    .map((name) => join(folder, name))
    .filter(isPlainFile);
}
