/**
 * サーバーごとのアクセスキー。
 *
 * ポートごとに1つのファイルを、`<置き場>/access-keys/<ポート>` に置く。
 * 置き場は `resolveDataHome` で、`NODE_ENV` と `AFKTORY_DATA_DIR` では変わらない(Claude のログインと同じ)。
 * CLI が同じ場所を読む(`src/cli/access-key.ts`)。食い違いは `src/cli/access-key-parity.medium.test.ts` が見つける。
 * 鍵の値は、ログにも、エラーの文にも書かない。
 *
 * デバイスへの通知の鍵(`pushKeyPath`)も、同じ形と権限のファイルなので、`ensureAccessKey` で作る。
 */

import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { APP_NAME } from "@/server/domain/app-name";

const KEY_BYTES = 32;

// 32バイトの base64url は43文字である。終わりの改行は、あってもなくてもよい。
const KEY_FILE = /^([A-Za-z0-9_-]{43})\n?$/;

// 同時に始まったサーバーの、鍵を作る順番を待つ時間の上限(ミリ秒)。
const LOCK_WAIT_MS = 5000;

/**
 * アクセスキーのファイルの場所。
 *
 * @param dataHome `resolveDataHome` が決めた置き場の絶対パス。
 * @param port サーバーが待ち受けるポート。
 */
export function accessKeyPath(dataHome: string, port: number): string {
  return join(dataHome, "access-keys", String(port));
}

// あるのに通常のファイルでなければ断る。リンクをたどると、ほかのファイルの権限と中身を書き換えうる。
function isExistingFile(path: string): boolean {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (info === undefined) return false;
  if (!info.isFile()) {
    throw new Error(
      `The key path is not a regular file: ${path}. Delete it and start again.`,
    );
  }
  return true;
}

// 今ある鍵を読み、権限を 0600 に直す。ファイルがないか、形が違えば undefined。
function readExisting(path: string): string | undefined {
  if (!isExistingFile(path)) return undefined;
  chmodSync(path, 0o600);
  return KEY_FILE.exec(readFileSync(path, "utf8"))?.[1];
}

// 同じフォルダの一時ファイルに書いてから置き換えるので、読む側は、書きかけを見ない。
function writeNew(path: string): string {
  const key = randomBytes(KEY_BYTES).toString("base64url");
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    rmSync(temporary, { force: true });
    writeFileSync(temporary, `${key}\n`, { flag: "wx", mode: 0o600 });
    // umask に削られた分を、戻す。
    chmodSync(temporary, 0o600);
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
  return key;
}

// 排他ロックを取った接続を返す。閉じれば、ロックは外れる。
function takeLock(lockPath: string, waitMs: number): Database {
  isExistingFile(lockPath);
  let lock: Database | undefined;
  try {
    lock = new Database(lockPath);
    chmodSync(lockPath, 0o600);
    lock.run(`PRAGMA busy_timeout = ${waitMs}`);
    lock.run("BEGIN EXCLUSIVE");
    return lock;
  } catch (error) {
    lock?.close();
    throw new Error(
      `The lock file cannot be used: ${lockPath}. Delete it and start again.`,
      { cause: error },
    );
  }
}

/**
 * アクセスキーを読む。なければ作る。
 *
 * フォルダは 0700、ファイルは 0600 にする。形の合わないファイルは、作り直す。
 * 読んでから書くまでを、フォルダの鍵のファイル(`.lock`)の排他ロックの中で行う。
 * 同時に始まったサーバーが、互いの鍵を上書きしないためである。
 *
 * @param path `accessKeyPath` か `pushKeyPath` が決めた場所。
 * @param options `lockWaitMs` は、鍵のファイルを待つ時間の上限(ミリ秒)。テストが縮める。
 * @returns ファイルにある鍵。
 * @throws {Error} 通常のファイルとフォルダでないものがあるとき、鍵のファイルを使えないとき、作れないとき。
 */
export function ensureAccessKey(
  path: string,
  options: { readonly lockWaitMs?: number } = {},
): string {
  const folder = dirname(path);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  // リンクの先のフォルダの権限を、書き換えない。
  if (!lstatSync(folder).isDirectory()) {
    throw new Error(
      `The key folder is not a folder: ${folder}. Delete it and start again.`,
    );
  }
  chmodSync(folder, 0o700);
  const lock = takeLock(
    join(folder, ".lock"),
    options.lockWaitMs ?? LOCK_WAIT_MS,
  );
  try {
    return readExisting(path) ?? writeNew(path);
  } finally {
    lock.close();
  }
}

// 終わるときに消すパスを置く場所。`bun --hot` が `main.ts` を評価し直しても残る。
const REMOVAL_SLOT = Symbol.for(`${APP_NAME}.access-key-removal`);

/**
 * プロセスが終わるときに、アクセスキーを消す。
 *
 * OS がポートを選ぶ起動(`PORT=0`)の鍵が、起動のたびに増えないようにするためである。
 * 強制終了では、消えずに残る。
 *
 * @param host 評価し直しの間も残るオブジェクト(`globalThis`)。
 * @param path 消す鍵のファイル。
 * @param onExit 終わるときに呼ぶ関数を登録する。`host` ごとに1回だけ呼ぶ。
 */
export function removeAccessKeyOnExit(
  host: object,
  path: string,
  onExit: (listener: () => void) => void,
): void {
  const stored: unknown = Reflect.get(host, REMOVAL_SLOT);
  if (stored instanceof Set) {
    stored.add(path);
    return;
  }
  const paths = new Set([path]);
  Reflect.set(host, REMOVAL_SLOT, paths);
  onExit(() => {
    for (const each of paths) {
      try {
        rmSync(each, { force: true });
      } catch {
        // 後片づけなので、終わりを妨げない。
      }
    }
  });
}
