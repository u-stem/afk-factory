import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { type SQL, sql } from "drizzle-orm";
import { z } from "zod";

import {
  MigrationMismatchError,
  openDatabase,
} from "@/server/infrastructure/db/open-database";

const MIGRATIONS_FOLDER = join(import.meta.dir, "migrations");

const journalSchema = z.looseObject({
  entries: z.array(z.looseObject({ when: z.number() })),
});

let dir: string;
// 後片付けを、積んだ順に1つずつ待って実行する。
let closeAll: (() => void | Promise<void>)[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "afk-factory-open-database-"));
  closeAll = [];
});

afterEach(async () => {
  for (const close of closeAll) await close();
  rmSync(dir, { recursive: true, force: true });
});

function open(path: string, migrationsFolder?: string) {
  const db =
    migrationsFolder === undefined
      ? openDatabase(path)
      : openDatabase(path, { migrationsFolder });
  closeAll.push(() => db.$client.close());
  return db;
}

// 本物のマイグレーションを一時フォルダに写し、journal の when を返す。
function copyMigrations(name = "migrations"): {
  folder: string;
  whens: number[];
} {
  const folder = join(dir, name);
  cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
  const journal = journalSchema.parse(
    JSON.parse(readFileSync(join(folder, "meta", "_journal.json"), "utf8")),
  );
  return { folder, whens: journal.entries.map((entry) => entry.when) };
}

// drizzle-kit が作るのと同じ形で、マイグレーションを1つ足す。
function addMigration(
  folder: string,
  migration: { tag: string; when: number; statement: string },
): void {
  const journalPath = join(folder, "meta", "_journal.json");
  const journal = journalSchema.parse(
    JSON.parse(readFileSync(journalPath, "utf8")),
  );
  const entry = {
    idx: journal.entries.length,
    version: "6",
    when: migration.when,
    tag: migration.tag,
    breakpoints: true,
  };
  writeFileSync(
    journalPath,
    JSON.stringify({ ...journal, entries: [...journal.entries, entry] }),
  );
  writeFileSync(join(folder, `${migration.tag}.sql`), migration.statement);
}

const TITLE_INDEX =
  "CREATE INDEX `work_items_title_idx` ON `work_items` (`title`);";

// 外部キーを持つ表を作り、親のない行を入れる。今の表には外部キーがないので、テストの中で作る。
const BROKEN_FOREIGN_KEY = [
  "CREATE TABLE `children` (`id` text PRIMARY KEY NOT NULL, `work_item_id` text NOT NULL REFERENCES `work_items`(`id`) ON DELETE restrict);",
  "INSERT INTO `children` VALUES ('c', 'missing');",
].join("\n--> statement-breakpoint\n");

// 失敗してもよい open。失敗したあとの状態を調べるときに使う。
function attempt(path: string, migrationsFolder: string): void {
  try {
    open(path, migrationsFolder);
  } catch {
    // 失敗は期待どおり。ここでは見ない。
  }
}

function messageOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
}

function hasObject(db: { values: (query: SQL) => unknown[] }, name: string) {
  return db.values(sql`SELECT name FROM sqlite_master WHERE name = ${name}`);
}

// journal を先頭の count 件に切り詰める。まだ後のマイグレーションがない時点のコードを再現する。
function keepMigrations(folder: string, count: number): void {
  const journalPath = join(folder, "meta", "_journal.json");
  const journal = journalSchema.parse(
    JSON.parse(readFileSync(journalPath, "utf8")),
  );
  writeFileSync(
    journalPath,
    JSON.stringify({ ...journal, entries: journal.entries.slice(0, count) }),
  );
}

// 最初のマイグレーションだけを当てた DB に、受け入れ基準のある作業項目を入れて閉じる。
function databaseWithAcceptanceCriteria(): string {
  const path = join(dir, "app.db");
  const { folder } = copyMigrations("first-only");
  keepMigrations(folder, 1);
  const db = open(path, folder);
  db.run(
    sql`INSERT INTO work_items (id, title, kind, description, position, status, created_at) VALUES ('w', 'Keep me', 'feature', '', 0, 'todo', 0)`,
  );
  db.run(
    sql`INSERT INTO acceptance_criteria (id, work_item_id, text, position) VALUES ('a', 'w', 'Criterion', 0)`,
  );
  db.$client.close();
  return path;
}

