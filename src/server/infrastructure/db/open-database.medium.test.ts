import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { type SQL, sql } from "drizzle-orm";
import { z } from "zod";

import { NO_STREAKS, settleRound } from "@/server/domain/scheduled-check-round";
import {
  MigrationMismatchError,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqliteScheduledCheckRoundStore } from "@/server/infrastructure/db/sqlite-scheduled-check-round-store";
import { createSqliteScheduledCheckStore } from "@/server/infrastructure/db/sqlite-scheduled-check-store";

const MIGRATIONS_FOLDER = join(import.meta.dir, "migrations");

const journalSchema = z.looseObject({
  entries: z.array(z.looseObject({ when: z.number() })),
});

let dir: string;
// 後片付けを、積んだ順に1つずつ待って実行する。
let closeAll: (() => void | Promise<void>)[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "afktory-open-database-"));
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

// マイグレーションを当て終えた DB と、次に当てると失敗するマイグレーションを置く。
function seedBrokenMigration(): { path: string; folder: string } {
  const path = join(dir, "app.db");
  const { folder, whens } = copyMigrations();
  open(path, folder).$client.close();
  addMigration(folder, {
    tag: "0001_broken",
    when: Math.max(...whens) + 1,
    statement: "INSERT INTO `missing` VALUES (1);",
  });
  return { path, folder };
}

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

// 最初のマイグレーションだけを当てた DB に、受け入れ基準のあるタスクを入れて閉じる。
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

// 更新日時を足す前(0001 まで)の DB に、登録日時が 1234 のタスクを入れて閉じる。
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

// 削除の印を足す前(0004 まで)の DB に、タスクを入れて閉じる。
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

// 「録画を残す」を足す前(0144 まで)の DB に、タスクと実行を入れて閉じる。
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

