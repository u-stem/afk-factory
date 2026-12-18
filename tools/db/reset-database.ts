/**
 * 開発用の DB を作り直す。`tools/db/reset.ts` が呼ぶ。
 *
 * 道具の本体を分けたのは、使い捨てのリポジトリの置き場を渡して、テストで動かせるようにするため。
 */

import { rmSync } from "node:fs";

import {
  acquireDatabaseLock,
  heldMessage,
  LockFileUnusableError,
  removeOwnHolder,
  writeHolderOrWarn,
} from "@/server/infrastructure/db/database-lock";
import { resolveDatabasePath } from "@/server/infrastructure/db/database-path";
import { openDatabase } from "@/server/infrastructure/db/open-database";
import { resetRefusalOnDisk } from "@/server/infrastructure/db/reset-target";

/** 作り直しの結果。 */
export type ResetResult =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly message: string };

/**
 * DB のファイルと `-wal`、`-shm` を消し、マイグレーションを当て直した空の DB を作る。
 *
 * リポジトリの `data/` の外のファイルと、本番モードでは、何もせずに断る。
 * サーバーの DB の鍵を、消す前に取る。サーバーが使っている間は、断る。鍵は、作り直しの後に外す。
 *
 * @param options.env 環境変数。
 * @param options.repositoryRoot リポジトリ直下の絶対パス。
 * @param options.homeDirectory ホームディレクトリの絶対パス。
 */
export function resetDatabase(options: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly repositoryRoot: string;
  readonly homeDirectory: string;
}): ResetResult {
  const { env, repositoryRoot, homeDirectory } = options;
  const path = resolveDatabasePath(env, repositoryRoot, homeDirectory);
  const reason = resetRefusalOnDisk(env, repositoryRoot, path);
  if (reason !== undefined) return { ok: false, message: reason };
  // 作り直しは、1度きりのプロセスなので、鍵を置く場所は、このときだけの空のオブジェクトにする。
  let taken: ReturnType<typeof acquireDatabaseLock>;
  try {
    taken = acquireDatabaseLock({}, path);
  } catch (error) {
    if (error instanceof LockFileUnusableError) {
      return { ok: false, message: error.message };
    }
    throw error;
  }
  if (taken.kind === "held") {
    return {
      ok: false,
      message: heldMessage(path, taken.holder, "The database was not reset."),
    };
  }
  const lock = taken.kind === "acquired" ? taken.lock : undefined;
  try {
    // 作り直している間に断られた開発サーバーが、本当の持ち主を知れるよう、自分の pid を書く。書けなくても、続ける。
    if (lock !== undefined) {
      writeHolderOrWarn(
        lock,
        {
          pid: process.pid,
          startedAt: new Date(
            Date.now() - process.uptime() * 1000,
          ).toISOString(),
          port: null,
          checkout: repositoryRoot,
          tag: null,
          commit: null,
        },
        console.warn,
      );
    }
    for (const file of [path, `${path}-wal`, `${path}-shm`]) {
      rmSync(file, { force: true });
    }
    openDatabase(path, { backup: false }).$client.close();
  } finally {
    if (lock !== undefined) {
      removeOwnHolder(lock);
      // 作り直す DB は、`:memory:` ではないので、鍵は取れている。
      lock.connection.close();
    }
  }
  return { ok: true, path };
}
