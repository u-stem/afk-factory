import { Database } from "bun:sqlite";

import { drizzle } from "drizzle-orm/bun-sqlite";

import {
  type AppDatabase,
  CONNECTION_PRAGMAS,
  openDatabase,
} from "@/server/infrastructure/db/open-database";

// マイグレーション済みの空の DB を serialize したもの。ワーカーのプロセスごとに1回だけ作る。
let template: Uint8Array | undefined;

/**
 * マイグレーション済みの空の DB のテンプレートを返す。最初の呼び出しだけが、マイグレーションを当てる。
 *
 * @returns 同じプロセスでは、いつも同じ配列。書き換えない。
 */
export function migratedTemplate(): Uint8Array {
  if (template === undefined) {
    const db = openDatabase(":memory:");
    template = db.$client.serialize();
    db.$client.close();
  }
  return template;
}

/**
 * マイグレーション済みの空のメモリの DB を、新しく開いて返す。
 *
 * `openDatabase(":memory:")` は、開くたびにすべてのマイグレーションを当てるので遅い。
 * ここでは、最初の呼び出しで1回だけマイグレーションを当てたテンプレートを作り、
 * 以後はその写しを開く。写しは呼び出しごとに別なので、テストどうしで状態は共有しない。
 * 写しには、`openDatabase` と同じ接続の設定（`CONNECTION_PRAGMAS`）を当て直す。
 *
 * マイグレーションと `openDatabase` そのものを確かめるテストは、これを使わない。
 *
 * @returns `openDatabase(":memory:")` と同じ中身と設定の接続。閉じるのは呼び出し側である。
 */
export function openTestDatabase(): AppDatabase {
  const client = Database.deserialize(migratedTemplate());
  const db = drizzle({ client });
  for (const pragma of Object.values(CONNECTION_PRAGMAS)) db.run(pragma);
  return db;
}
