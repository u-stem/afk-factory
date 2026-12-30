/**
 * 1つの DB を使うサーバーが、鍵を持っているかを、調べる。
 *
 * サーバーの鍵(`src/server/infrastructure/db/database-lock.ts`)の、読み取りの写しである。
 * CLI は、サーバーの内側を import できないので、鍵の場所の決め方と、持ち主の読み方と、終了コードを写している。
 * 食い違いは、`data-lock.medium.test.ts` が見つける。
 *
 * 鍵は、取らない。鍵のファイルを読み取り専用で開き、共有ロックを一瞬だけ求める。
 * サーバーが排他ロックを持っていれば、求めは「使用中」で断られる。
 * 鍵のファイルがなければ、鍵を持つサーバーはいない。書き込まず、作らない。
 */

import { Database } from "bun:sqlite";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { z } from "zod";

import { toOneLine } from "@/cli/lib/text";

/**
 * 別のサーバーが DB を使っているために、サーバーが起動を断ったときの終了コード。
 * `src/server/infrastructure/db/database-lock.ts` の `DATA_LOCKED_EXIT_CODE` の写しである。
 */
export const DATA_LOCKED_EXIT_CODE = 75;

/**
 * DB の隣の鍵のファイルの場所。
 *
 * @param databasePath 実体をたどった DB の場所。
 */
export function lockPathOf(databasePath: string): string {
  return `${databasePath}.lock`;
}

/**
 * 鍵の持ち主が書くファイルの場所。
 *
 * @param databasePath 実体をたどった DB の場所。
 */
export function holderPathOf(databasePath: string): string {
  return `${lockPathOf(databasePath)}.json`;
}

// 持ち主が書く情報。サーバーの `holderSchema` の写し。読めないものは、持ち主が分からないものとして扱う。
const holderSchema = z.object({
  pid: z.number().int().positive(),
  startedAt: z.iso.datetime(),
  port: z.number().int().min(0).max(65535).nullable(),
  checkout: z.string(),
  tag: z.string().nullable(),
  commit: z.string().nullable(),
});

/** 鍵の持ち主が書く情報。 */
export type DataHolder = z.infer<typeof holderSchema>;

/**
 * 持ち主のファイルの中身を読む。
 *
 * @param text ファイルの中身。
 * @returns 読めた持ち主。JSON でない、形が違うときは undefined。
 */
export function parseHolder(text: string): DataHolder | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = holderSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/**
 * 持ち主を、人が読む1行にする。ファイルから読んだ値は、端末の制御に使える文字を除く。
 *
 * @param holder 持ち主。分からなければ undefined。
 */
export function holderText(holder: DataHolder | undefined): string {
  if (holder === undefined) return "使っているプロセスは分かりません";
  return [
    `pid ${holder.pid}`,
    ...(holder.port === null ? [] : [`ポート ${holder.port}`]),
    `チェックアウト ${toOneLine(holder.checkout)}`,
    `開始 ${toOneLine(holder.startedAt)}`,
  ].join("、");
}

/**
 * 鍵を持つサーバーがいるかの、調べた結果。
 *
 * - `free`: 鍵を持つサーバーはいない
 * - `held`: 鍵を持つサーバーがいる。`holder` は、そのサーバーが書いた情報で、読めなければ undefined
 * - `unknown`: 調べられなかった(鍵のファイルを開けない、など)
 */
export type DataLockState =
  | { readonly kind: "free" }
  | { readonly kind: "held"; readonly holder: DataHolder | undefined }
  | { readonly kind: "unknown" };

// サーバーの `canonicalDatabasePath` と同じ決め方。親のフォルダがなければ、鍵もないので、undefined。
export function canonicalPath(databasePath: string): string | undefined {
  try {
    return realpathSync(databasePath);
  } catch {
    // DB がまだない。親だけをたどる。
  }
  try {
    return join(realpathSync(dirname(databasePath)), basename(databasePath));
  } catch {
    return undefined;
  }
}

// サーバーの `isProcessAlive` の写し。権限がなくて信号を送れないとき(EPERM)は、生きているものとする。
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(
      error instanceof Error &&
      "code" in error &&
      error.code === "ESRCH"
    );
  }
}

// 持ち主の情報を読み、その pid が生きているときだけ返す。死んだプロセスの残りは、持ち主として示さない。
function readHolder(databasePath: string): DataHolder | undefined {
  try {
    const holder = parseHolder(
      readFileSync(holderPathOf(databasePath), "utf8"),
    );
    return holder !== undefined && isProcessAlive(holder.pid)
      ? holder
      : undefined;
  } catch {
    return undefined;
  }
}

function isBusy(error: unknown): boolean {
  return (
    error instanceof Error && "code" in error && error.code === "SQLITE_BUSY"
  );
}

/**
 * DB の鍵を、サーバーが持っているかを調べる。鍵は取らず、何も書かず、何も作らない。
 *
 * 調べる間だけ、共有ロックを求める。その間に起動したサーバーは、「使用中」で断られることがある。
 * 断られたサーバーは、持ち主が分からないという案内を出すだけで、起動し直せば取れる。
 *
 * @param databasePath サービスが使う DB の場所。
 */
export function probeDataLock(databasePath: string): DataLockState {
  const target = canonicalPath(databasePath);
  if (target === undefined || !existsSync(lockPathOf(target))) {
    return { kind: "free" };
  }
  let connection: Database | undefined;
  try {
    connection = new Database(lockPathOf(target), { readonly: true });
    // 待たない。持ち主の終わりを待つと、コマンドが止まる。
    connection.run("PRAGMA busy_timeout = 0");
    connection.run("BEGIN");
    connection.query("SELECT count(*) FROM sqlite_master").get();
    connection.run("ROLLBACK");
    return { kind: "free" };
  } catch (error) {
    return isBusy(error)
      ? { kind: "held", holder: readHolder(target) }
      : { kind: "unknown" };
  } finally {
    connection?.close();
  }
}
