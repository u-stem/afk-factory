import { Database } from "bun:sqlite";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

import { type SQL, sql } from "drizzle-orm";
import { type BunSQLiteDatabase, drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { z } from "zod";

import { KEPT_DATABASE_BACKUPS } from "@/server/domain/retention";
import { logError } from "@/server/infrastructure/error-log";

/** サーバーが使う DB の接続。`$client` は bun:sqlite の接続で、閉じるときに使う。 */
export type AppDatabase = BunSQLiteDatabase & { $client: Database };

/**
 * DB の適用済みのマイグレーションが、コードのマイグレーションと合わないことを表す。
 *
 * 別のブランチが当てたマイグレーションがあるとき、適用済みのマイグレーションの SQL を
 * 書き換えたとき、DB がコードより進んでいるときに投げる。
 * 開発用の DB なら、作り直せば直る。
 */
export class MigrationMismatchError extends Error {
  override name = "MigrationMismatchError";
}

const IN_MEMORY = ":memory:";

// `backUp` が付ける名前。人が置いたファイルを消さないように、この形のものだけを数える。
const BACKUP_NAME = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z\.db$/;

/**
 * 接続ごとに当てる PRAGMA。`openDatabase` が返す接続には、すべてが当たっている。
 *
 * `busy_timeout`、`synchronous`、`foreign_keys` はファイルに残らない。
 * `journal_mode` は、serialize した写しから開いた DB には受け継がれない。
 * そのため、ほかの道で接続を作るとき（テストで DB の写しを開くときなど）は、
 * 並びの順にすべてを当て直す。
 * `openDatabase` は、マイグレーションの都合で、それぞれを別の時点で当てる。
 */
export const CONNECTION_PRAGMAS = {
  // 接続だけの設定で、ファイルには書かない。ほかのプロセスが書いている間も、読むのを待てる。
  busyTimeout: sql`PRAGMA busy_timeout = 5000`,
  journalMode: sql`PRAGMA journal_mode = WAL`,
  synchronous: sql`PRAGMA synchronous = NORMAL`,
  foreignKeys: sql`PRAGMA foreign_keys = ON`,
} as const;

const DEFAULT_MIGRATIONS_FOLDER = join(import.meta.dir, "migrations");

// count(*) の結果を1行だけ読む。
const countRows = z.tuple([z.object({ count: z.number() })]);

// drizzle の migrator が、適用済みのマイグレーションを1行ずつ記録する表。
// created_at は journal の when（folderMillis）、hash はマイグレーションの SQL の SHA-256。
const appliedRows = z.array(
  z.object({ created_at: z.coerce.number(), hash: z.string() }),
);

type JournalEntry = ReturnType<typeof readMigrationFiles>[number];

type AppliedRow = z.infer<typeof appliedRows>[number];

function count(db: AppDatabase, query: SQL): number {
  return countRows.parse(db.all(query))[0].count;
}

// 表がまだないときは、1件も適用していないものとして空を返す。
function readApplied(db: AppDatabase): AppliedRow[] {
  const tables = count(
    db,
    sql`SELECT count(*) AS count FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'`,
  );
  if (tables === 0) return [];
  return appliedRows.parse(
    db.all(
      sql`SELECT created_at, hash FROM __drizzle_migrations ORDER BY created_at`,
    ),
  );
}

// migrator は、適用済みの最新より後の日付のエントリだけを当てる。
// journal が日付の昇順でないと、古い日付のエントリが黙って飛ばされるので、先に弾く。
// 昇順で重複もなければ、先頭が一致した時点で、未適用のエントリは必ず適用済みより新しい。
function checkJournalOrder(
  journal: readonly JournalEntry[],
  migrationsFolder: string,
): void {
  const millis = journal.map((entry) => entry.folderMillis);
  const ascending = [...new Set(millis)].sort((a, b) => a - b);
  if (JSON.stringify(millis) !== JSON.stringify(ascending)) {
    throw new Error(
      `The journal in ${migrationsFolder} is not in strictly ascending order of "when"`,
    );
  }
}

// 適用済みのマイグレーションが、journal の先頭と同じかを確かめる。
// 件数ではなく、migrator が適用済みを判断する材料（日付と hash）で比べる。
// 何かを書き込む前に呼び、食い違いがあれば MigrationMismatchError にする。
function checkApplied(
  applied: readonly AppliedRow[],
  journal: readonly JournalEntry[],
  migrationsFolder: string,
): void {
  if (applied.length > journal.length) {
    throw new MigrationMismatchError(
      `Database is ahead of the code: ${applied.length} migrations applied, ${journal.length} in the journal in ${migrationsFolder}`,
    );
  }
  const expected = journal
    .slice(0, applied.length)
    .map((entry) => `${entry.folderMillis}:${entry.hash}`);
  const mismatch = applied
    .map((row) => `${row.created_at}:${row.hash}`)
    .findIndex((key, position) => key !== expected[position]);
  if (mismatch !== -1) {
    throw new MigrationMismatchError(
      `Applied migration at position ${mismatch} does not match the journal in ${migrationsFolder}`,
    );
  }
}

// WAL の DB を読むと、SQLite は -wal と -shm を本体と同じ権限で作る。
// 本体を 0600 にする前に読むので、前からある 0644 の DB では、これらも 0644 になっている。
function restrictFileModes(path: string): void {
  chmodSync(path, 0o600);
  for (const suffix of ["-wal", "-shm"]) {
    const file = `${path}${suffix}`;
    if (existsSync(file)) chmodSync(file, 0o600);
  }
}

function configure(db: AppDatabase): void {
  db.run(CONNECTION_PRAGMAS.journalMode);
  db.run(CONNECTION_PRAGMAS.synchronous);
}

function backupsFolder(path: string): string {
  return join(dirname(path), "backups");
}

// WAL では、.db のファイルを写すだけでは中身が欠けるので、VACUUM INTO で書き出す。
function backUp(db: AppDatabase, path: string): string {
  const folder = backupsFolder(path);
  // mkdirSync は、新しく作った最初のフォルダを返し、前からあれば undefined を返す。
  // 前からある backups/ の権限は変えない。DATABASE_PATH が共有のフォルダを指すことがあるため。
  // mode は umask で削られることがあるので、作ったときだけ 0700 に締め直す。
  if (mkdirSync(folder, { recursive: true, mode: 0o700 }) !== undefined) {
    chmodSync(folder, 0o700);
  }
  const file = join(
    folder,
    `${new Date().toISOString().replaceAll(":", "-")}.db`,
  );
  // 書き終えるまでは、別の名前にする。途中で止まった退避を、戻せる退避として数えないため。
  const partial = `${file}.partial`;
  try {
    db.run(sql`VACUUM INTO ${partial}`);
    chmodSync(partial, 0o600);
    renameSync(partial, file);
  } catch (error) {
    removeBackup(partial);
    throw error;
  }
  removeSameBackup(file);
  return file;
}

// 今回のほかの退避のパスを、古い順に返す。名前は時刻なので、名前の順が古い順である。
// 一覧を読めなくても、DB は使えるので、書き残して、ほかの退避はないものとする。
function otherBackups(latest: string): string[] {
  const folder = dirname(latest);
  try {
    return readdirSync(folder)
      .filter((name) => BACKUP_NAME.test(name) && name !== basename(latest))
      .sort()
      .map((name) => join(folder, name));
  } catch (error) {
    logError("Failed to list the database backups", error);
    return [];
  }
}

// 消せなくても、DB は使えるので、書き残して続ける。もうないファイルは、消せたものとする。
function removeBackup(file: string): void {
  try {
    rmSync(file, { force: true });
  } catch (error) {
    logError("Failed to remove a database backup", error);
  }
}

// 直前の退避が今回と同じ中身なら、直前のほうを消す。
// マイグレーションに失敗するサーバーは、launchd が起こし直すたびに退避を足す。同じ中身で数を使い、前の版の退避を押し出さないため。
// 今回のほうを残すのは、`afktory update` が、増えた名前を、マイグレーションが始まった印に使うためである。
function removeSameBackup(latest: string): void {
  const previous = otherBackups(latest).at(-1);
  if (previous === undefined) return;
  try {
    if (statSync(previous).size !== statSync(latest).size) return;
    if (!readFileSync(previous).equals(readFileSync(latest))) return;
  } catch (error) {
    logError("Failed to compare the database backups", error);
    return;
  }
  removeBackup(previous);
}

// 新しいものから `KEPT_DATABASE_BACKUPS` 個を残して、古い退避を消す。
// 今回の退避は、時計が戻っていて名前が古くても残す。
function removeOldBackups(latest: string): void {
  for (const file of otherBackups(latest).slice(
    0,
    -(KEPT_DATABASE_BACKUPS - 1),
  )) {
    removeBackup(file);
  }
}

// このマイグレーションの適用で外部キーが壊れたとき。migrate はすでにコミットしている。
function committedViolationError(
  violations: number,
  backupPath: string | undefined,
): Error {
  const recovery =
    backupPath === undefined
      ? "No backup was taken."
      : `Restore the database from ${backupPath}.`;
  return new Error(
    `Foreign key check failed after migrations: ${violations} rows. The migrations are already committed. ${recovery}`,
  );
}

// 前の起動で壊れたまま、すでにコミットされているとき。今回は何も当てていないので、退避はない。
// 退避を切っているときは、前の起動の退避もないので、`backups/` の場所を載せない。
function existingViolationError(
  violations: number,
  folder: string | undefined,
): Error {
  const message = `The database has foreign key violations: ${violations} rows.`;
  return new Error(
    folder === undefined
      ? message
      : `${message} Earlier backups, if any, are in ${folder}.`,
  );
}

// 外部キーの違反を見つけたときに、エラーに載せる戻し方の手がかり。
// 今回マイグレーションを当てたなら、今回の退避のパス（新しいファイルなら退避はない）。
// 当てていないなら、前の起動の退避があるかもしれない `backups/` の場所（退避を切っていれば undefined）。
type Recovery =
  | { readonly applying: true; readonly backupPath: string | undefined }
  | { readonly applying: false; readonly backupsFolder: string | undefined };

function applyMigrations(
  db: AppDatabase,
  migrationsFolder: string,
  recovery: Recovery,
): void {
  // テーブルの作り直しで、子の行が消えないようにする。
  // PRAGMA foreign_keys はトランザクションの中では効かないので、migrate の前に切る。
  db.run(sql`PRAGMA foreign_keys = OFF`);
  migrate(db, { migrationsFolder });
  const violations = db.all(sql`PRAGMA foreign_key_check`).length;
  if (violations > 0) {
    throw recovery.applying
      ? committedViolationError(violations, recovery.backupPath)
      : existingViolationError(violations, recovery.backupsFolder);
  }
  db.run(CONNECTION_PRAGMAS.foreignKeys);
}

/**
 * DB を開き、PRAGMA を設定して、未適用のマイグレーションを当てる。
 *
 * journal が日付の昇順でないときは、フォルダもファイルも作らずに例外を投げる。
 *
 * 適用済みのマイグレーションを読むまでに作るのは、置き場所のフォルダと空のファイルだけである。
 * 読む前に設定するのは、ファイルに書かない `busy_timeout` だけである。
 * ただし、WAL の DB が前からあるときは、適用済みを読むだけで `-wal` と `-shm` もできる。
 * 適用済みのマイグレーションが journal の先頭と一致しないときは、
 * ここまでに作ったもの以外は何も書き込まずに `MigrationMismatchError` を投げる。
 *
 * 未適用のマイグレーションがあり、ファイルが前からあったときは、当てる前に
 * 同じフォルダの `backups/` に退避する。マイグレーションは前進だけなので、
 * 戻すときは退避した DB から復元する。`options.backup` が false なら退避しない。
 * 当て終わったら、新しいもの(`KEPT_DATABASE_BACKUPS`)を残して、古い退避を消す。失敗したときは、戻すのに使うので、消さない。
 *
 * 途中で失敗したら、接続を閉じて例外を投げる。呼び出し側は待ち受けを始めずに終える。
 *
 * @param path DB のファイルのパスか、`:memory:`。ファイルなら、置き場所のフォルダを
 *     なければ権限 0700 で作り、ファイルと、あれば `-wal` と `-shm` の権限を 0600 にする。
 *     前からあるフォルダの権限は変えない。退避先の `backups/` も、なければ権限 0700 で作り、
 *     前からあれば権限は変えない。
 * @param options.migrationsFolder マイグレーションのフォルダ。既定はこのファイルの隣の
 *     `migrations/`。テストで差し替える。
 * @param options.backup マイグレーションを当てる前に退避するか。既定は true。
 *     いつ作り直してもよい開発用の DB では false にする。false なら、外部キーの違反の
 *     エラーにも、`backups/` の場所を載せない。
 * @returns 外部キーの検査を有効にした接続。
 */
export function openDatabase(
  path: string,
  options: {
    readonly migrationsFolder?: string;
    readonly backup?: boolean;
  } = {},
): AppDatabase {
  const migrationsFolder =
    options.migrationsFolder ?? DEFAULT_MIGRATIONS_FOLDER;
  const backup = options.backup ?? true;
  // フォルダやファイルを作る前に読む。マイグレーションのフォルダが壊れていても、空の DB を残さない。
  const journal = readMigrationFiles({ migrationsFolder });
  checkJournalOrder(journal, migrationsFolder);
  const isFile = path !== IN_MEMORY;
  const existed = isFile && existsSync(path);
  // 前からあるフォルダの権限は変えない。DATABASE_PATH が /tmp のような共有のフォルダを指すことがあるため。
  if (isFile) mkdirSync(dirname(path), { recursive: true, mode: 0o700 });

  const client = new Database(path);
  try {
    const db = drizzle({ client });
    db.run(CONNECTION_PRAGMAS.busyTimeout);
    // ここまでは読むだけにする。食い違いがあったら、権限も PRAGMA も変えずに終える。
    const applied = readApplied(db);
    checkApplied(applied, journal, migrationsFolder);

    if (isFile) restrictFileModes(path);
    configure(db);

    const pending = journal.length > applied.length;
    const backupPath =
      pending && existed && backup ? backUp(db, path) : undefined;
    applyMigrations(
      db,
      migrationsFolder,
      pending
        ? { applying: true, backupPath }
        : {
            applying: false,
            backupsFolder: backup ? backupsFolder(path) : undefined,
          },
    );
    if (backupPath !== undefined) removeOldBackups(backupPath);
    return db;
  } catch (error) {
    client.close();
    throw error;
  }
}