// 更新日時を足す前(0001 まで)の DB に、登録日時が 1234 の作業項目を入れて閉じる。
function databaseBeforeUpdatedAt(): string {
  const path = join(dir, "app.db");
  const { folder } = copyMigrations("before-updated-at");
  keepMigrations(folder, 2);
  const db = open(path, folder);
  db.run(
    sql`INSERT INTO work_items (id, title, kind, description, position, status, created_at) VALUES ('w', 'Keep me', 'feature', '', 0, 'todo', 1234)`,
  );
  db.$client.close();
  return path;
}

// 削除の印を足す前(0004 まで)の DB に、作業項目を入れて閉じる。
function databaseBeforeDeletedAt(): string {
  const path = join(dir, "app.db");
  const { folder } = copyMigrations("before-deleted-at");
  keepMigrations(folder, 5);
  const db = open(path, folder);
  db.run(
    sql`INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at) VALUES ('w', 'Keep me', 'feature', '', 0, 'todo', 1234, 1234)`,
  );
  db.$client.close();
  return path;
}

// 「録画を残す」を足す前(0144 まで)の DB に、作業項目と実行を入れて閉じる。
function databaseBeforeRecording(): string {
  const path = join(dir, "app.db");
  const { folder } = copyMigrations("before-recording");
  keepMigrations(folder, 145);
  const db = open(path, folder);
  db.run(
    sql`INSERT INTO work_items (id, number, title, kind, description, position, status, created_at, updated_at) VALUES ('w', 1, 'Keep me', 'feature', '', 0, 'running', 1234, 1234)`,
  );
  db.run(
    sql`INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd) VALUES ('r', 'w', 1, 'acme/web', 'feature/afk-1', 'preparing', 0, 'running', 1234, 0, 0)`,
  );
  db.$client.close();
  return path;
}

// 別のブランチが B を当てた DB と、B の代わりに C を持つコードを作る。
// 日付は、A < B で、C は引数で決める。
function otherBranch(cOffset: number): {
  path: string;
  codeFolder: string;
  dbFolder: string;
} {
  const path = join(dir, "app.db");
  const { folder: dbFolder, whens } = copyMigrations("branch-b");
  const { folder: codeFolder } = copyMigrations("branch-c");
  const latest = Math.max(...whens);
  addMigration(dbFolder, {
    tag: "0001_b",
    when: latest + 2,
    statement: TITLE_INDEX,
  });
  addMigration(codeFolder, {
    tag: "0001_c",
    when: latest + cOffset,
    statement: "CREATE INDEX `work_items_kind_idx` ON `work_items` (`kind`);",
  });
  open(path, dbFolder).$client.close();
  return { path, codeFolder, dbFolder };
}

function modeOf(path: string): number {
  return statSync(path).mode & 0o777;
}

