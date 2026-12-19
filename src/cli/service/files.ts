import { Database } from "bun:sqlite";
import { constants } from "node:fs";
import {
  access,
  chmod,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";

import { failure } from "@/cli/errors";
import { toOneLine } from "@/cli/lib/text";
import type { EntryKind, ServiceFiles } from "@/cli/service/host";

// ファイルや親のフォルダがない失敗か。
function isMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}

// 鍵を取るときに、ほかのプロセスが持つ鍵を待つ時間(ミリ秒)。
const LOCK_WAIT_MS = 100;

// ほかのプロセスが鍵を持っている失敗か。
function isBusy(error: unknown): boolean {
  return (
    error instanceof Error && "code" in error && error.code === "SQLITE_BUSY"
  );
}

// 失敗がなければ値を、「ない」ときは undefined を返す。それ以外の失敗は、そのまま投げる。
async function orMissing<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

function kindOf(info: {
  isSymbolicLink: () => boolean;
  isFile: () => boolean;
  isDirectory: () => boolean;
}): EntryKind {
  if (info.isSymbolicLink()) return "symlink";
  if (info.isFile()) return "file";
  return info.isDirectory() ? "directory" : "other";
}

// 終わりから読むときの、1回に読む大きさ。
const BLOCK_BYTES = 64 * 1024;

// 終わりから読む大きさの上限(バイト)。行数がどれだけ大きくても、これを超えて読まない。
const TAIL_LIMIT_BYTES = 8 * 1024 * 1024;

/** `follow` が、ファイルを見に行く間隔の既定(ミリ秒)。 */
const FOLLOW_INTERVAL_MS = 500;

async function tailOf(
  path: string,
  lines: number,
  limitBytes: number,
): Promise<
  | { readonly text: string; readonly end: number; readonly identity: number }
  | undefined
> {
  const handle = await orMissing(() => open(path, "r"));
  if (handle === undefined) return undefined;
  try {
    const { size, ino } = await handle.stat();
    const chunks: Buffer[] = [];
    let position = size;
    let newlines = 0;
    // 先頭の行は、途中から読んだ欠けた行かもしれない。欠けた行を含めないよう、改行が `lines` 個を超えるまで読む。
    // ただし、読むのは `limitBytes` までである。
    while (position > 0 && newlines <= lines && size - position < limitBytes) {
      const length = Math.min(
        BLOCK_BYTES,
        position,
        limitBytes - (size - position),
      );
      position -= length;
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, position);
      chunks.unshift(buffer);
      for (const byte of buffer) if (byte === 0x0a) newlines += 1;
    }
    const text = new TextDecoder().decode(Buffer.concat(chunks));
    const pieces = text === "" ? [] : text.split("\n");
    if (text.endsWith("\n")) pieces.pop();
    // ファイルの途中から読み始めたなら、先頭の行は欠けているので、捨てる。
    if (position > 0) pieces.shift();
    const picked = pieces.slice(-lines);
    return {
      text: picked.length === 0 ? "" : `${picked.join("\n")}\n`,
      end: size,
      identity: ino,
    };
  } finally {
    await handle.close();
  }
}

// 同じフォルダの一時ファイルに書いて、置き換える。読む側が、書きかけを見ないため。
async function writeAtomic(
  path: string,
  data: string | Uint8Array,
  mode: number,
): Promise<void> {
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, data, { mode });
    // umask に削られた分を、戻す。
    await chmod(temporary, mode);
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/** `createFiles` のオプション。 */
type FilesOptions = {
  /** `follow` を止める合図。本物の `afkctl` は渡さず、Ctrl-C で終える。 */
  readonly signal?: AbortSignal;
  /** `follow` が、ファイルを見に行く間隔(ミリ秒)。 */
  readonly intervalMs?: number;
  /** `tail` が読む大きさの上限(バイト)。テストが縮める。 */
  readonly tailLimitBytes?: number;
};

/**
 * ミリ秒、待つ。合図が出たら、すぐに終わる。
 *
 * @param ms 待つ時間。
 * @param signal 待つのをやめる合図。
 */
export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted === true) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}

