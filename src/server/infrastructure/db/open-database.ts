import { Database } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { type SQL, sql } from "drizzle-orm";
import { type BunSQLiteDatabase, drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { z } from "zod";

/** サーバーが使う DB の接続。`$client` は bun:sqlite の接続で、閉じるときに使う。 */
type AppDatabase = BunSQLiteDatabase & { $client: Database };

const IN_MEMORY = ":memory:";

const DEFAULT_MIGRATIONS_FOLDER = join(import.meta.dir, "migrations");

// count(*) の結果を1行だけ読む。
const countRows = z.tuple([z.object({ count: z.number() })]);

function count(db: AppDatabase, query: SQL): number {
  return countRows.parse(db.all(query))[0].count;
}

// drizzle の migrator が、適用済みのマイグレーションを1行ずつ記録する表。
function countAppliedMigrations(db: AppDatabase): number {
  const tables = count(
    db,
    sql`SELECT count(*) AS count FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'`,
  );
  if (tables === 0) return 0;
  return count(db, sql`SELECT count(*) AS count FROM __drizzle_migrations`);
}

function configure(db: AppDatabase): void {
  db.run(sql`PRAGMA journal_mode = WAL`);
  db.run(sql`PRAGMA busy_timeout = 5000`);
  db.run(sql`PRAGMA synchronous = NORMAL`);
}

// WAL では、.db のファイルを写すだけでは中身が欠けるので、VACUUM INTO で書き出す。
function backUp(db: AppDatabase, path: string): void {
  const folder = join(dirname(path), "backups");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = join(
    folder,
    `${new Date().toISOString().replaceAll(":", "-")}.db`,
  );
  db.run(sql`VACUUM INTO ${file}`);
  chmodSync(file, 0o600);
}

function applyMigrations(db: AppDatabase, migrationsFolder: string): void {
  // テーブルの作り直しで、子の行が消えないようにする。
  // PRAGMA foreign_keys はトランザクションの中では効かないので、migrate の前に切る。
  db.run(sql`PRAGMA foreign_keys = OFF`);
  migrate(db, { migrationsFolder });
  const violations = db.all(sql`PRAGMA foreign_key_check`);
  if (violations.length > 0) {
    throw new Error(
      `Foreign key check failed after migrations: ${violations.length} rows`,
    );
  }
  db.run(sql`PRAGMA foreign_keys = ON`);
}

/**
 * DB を開き、PRAGMA を設定して、未適用のマイグレーションを当てる。
 *
 * 未適用のマイグレーションがあり、ファイルが前からあったときは、当てる前に
 * 同じフォルダの `backups/` に退避する。マイグレーションは前進だけなので、
 * 戻すときは退避した DB から復元する。
 *
 * 途中で失敗したら、接続を閉じて例外を投げる。呼び出し側は待ち受けを始めずに終える。
 *
 * @param path DB のファイルのパスか、`:memory:`。ファイルなら、置き場所のフォルダを
 *     権限 0700 で作り、ファイルの権限を 0600 にする。
 * @param options.migrationsFolder マイグレーションのフォルダ。既定はこのファイルの隣の
 *     `migrations/`。テストで差し替える。
 * @returns 外部キーの検査を有効にした接続。
 */
export function openDatabase(
  path: string,
  options: { readonly migrationsFolder?: string } = {},
): AppDatabase {
  const migrationsFolder =
    options.migrationsFolder ?? DEFAULT_MIGRATIONS_FOLDER;
  const isFile = path !== IN_MEMORY;
  const existed = isFile && existsSync(path);
  if (isFile) mkdirSync(dirname(path), { recursive: true, mode: 0o700 });

  const client = new Database(path);
  try {
    if (isFile) chmodSync(path, 0o600);
    const db = drizzle({ client });
    configure(db);

    const journal = readMigrationFiles({ migrationsFolder }).length;
    if (existed && countAppliedMigrations(db) < journal) backUp(db, path);
    applyMigrations(db, migrationsFolder);

    // 古い日付のマイグレーションが後からマージされると、migrator は黙って飛ばす。
    // コードより先に進んだ開発用の DB も、ここで見つかる。
    const applied = countAppliedMigrations(db);
    if (applied !== journal) {
      throw new Error(
        `Applied migrations (${applied}) do not match the journal (${journal}) in ${migrationsFolder}`,
      );
    }
    return db;
  } catch (error) {
    client.close();
    throw error;
  }
}