// 結果の履歴を足す前(0164 まで)の DB に、流した様子の違う点検を入れて閉じる。
function databaseBeforeCheckResults(): string {
  const path = join(dir, "app.db");
  const { folder } = copyMigrations("before-check-results");
  keepMigrations(folder, 165);
  const db = open(path, folder);
  db.run(
    sql`INSERT INTO products (id, name, created_at, updated_at) VALUES ('p', 'store', 0, 0)`,
  );
  db.run(
    sql`INSERT INTO repositories (id, product_id, full_name, created_at) VALUES ('r', 'p', 'acme/web', 0)`,
  );
  const addItem = (id: string, number: number) =>
    db.run(
      sql`INSERT INTO work_items (id, number, title, kind, description, position, status, created_at, updated_at) VALUES (${id}, ${number}, 'Fix it', 'chore', '', 0, 'todo', 0, 0)`,
    );
  const addProblem = (name: string, itemId: string, addedAt: number) =>
    db.run(
      sql`INSERT INTO scheduled_check_problems (id, repository_id, name, work_item_id, fingerprint, added_at) VALUES (${`${name}-${itemId}`}, 'r', ${name}, ${itemId}, 'f', ${addedAt})`,
    );
  const addCheck = (
    name: string,
    last: { outcome: string; reason?: string; at: number } | null,
    streaks: { network?: number; interruptions?: number } = {},
    retryAt = 200_000,
  ) =>
    db.run(
      sql`INSERT INTO scheduled_checks (id, product_id, repository_id, name, enabled, approved_command, cadence, weekday, minute_of_day, pass_gh_login, next_due_at, retry_at, network_attempts, interruptions, last_finished_at, last_outcome, last_reason) VALUES (${name}, 'p', 'r', ${name}, 1, ${`run ${name}`}, 'weekly', 1, 540, 1, 900000, ${retryAt}, ${streaks.network ?? 0}, ${streaks.interruptions ?? 0}, ${last?.at ?? null}, ${last?.outcome ?? null}, ${last?.reason ?? null})`,
    );
  addItem("w-old", 1);
  addItem("w-new", 2);
  addCheck("added", { outcome: "item_added", at: 100_000 });
  addProblem("added", "w-old", 50_000);
  addProblem("added", "w-new", 99_990);
  // 最後に足したタスクは完全に消え、前のタスクの問題の行だけが残っている。
  addCheck("purged", { outcome: "item_added", at: 100_001 });
  addProblem("purged", "w-old", 90_000);
  // タスクを足した回の後に、成功した。
  addCheck("passed", { outcome: "passed", at: 100_002 });
  addProblem("passed", "w-old", 100_000);
  addCheck("stuck", {
    outcome: "cannot_run",
    reason: "setup_failed",
    at: 100_003,
  });
  // 前の版が残した結果。
  addCheck("legacy", { outcome: "problem", at: 100_004 });
  addCheck("offline", { outcome: "unverified", at: 100_005 }, { network: 2 });
  addCheck(
    "slept",
    { outcome: "interrupted", at: 100_006 },
    { interruptions: 1 },
  );
  // 流し直しを待つ間に、人が入のまま保存し、続いた回数が 0 に戻った。
  addCheck("saved", { outcome: "unverified", at: 100_007 }, {}, 160_007);
  // 前の予定が確かめられずに終わり、次の予定の回が、結果を書かずにやり直しを待っている。
  addCheck("postponed", { outcome: "unverified", at: 100_008 });
  addCheck("fresh", null);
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
      ["phone_owner"],
      ["phone_push_subscriptions"],
      ["phones"],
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
      ["run_design_overviews"],
      ["run_design_refutations"],
      ["run_designs"],
      ["run_launches"],
      ["run_mockup_revisions"],
      ["run_mutation_tests"],
      ["run_recordings"],
      ["run_requirements"],
      ["run_sandboxes"],
      ["run_screenshots"],
      ["run_sessions"],
      ["runs"],
      ["saved_filters"],
      ["scheduled_check_cleanups"],
      ["scheduled_check_problems"],
      ["scheduled_check_results"],
      ["scheduled_checks"],
      ["server_starts"],
      ["setting_changes"],
      // AUTOINCREMENT の主キー(`work_item_status_changes.id` と `setting_changes.id`)の最後の値を、SQLite が持つ表。
      ["sqlite_sequence"],
      ["work_item_image_failures"],
      ["work_item_images"],
      ["work_item_overviews"],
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

  // 落ちたサーバーは、launchd が起こし直す。そのたびに退避が増えると、前の版の退避を押し出すため。
  test("keeps one backup of the same content when a migration fails again and again", () => {
    const { path, folder } = seedBrokenMigration();

    for (let start = 0; start < 3; start += 1) attempt(path, folder);

    expect(readdirSync(join(dir, "backups"))).toHaveLength(1);
  });

  test("names the backup after the newest start when it replaces one of the same content", () => {
    const { path, folder } = seedBrokenMigration();
    attempt(path, folder);
    const before = readdirSync(join(dir, "backups"));

    attempt(path, folder);

    expect(readdirSync(join(dir, "backups"))).not.toEqual(before);
  });

  test("keeps both backups when the database changed in between", () => {
    const { path, folder } = seedBrokenMigration();
    attempt(path, folder);
    // 大きさを変えずに、中身だけを変える。
    const db = new Database(path);
    db.run("PRAGMA user_version = 1");
    db.close();

    attempt(path, folder);

    expect(readdirSync(join(dir, "backups"))).toHaveLength(2);
  });

  test("leaves no file when the backup fails", () => {
    const path = join(dir, "app.db");
    const db = new Database(path);
    db.run("CREATE TABLE `note` (`text` text)");
    db.run(
      "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 50) INSERT INTO `note` SELECT hex(randomblob(2000)) FROM n",
    );
    db.close();
    // 途中のページを壊す。表の一覧は読めるが、写しは途中で失敗する。
    const bytes = readFileSync(path);
    writeFileSync(path, bytes.fill(0xff, 20 * 4096, 24 * 4096));

    attempt(path, MIGRATIONS_FOLDER);

    expect(readdirSync(join(dir, "backups"))).toEqual([]);
  });

  describe("when the backups of earlier starts are there", () => {
    const backupName = (day: number) =>
      `2026-01-${String(day).padStart(2, "0")}T00-00-00.000Z.db`;
    const DAYS = Array.from({ length: 25 }, (_, index) => index + 1);
    const backups = () => readdirSync(join(dir, "backups")).sort();

    // マイグレーションの当たっていない DB と、25日分の退避を置く。
    function seedBackups(): string {
      const path = join(dir, "app.db");
      new Database(path).close();
      mkdirSync(join(dir, "backups"));
      for (const day of DAYS) {
        writeFileSync(join(dir, "backups", backupName(day)), "");
      }
      return path;
    }

    test("keeps the newest 20, with the one it just made", () => {
      open(seedBackups());

      expect(backups()).toEqual([
        ...DAYS.slice(-19).map(backupName),
        expect.not.stringMatching(/^2026-01-/),
      ]);
    });

    test("keeps the one it just made even when the clock went back", () => {
      const path = seedBackups();
      for (const day of DAYS) {
        renameSync(
          join(dir, "backups", backupName(day)),
          join(dir, "backups", backupName(day).replace("2026", "2999")),
        );
      }

      open(path);

      expect(
        backups().filter((name) => !name.startsWith("2999-")),
      ).toHaveLength(1);
    });

    test.each([
      "0-before-the-trip.db",
      "2026-01-01.db",
      "2026-01-01T00-00-00.000Z.db.gz",
    ])("leaves a file that somebody put there (%s)", (name) => {
      const path = seedBackups();
      writeFileSync(join(dir, "backups", name), "");

      open(path);

      expect(backups()).toContain(name);
    });

    test("does not count a file that somebody put there", () => {
      const path = seedBackups();
      writeFileSync(join(dir, "backups", "2999-copy.db"), "");

      open(path);

      expect(backups()).toHaveLength(21);
    });

    // 書いている途中で止められた退避は、途中の名前のまま残る。
    test("does not count a backup that was cut off while it was written", () => {
      const path = seedBackups();
      writeFileSync(
        join(dir, "backups", "2999-01-01T00-00-00.000Z.db.partial"),
        "",
      );

      open(path);

      expect(backups().filter((name) => name.endsWith(".db"))).toHaveLength(20);
    });

    test("removes nothing when every migration is applied", () => {
      const path = seedBackups();
      rmSync(path);
      open(path).$client.close();

      open(path);

      expect(backups()).toEqual(DAYS.map(backupName));
    });

    test("removes nothing when backups are off", () => {
      const db = openDatabase(seedBackups(), { backup: false });
      closeAll.push(() => db.$client.close());

      expect(backups()).toEqual(DAYS.map(backupName));
    });

    test("removes nothing when a migration leaves a broken foreign key", () => {
      const path = seedBackups();
      const { folder, whens } = copyMigrations();
      addMigration(folder, {
        tag: "0001_orphan",
        when: Math.max(...whens) + 1,
        statement: BROKEN_FOREIGN_KEY,
      });

      attempt(path, folder);

      expect(backups()).toEqual(expect.arrayContaining(DAYS.map(backupName)));
    });

    describe("when one cannot be removed", () => {
      let log: ReturnType<typeof spyOn<Console, "error">>;

      beforeEach(() => {
        log = spyOn(console, "error").mockImplementation(() => {});
      });
      afterEach(() => {
        log.mockRestore();
      });

      // いちばん古い退避の名前で、消せないもの(フォルダ)を置く。
      function seedStuckBackup(): string {
        const path = seedBackups();
        rmSync(join(dir, "backups", backupName(1)));
        mkdirSync(join(dir, "backups", backupName(1)));
        return path;
      }

      test("still opens, and removes the others", () => {
        open(seedStuckBackup());

        expect(backups()).toHaveLength(21);
      });

      test("writes it to the log", () => {
        open(seedStuckBackup());

        expect(log.mock.calls.map(([message]) => message)).toEqual([
          "Failed to remove a database backup",
        ]);
      });

      test("keeps a backup that cannot be compared, and writes it to the log", () => {
        const { path, folder } = seedBrokenMigration();
        attempt(path, folder);
        const [first = ""] = backups();
        chmodSync(join(dir, "backups", first), 0o000);

        attempt(path, folder);

        expect([
          backups().includes(first),
          ...log.mock.calls.map(([message]) => message),
        ]).toEqual([true, "Failed to compare the database backups"]);
      });

      test("writes it to the log, and still opens, when the folder cannot be listed", () => {
        const path = seedBackups();
        const folder = join(dir, "backups");
        chmodSync(folder, 0o300);
        closeAll.push(() => chmodSync(folder, 0o700));

        open(path);

        expect(new Set(log.mock.calls.map(([message]) => message))).toEqual(
          new Set(["Failed to list the database backups"]),
        );
      });
    });
  });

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

  describe("when moving the last results of the scheduled checks to their history", () => {
    test("keeps every last result, and the item only when the same round added it", () => {
      const db = open(databaseBeforeCheckResults());

      expect(
        db.values(
          sql`SELECT id, repository_id, name, outcome, reason, finished_at, work_item_id FROM scheduled_check_results ORDER BY id`,
        ),
      ).toEqual([
        [1, "r", "added", "item_added", null, 100_000, "w-new"],
        [2, "r", "purged", "item_added", null, 100_001, null],
        [3, "r", "passed", "passed", null, 100_002, null],
        [4, "r", "stuck", "cannot_run", "setup_failed", 100_003, null],
        [5, "r", "legacy", "problem", null, 100_004, null],
        [6, "r", "offline", "unverified", null, 100_005, null],
        [7, "r", "slept", "interrupted", null, 100_006, null],
        [8, "r", "saved", "unverified", null, 100_007, null],
        [9, "r", "postponed", "unverified", null, 100_008, null],
      ]);
    });

    test("keeps what the user decided and the command that was approved", () => {
      const db = open(databaseBeforeCheckResults());

      const settings = createSqliteScheduledCheckStore(db, {
        clock: { now: () => new Date() },
        entry: "api",
      }).list("p");
      expect(settings).toHaveLength(10);
      expect(settings.find(({ id }) => id === "added")).toEqual({
        id: "added",
        repositoryId: "r",
        name: "added",
        enabled: true,
        approvedCommand: "run added",
        schedule: { cadence: "weekly", weekday: 1, minuteOfDay: 540 },
        passGhLogin: true,
      });
    });

    test("goes on with the same row for a check that was to be tried again", () => {
      const db = open(databaseBeforeCheckResults());
      const rounds = createSqliteScheduledCheckRoundStore(db);
      const at = new Date(200_000);

      for (const id of ["offline", "slept", "saved", "passed", "postponed"]) {
        rounds.begin(id, { id: `round-${id}`, at, nextDueAt: at });
        rounds.settle(
          `round-${id}`,
          settleRound({ kind: "passed" }, NO_STREAKS, "weekly"),
          at,
        );
      }

      const results = rounds.listResults("p");
      expect(results.get("offline")).toMatchObject([{ outcome: "passed" }]);
      expect(results.get("slept")).toMatchObject([{ outcome: "passed" }]);
      expect(results.get("saved")).toMatchObject([{ outcome: "passed" }]);
      // 流し直しでない回は、新しい行になる。
      expect(results.get("passed")).toHaveLength(2);
      expect(results.get("postponed")).toHaveLength(2);
      expect(results.has("fresh")).toBe(false);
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