async function followFile(
  path: string,
  from: number,
  start: number | undefined,
  write: (text: string) => void,
  options: FilesOptions,
): Promise<void> {
  const decoder = new TextDecoder();
  let offset = from;
  // 位置を測ったファイルから、続ける。読む前に別のファイルに替わっていたら、最初の確認で見つける。
  let identity = start;
  while (options.signal?.aborted !== true) {
    const info = await orMissing(() => stat(path));
    if (info !== undefined) {
      // 別のファイルに替わった(退避して作り直した)か、切り詰められたら、先頭から読む。
      if (
        (identity !== undefined && info.ino !== identity) ||
        info.size < offset
      ) {
        offset = 0;
      }
      identity = info.ino;
      if (info.size > offset) {
        const handle = await open(path, "r");
        try {
          const buffer = Buffer.alloc(info.size - offset);
          const { bytesRead } = await handle.read(
            buffer,
            0,
            buffer.length,
            offset,
          );
          offset += bytesRead;
          write(
            decoder.decode(buffer.subarray(0, bytesRead), { stream: true }),
          );
        } finally {
          await handle.close();
        }
      }
    }
    await pause(options.intervalMs ?? FOLLOW_INTERVAL_MS, options.signal);
  }
}

/**
 * 本物のファイルの入出力を作る。
 *
 * @param options `signal` と `intervalMs` は、`follow` を止めるのと、間隔を縮めるのに、テストが使う。
 */
export function createFiles(options: FilesOptions = {}): ServiceFiles {
  return {
    readText: (path) => orMissing(() => readFile(path, "utf8")),
    writeText: (path, text, mode) => writeAtomic(path, text, mode),
    readBytes: async (path) => {
      const bytes = await orMissing(() => readFile(path));
      return bytes === undefined ? undefined : new Uint8Array(bytes);
    },
    writeBytes: (path, bytes, mode) => writeAtomic(path, bytes, mode),
    async makeDir(path, mode) {
      await mkdir(path, { recursive: true, mode });
    },
    async lockExclusive(path) {
      // 権限を 0600 にして、なければ作る。SQLite が作ると、umask 次第の権限になる。
      await writeFile(path, "", { mode: 0o600, flag: "a" });
      const database = new Database(path);
      try {
        // 短く待つ。0 だと、同時に始まった操作が、互いの共有ロックに阻まれて、全員が断られることがある。
        // 持ち主がいるときも、この時間のあとで、SQLITE_BUSY になる。
        database.run(`PRAGMA busy_timeout = ${LOCK_WAIT_MS}`);
        // 書かなくても、排他の鍵は取れる。ジャーナルは、既定の rollback journal(WAL にしない)。
        database.run("BEGIN EXCLUSIVE");
      } catch (error) {
        database.close();
        if (isBusy(error)) return undefined;
        throw failure(
          "サービスの操作の鍵のファイルを使えません。",
          [
            `鍵のファイル: ${toOneLine(path)}`,
            "ほかの afkctl の操作が動いていなければ、このファイルを消してください。",
          ].join("\n"),
        );
      }
      return {
        release: async () => {
          // 閉じれば、取り消されて、鍵が外れる。
          database.close();
        },
      };
    },
    async remove(path) {
      await rm(path, { force: true });
    },
    async removeTree(path) {
      await rm(path, { recursive: true, force: true });
    },
    rename,
    async size(path) {
      return (await orMissing(() => stat(path)))?.size;
    },
    async isExecutable(path) {
      const info = await orMissing(() => stat(path));
      if (info === undefined || !info.isFile()) return false;
      try {
        await access(path, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    },
    listDirectory: (path) => orMissing(() => readdir(path)),
    async isFile(path) {
      return (await orMissing(() => stat(path)))?.isFile() === true;
    },
    async isDirectory(path) {
      return (await orMissing(() => stat(path)))?.isDirectory() === true;
    },
    async isWritableDirectory(path) {
      const info = await orMissing(() => stat(path));
      if (info === undefined || !info.isDirectory()) return false;
      try {
        await access(path, constants.W_OK);
        return true;
      } catch {
        return false;
      }
    },
    async entryKind(path) {
      const info = await orMissing(() => lstat(path));
      return info === undefined ? undefined : kindOf(info);
    },
    async realPath(path) {
      try {
        return await realpath(path);
      } catch {
        // ない、リンクが切れている、リンクが輪になっている、のどれも、「たどれない」として扱う。
        return undefined;
      }
    },
    async makeSymlink(target, path) {
      await symlink(target, path);
    },
    tail: (path, lines) =>
      tailOf(path, lines, options.tailLimitBytes ?? TAIL_LIMIT_BYTES),
    follow: (path, from, identity, write) =>
      followFile(path, from, identity, write, options),
  };
}