describe("openDatabase", () => {
  test("creates the folder readable only by the owner", () => {
    const path = join(dir, "nested", "data", "app.db");

    open(path);

    expect(modeOf(dirname(path))).toBe(0o700);
  });

  test("makes the file readable only by the owner", () => {
    const path = join(dir, "app.db");

    open(path);

    expect(modeOf(path)).toBe(0o600);
  });

  test.each(["-wal", "-shm"])(
    "makes the %s file of an existing WAL database readable only by the owner",
    (suffix) => {
      const path = join(dir, "app.db");
      const existing = new Database(path);
      existing.run("PRAGMA journal_mode = WAL");
      existing.close();
      chmodSync(path, 0o644);
      // 閉じたときに残っていても、openDatabase の中で作らせるために消す。
      rmSync(`${path}-wal`, { force: true });
      rmSync(`${path}-shm`, { force: true });

      open(path);

      expect(modeOf(`${path}${suffix}`)).toBe(0o600);
    },
  );

  test.each<[string, SQL, string | number]>([
    ["journal_mode", sql`PRAGMA journal_mode`, "wal"],
    ["busy_timeout", sql`PRAGMA busy_timeout`, 5000],
    ["synchronous", sql`PRAGMA synchronous`, 1],
    ["foreign_keys", sql`PRAGMA foreign_keys`, 1],
  ])("sets the pragma (%s)", (_case, query, value) => {
    const db = open(join(dir, "app.db"));

    expect(db.values(query)).toEqual([[value]]);
  });

  test("waits for another connection's lock before the first read", async () => {
    const path = join(dir, "app.db");
    const existing = new Database(path);
    existing.run("CREATE TABLE seed (id INTEGER)");
    existing.close();
    // openDatabase は同期で待つので、同じスレッドのタイマーは待っている間に動かない。
    // そのため、ロックを持って後で外す役は、別のスレッドの Worker にさせる。
    // ロックを持つ時間は、busy_timeout の5000ミリ秒より十分に短くする。
    // 短すぎると、こちらのスレッドが遅れただけで、待たずに通ってしまう。
    const url = URL.createObjectURL(
      new Blob([
        `import { Database } from "bun:sqlite";
        self.onmessage = (event) => {
          const db = new Database(event.data);
          db.run("BEGIN EXCLUSIVE");
          postMessage("locked");
          setTimeout(() => {
            db.run("COMMIT");
            db.close();
            postMessage("released");
          }, 500);
        };`,
      ]),
    );
    const worker = new Worker(url);
    const closed = new Promise<void>((resolve) => {
      worker.addEventListener("close", () => resolve());
    });
    closeAll.push(async () => {
      worker.terminate();
      await closed;
    });
    closeAll.push(() => URL.revokeObjectURL(url));
    // Worker が動けなかったときは、bun のタイムアウトを待たずに、理由を付けて失敗させる。
    const locked = new Promise<void>((resolve, reject) => {
      worker.onmessage = () => resolve();
      worker.onerror = (event) => {
        reject(new Error(`The lock worker failed: ${event.message}`));
      };
    });
    worker.postMessage(path);
    await locked;

    expect(() => open(path)).not.toThrow();
  });

  test("applies the migrations to an in-memory database", () => {
    const db = open(":memory:");

    const tables = db.values(
      sql`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`,
    );

    expect(tables).toEqual([
      ["__drizzle_migrations"],
      ["audit_proposal_sightings"],
      ["audit_proposal_work_items"],
      ["audit_proposals"],
      ["audits"],
      ["away_periods"],
      ["change_request_entries"],
      ["change_requests"],
      ["ci_repairs"],
      ["comment_intake"],
      ["counters"],
      ["design_redos"],
      ["factory_settings"],
      ["failure_recording"],
      ["github_comments"],
      ["github_issue_closures"],
      ["github_issue_leftovers"],
      ["github_issue_notices"],
      ["github_issues"],
      ["github_posts"],
      ["github_pull_requests"],
      ["improvement_proposals"],
      ["input_requests"],
      ["internal_error_counts"],
      ["internal_error_surges"],
      ["last_update_start"],
      ["pr_claim_checks"],
      ["pre_pr_later_resolutions"],
      ["pre_pr_review_coordinations"],
      ["pre_pr_review_fixes"],
      ["pre_pr_review_readers"],
      ["pre_pr_reviews"],
      ["products"],
      ["pull_request_review_comments"],
      ["pull_request_review_posts"],
      ["pull_request_review_replies"],
      ["pull_request_review_thread_resolves"],
      ["pull_request_reviews"],
      ["reply_posting"],
      ["repositories"],
      ["repository_candidate_cache"],
      ["requirements_redos"],
      ["review_finding_handoffs"],
      ["review_handoffs"],
      ["review_posting"],
      ["reviewed_models"],
      ["run_api_calls"],
      ["run_cleanups"],
      ["run_design_mockups"],
      ["run_design_refutations"],
      ["run_designs"],
      ["run_launches"],
      ["run_mutation_tests"],
      ["run_recordings"],
      ["run_requirements"],
      ["run_sessions"],
      ["runs"],
      ["scheduled_check_cleanups"],
      ["scheduled_check_problems"],
      ["scheduled_checks"],
      ["server_starts"],
      ["setting_changes"],
      // AUTOINCREMENT の主キー(`work_item_status_changes.id` と `setting_changes.id`)の最後の値を、SQLite が持つ表。
      ["sqlite_sequence"],
      ["work_item_split_children"],
      ["work_item_splits"],
      ["work_item_status_changes"],
      ["work_items"],
    ]);
  });

  test("backs up an existing file before applying a new migration", () => {
    const path = join(dir, "app.db");
    const { folder, whens } = copyMigrations();
    open(path, folder).$client.close();
    addMigration(folder, {
      tag: "0001_next",
      when: Math.max(...whens) + 1,
      statement: TITLE_INDEX,
    });

    open(path, folder);

    expect(readdirSync(join(dir, "backups"))).toHaveLength(1);
  });

  test("backs up an existing file that has never been migrated", () => {
    const path = join(dir, "app.db");
    new Database(path).close();

    open(path);

    expect(readdirSync(join(dir, "backups"))).toHaveLength(1);
  });

  test("does not back up an existing file when backups are off", () => {
    const path = join(dir, "app.db");
    new Database(path).close();

    const db = openDatabase(path, { backup: false });
    closeAll.push(() => db.$client.close());

    expect(existsSync(join(dir, "backups"))).toBe(false);
  });

  test("does not back up a new file", () => {
    open(join(dir, "app.db"));

    expect(existsSync(join(dir, "backups"))).toBe(false);
  });

  test("does not back up when every migration is applied", () => {
    const path = join(dir, "app.db");
    open(path).$client.close();

    open(path);

    expect(existsSync(join(dir, "backups"))).toBe(false);
  });

  test("fails when the journal lists an older migration after an applied one", () => {
    const path = join(dir, "app.db");
    const { folder, whens } = copyMigrations();
    open(path, folder).$client.close();
    addMigration(folder, {
      tag: "0001_older",
      when: Math.min(...whens) - 1,
      statement: TITLE_INDEX,
    });

    expect(() => open(path, folder)).toThrow("not in strictly ascending order");
  });

  test("fails when a migration leaves a broken foreign key", () => {
    const { folder, whens } = copyMigrations();
    addMigration(folder, {
      tag: "0001_orphan",
      when: Math.max(...whens) + 1,
      statement: BROKEN_FOREIGN_KEY,
    });

    expect(() => open(join(dir, "app.db"), folder)).toThrow(
      "Foreign key check failed",
    );
  });

  test("does not back up when a pending migration is older than the applied ones", () => {
    const path = join(dir, "app.db");
    const { folder, whens } = copyMigrations();
    open(path, folder).$client.close();
    addMigration(folder, {
      tag: "0001_older",
      when: Math.min(...whens) - 1,
      statement: TITLE_INDEX,
    });

    for (let i = 0; i < 3; i++) attempt(path, folder);

    expect(existsSync(join(dir, "backups"))).toBe(false);
  });

  test.each<[string, number]>([
    ["the code's migration is newer than the other branch's", 3],
    ["the code's migration is older than the other branch's", 1],
  ])(
    "fails when the database holds a migration the code does not have (%s)",
    (_case, cOffset) => {
      const { path, codeFolder } = otherBranch(cOffset);

      expect(() => open(path, codeFolder)).toThrow(
        "does not match the journal",
      );
    },
  );

  test("does not back up when the database holds a migration the code does not have", () => {
    const { path, codeFolder } = otherBranch(3);

    attempt(path, codeFolder);

    expect(existsSync(join(dir, "backups"))).toBe(false);
  });

  test("does not apply the code's migration when the database holds another one", () => {
    const { path, codeFolder, dbFolder } = otherBranch(3);

    attempt(path, codeFolder);

    expect(hasObject(open(path, dbFolder), "work_items_kind_idx")).toEqual([]);
  });

  test("fails when the database is ahead of the code", () => {
    const path = join(dir, "app.db");
    const { folder, whens } = copyMigrations();
    addMigration(folder, {
      tag: "0001_next",
      when: Math.max(...whens) + 1,
      statement: TITLE_INDEX,
    });
    open(path, folder).$client.close();

    expect(() => open(path)).toThrow("Database is ahead of the code");
  });

  test("fails when an applied migration file has changed", () => {
    const path = join(dir, "app.db");
    const { folder } = copyMigrations();
    open(path, folder).$client.close();
    appendFileSync(join(folder, "0000_create_work_items.sql"), "\n-- edited");

    expect(() => open(path, folder)).toThrow("does not match the journal");
  });

  test.each<[string, () => { path: string; folder: string }]>([
    [
      "the code's migration is newer than the other branch's",
      () => {
        const { path, codeFolder } = otherBranch(3);
        return { path, folder: codeFolder };
      },
    ],
    [
      "the code's migration is older than the other branch's",
      () => {
        const { path, codeFolder } = otherBranch(1);
        return { path, folder: codeFolder };
      },
    ],
    [
      "an applied migration file has changed",
      () => {
        const path = join(dir, "app.db");
        const { folder } = copyMigrations();
        open(path, folder).$client.close();
        appendFileSync(
          join(folder, "0000_create_work_items.sql"),
          "\n-- edited",
        );
        return { path, folder };
      },
    ],
    [
      "the database is ahead of the code",
      () => {
        const path = join(dir, "app.db");
        const { folder, whens } = copyMigrations();
        addMigration(folder, {
          tag: "0001_next",
          when: Math.max(...whens) + 1,
          statement: TITLE_INDEX,
        });
        open(path, folder).$client.close();
        return { path, folder: MIGRATIONS_FOLDER };
      },
    ],
  ])(
    "throws a MigrationMismatchError when the database does not match the code (%s)",
    (_case, arrange) => {
      const { path, folder } = arrange();

      expect(() => open(path, folder)).toThrow(MigrationMismatchError);
    },
  );

  test("makes the backup file readable only by the owner", () => {
    const path = join(dir, "app.db");
    new Database(path).close();

    open(path);

    const [name = ""] = readdirSync(join(dir, "backups"));
    expect(modeOf(join(dir, "backups", name))).toBe(0o600);
  });

  test("makes a backups folder it creates readable only by the owner", () => {
    const path = join(dir, "app.db");
    new Database(path).close();

    open(path);

    expect(modeOf(join(dir, "backups"))).toBe(0o700);
  });

  test("leaves the mode of an existing backups folder as it is", () => {
    const path = join(dir, "app.db");
    new Database(path).close();
    mkdirSync(join(dir, "backups"), { mode: 0o755 });

    open(path);

    expect(modeOf(join(dir, "backups"))).toBe(0o755);
  });

  test("leaves the mode of an existing folder as it is", () => {
    const folder = join(dir, "data");
    mkdirSync(folder, { mode: 0o755 });

    open(join(folder, "app.db"));

    expect(modeOf(folder)).toBe(0o755);
  });

  test.each<[string, number]>([
    ["older than the last entry", -1],
    ["equal to the last entry", 0],
  ])("fails when the journal is not ascending (%s)", (_case, offset) => {
    const { folder, whens } = copyMigrations();
    addMigration(folder, {
      tag: "0001_unordered",
      when: Math.max(...whens) + offset,
      statement: TITLE_INDEX,
    });

    expect(() => open(join(dir, "app.db"), folder)).toThrow(
      "not in strictly ascending order",
    );
  });

  test("does not create the database file when the journal is not ascending", () => {
    const { folder, whens } = copyMigrations();
    addMigration(folder, {
      tag: "0001_unordered",
      when: Math.max(...whens) - 1,
      statement: TITLE_INDEX,
    });
    const path = join(dir, "nested", "app.db");

    attempt(path, folder);

    expect(existsSync(dirname(path))).toBe(false);
  });

  test("keeps the schema from before the migration in the backup", () => {
    const path = join(dir, "app.db");
    const { folder, whens } = copyMigrations();
    open(path, folder).$client.close();
    addMigration(folder, {
      tag: "0001_next",
      when: Math.max(...whens) + 1,
      statement: TITLE_INDEX,
    });
    open(path, folder);

    const [name = ""] = readdirSync(join(dir, "backups"));
    const backup = new Database(join(dir, "backups", name), { readonly: true });
    closeAll.push(() => backup.close());
    expect(
      backup
        .query(
          "SELECT name FROM sqlite_master WHERE name = 'work_items_title_idx'",
        )
        .all(),
    ).toEqual([]);
  });

  test("does not create the database file when the migrations folder is broken", () => {
    const path = join(dir, "nested", "app.db");

    attempt(path, join(dir, "missing"));

    expect(existsSync(dirname(path))).toBe(false);
  });

  test("names the backup in the error when a migration leaves a broken foreign key", () => {
    const path = join(dir, "app.db");
    const { folder, whens } = copyMigrations();
    open(path, folder).$client.close();
    addMigration(folder, {
      tag: "0001_orphan",
      when: Math.max(...whens) + 1,
      statement: BROKEN_FOREIGN_KEY,
    });

    const message = messageOf(() => open(path, folder));

    const [name = ""] = readdirSync(join(dir, "backups"));
    expect(message).toContain(join(dir, "backups", name));
  });

  test("says no backup was taken when a new file leaves a broken foreign key", () => {
    const { folder, whens } = copyMigrations();
    addMigration(folder, {
      tag: "0001_orphan",
      when: Math.max(...whens) + 1,
      statement: BROKEN_FOREIGN_KEY,
    });

    const message = messageOf(() => open(join(dir, "app.db"), folder));

    expect(message).toContain("No backup was taken");
  });

  describe("when the database already has foreign key violations", () => {
    function openOrphaned(): { path: string; folder: string } {
      const path = join(dir, "app.db");
      const { folder, whens } = copyMigrations();
      open(path, folder).$client.close();
      addMigration(folder, {
        tag: "0001_orphan",
        when: Math.max(...whens) + 1,
        statement: BROKEN_FOREIGN_KEY,
      });
      attempt(path, folder);
      return { path, folder };
    }

    test("does not say that no backup was taken on the next start", () => {
      const { path, folder } = openOrphaned();

      const message = messageOf(() => open(path, folder));

      expect(message).not.toContain("No backup was taken");
    });

    test("points to the backups folder on the next start", () => {
      const { path, folder } = openOrphaned();

      const message = messageOf(() => open(path, folder));

      expect(message).toContain(join(dir, "backups"));
    });

    test("still fails on the next start", () => {
      const { path, folder } = openOrphaned();

      expect(() => open(path, folder)).toThrow("foreign key violations");
    });
  });

  describe("when backups are off", () => {
    function openWithoutBackup(path: string, migrationsFolder: string) {
      const db = openDatabase(path, { migrationsFolder, backup: false });
      closeAll.push(() => db.$client.close());
      return db;
    }

    test.each<[string, number, string]>([
      [
        "this start applied the broken migration",
        0,
        "Foreign key check failed after migrations: 1 rows. The migrations are already committed. No backup was taken.",
      ],
      [
        "an earlier start applied the broken migration",
        1,
        "The database has foreign key violations: 1 rows.",
      ],
    ])(
      "does not point to backups in the foreign key error (%s)",
      (_case, earlierStarts, expected) => {
        const path = join(dir, "app.db");
        const { folder, whens } = copyMigrations();
        open(path, folder).$client.close();
        addMigration(folder, {
          tag: "0001_orphan",
          when: Math.max(...whens) + 1,
          statement: BROKEN_FOREIGN_KEY,
        });
        for (let i = 0; i < earlierStarts; i++) {
          messageOf(() => openWithoutBackup(path, folder));
        }

        const message = messageOf(() => openWithoutBackup(path, folder));

        expect(message).toBe(expected);
      },
    );
  });

  test("keeps the mode of an existing file when the applied migrations do not match", () => {
    const path = join(dir, "app.db");
    const { folder } = copyMigrations();
    open(path, folder).$client.close();
    chmodSync(path, 0o644);
    appendFileSync(join(folder, "0000_create_work_items.sql"), "\n-- edited");

    attempt(path, folder);

    expect(modeOf(path)).toBe(0o644);
  });

  describe("when upgrading a database that has acceptance criteria", () => {
    test("keeps the work items", () => {
      const path = databaseWithAcceptanceCriteria();

      const db = open(path);

      expect(db.values(sql`SELECT id FROM work_items`)).toEqual([["w"]]);
    });

    test("drops the acceptance criteria table", () => {
      const path = databaseWithAcceptanceCriteria();

      const db = open(path);

      expect(hasObject(db, "acceptance_criteria")).toEqual([]);
    });
  });

  describe("when adding the update time to existing items", () => {
    test("fills the update time with the creation time", () => {
      const path = databaseBeforeUpdatedAt();

      const db = open(path);

      expect(db.values(sql`SELECT updated_at FROM work_items`)).toEqual([
        [1234],
      ]);
    });

    test("requires the update time", () => {
      const path = databaseBeforeUpdatedAt();

      const db = open(path);

      expect(
        db.values(
          sql`SELECT "notnull" FROM pragma_table_info('work_items') WHERE name = 'updated_at'`,
        ),
      ).toEqual([[1]]);
    });
  });

  describe("when adding the recording choice to existing rows", () => {
    test("turns it off for the existing items and runs", () => {
      const path = databaseBeforeRecording();

      const db = open(path);

      expect([
        db.values(sql`SELECT id, recording FROM work_items`),
        db.values(sql`SELECT id, recording FROM runs`),
      ]).toEqual([[["w", 0]], [["r", 0]]]);
    });
  });

  describe("when adding the deletion time to existing items", () => {
    test("leaves the existing items alive", () => {
      const path = databaseBeforeDeletedAt();

      const db = open(path);

      expect(db.values(sql`SELECT deleted_at FROM work_items`)).toEqual([
        [null],
      ]);
    });
  });
});
