import { describe, expect, test } from "bun:test";

import {
  type ChainJournalEntry,
  type ChainSnapshot,
  describeMigrationProblems,
  findMigrationChainProblems,
  type MigrationFolderContents,
  REGENERATE_GUIDE,
  SCHEMA_DRIFT_GUIDE,
  SCHEMA_RENAME_GUIDE,
} from "./migration-chain.test-support";

const ROOT = "00000000-0000-0000-0000-000000000000";

// つながりの崩れていない、3つのマイグレーションのフォルダ。
function healthy(): {
  journal: ChainJournalEntry[];
  sqlFiles: string[];
  snapshots: ChainSnapshot[];
} {
  return {
    journal: [
      { idx: 0, tag: "0000_create" },
      { idx: 1, tag: "0001_add" },
      { idx: 2, tag: "0002_drop" },
    ],
    sqlFiles: ["0000_create.sql", "0001_add.sql", "0002_drop.sql"],
    snapshots: [
      { file: "0000_snapshot.json", id: "a", prevId: ROOT },
      { file: "0001_snapshot.json", id: "b", prevId: "a" },
      { file: "0002_snapshot.json", id: "c", prevId: "b" },
    ],
  };
}

function problemsOf(contents: MigrationFolderContents): string[] {
  return findMigrationChainProblems(contents);
}

describe("findMigrationChainProblems", () => {
  test("finds nothing in a healthy folder", () => {
    expect(problemsOf(healthy())).toEqual([]);
  });

  test("finds nothing in an empty folder", () => {
    expect(problemsOf({ journal: [], sqlFiles: [], snapshots: [] })).toEqual(
      [],
    );
  });

  test("finds an idx that skips a number", () => {
    const contents = healthy();
    contents.journal[2] = { idx: 3, tag: "0003_drop" };
    expect(problemsOf(contents)).toContain(
      'journal entry "0003_drop" has idx 3, expected 2',
    );
  });

  test("finds two entries with the same number", () => {
    const contents = healthy();
    contents.journal[2] = { idx: 1, tag: "0001_drop" };
    contents.sqlFiles[2] = "0001_drop.sql";
    expect(problemsOf(contents)).toContain(
      'journal entry "0001_drop" has idx 1, expected 2',
    );
  });

  test("finds a tag whose number differs from its idx", () => {
    const contents = healthy();
    contents.journal[2] = { idx: 2, tag: "0001_drop" };
    contents.sqlFiles[2] = "0001_drop.sql";
    expect(problemsOf(contents)).toEqual([
      'journal entry "0001_drop" does not start with its number 0002',
    ]);
  });

  test("finds the same tag twice through its number", () => {
    const contents = healthy();
    contents.journal.push({ idx: 3, tag: "0002_drop" });
    expect(problemsOf(contents)).toContain(
      'journal entry "0002_drop" does not start with its number 0003',
    );
  });

  test("finds an SQL file missing for a journal entry", () => {
    const contents = healthy();
    contents.sqlFiles.pop();
    expect(problemsOf(contents)).toEqual([
      'SQL file "0002_drop.sql" is in the journal but missing',
    ]);
  });

  test("finds an SQL file left out of the journal", () => {
    const contents = healthy();
    contents.sqlFiles.push("0002_other.sql");
    expect(problemsOf(contents)).toEqual([
      'SQL file "0002_other.sql" is not in the journal',
    ]);
  });

  test("finds a snapshot missing for a journal entry", () => {
    const contents = healthy();
    contents.snapshots.splice(1, 1);
    expect(problemsOf(contents)).toEqual([
      'snapshot "0001_snapshot.json" is in the journal but missing',
    ]);
  });

  test("checks the chain again after a missing snapshot", () => {
    const contents = healthy();
    contents.journal.push({ idx: 3, tag: "0003_more" });
    contents.sqlFiles.push("0003_more.sql");
    contents.snapshots.push({
      file: "0003_snapshot.json",
      id: "d",
      prevId: "z",
    });
    contents.snapshots.splice(1, 1);
    expect(problemsOf(contents)).toEqual([
      'snapshot "0001_snapshot.json" is in the journal but missing',
      'snapshot "0003_snapshot.json" has prevId z, expected c (the id of "0002_snapshot.json")',
    ]);
  });

  test("finds a snapshot left out of the journal", () => {
    const contents = healthy();
    contents.snapshots.push({
      file: "0003_snapshot.json",
      id: "d",
      prevId: "c",
    });
    expect(problemsOf(contents)).toEqual([
      'snapshot "0003_snapshot.json" is not in the journal',
    ]);
  });

  test("finds a first snapshot that points to another snapshot", () => {
    const contents = healthy();
    contents.snapshots[0] = {
      file: "0000_snapshot.json",
      id: "a",
      prevId: "z",
    };
    expect(problemsOf(contents)).toEqual([
      `snapshot "0000_snapshot.json" has prevId z, expected ${ROOT}`,
    ]);
  });

  test("finds a fork where two snapshots point to the same one", () => {
    const contents = healthy();
    contents.snapshots[2] = {
      file: "0002_snapshot.json",
      id: "c",
      prevId: "a",
    };
    expect(problemsOf(contents)).toEqual([
      'snapshot "0002_snapshot.json" has prevId a, expected b (the id of "0001_snapshot.json")',
    ]);
  });

  test("finds a snapshot that reuses an earlier id", () => {
    const contents = healthy();
    contents.snapshots[2] = {
      file: "0002_snapshot.json",
      id: "a",
      prevId: "b",
    };
    expect(problemsOf(contents)).toEqual([
      'snapshot "0002_snapshot.json" has the id a of an earlier snapshot',
    ]);
  });
});

describe("describeMigrationProblems", () => {
  test("is empty without problems", () => {
    expect(describeMigrationProblems([])).toBe("");
  });

  test("lists the problems and points to the regeneration steps", () => {
    expect(describeMigrationProblems(["one", "two"])).toBe(
      `- one\n- two\n${REGENERATE_GUIDE}`,
    );
    expect(REGENERATE_GUIDE).toContain("docs/development/database.md");
  });

  test("tells a schema drift to generate, not to discard", () => {
    expect(SCHEMA_DRIFT_GUIDE).toContain("bun run db:generate --name");
    expect(SCHEMA_DRIFT_GUIDE).toContain("docs/development/database.md");
  });

  test("tells a rename how to answer drizzle-kit", () => {
    expect(SCHEMA_RENAME_GUIDE).toContain("script -q /dev/null");
    expect(SCHEMA_RENAME_GUIDE).toContain("docs/development/database.md");
  });
});
