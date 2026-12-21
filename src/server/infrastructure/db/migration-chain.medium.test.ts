import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { z } from "zod";

import {
  describeMigrationProblems,
  findMigrationChainProblems,
  type MigrationFolderContents,
  REGENERATE_GUIDE,
} from "./migration-chain.test-support";

const MIGRATIONS_FOLDER = join(import.meta.dir, "migrations");
const SCHEMA_FILE = join(import.meta.dir, "schema.ts");
const DRIZZLE_KIT = join(
  import.meta.dir,
  "../../../../node_modules/.bin/drizzle-kit",
);

// 一時のフォルダの中での、マイグレーションのフォルダの名前。
const COPY_NAME = "migrations";

const journalFile = z.object({
  entries: z.array(z.object({ idx: z.number(), tag: z.string() })),
});
// 書き戻すときに、検査で使わない欄も残すための形。
const rawJournalFile = z.looseObject({ entries: z.array(z.unknown()) });
const snapshotFile = z.object({ id: z.string(), prevId: z.string() });

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "afk-factory-migration-chain-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function readFolder(folder: string): MigrationFolderContents {
  const meta = join(folder, "meta");
  const journal = journalFile.parse(
    JSON.parse(readFileSync(join(meta, "_journal.json"), "utf8")),
  ).entries;
  const snapshots = readdirSync(meta)
    .filter((file) => file.endsWith("_snapshot.json"))
    .map((file) => ({
      file,
      ...snapshotFile.parse(JSON.parse(readFileSync(join(meta, file), "utf8"))),
    }));
  const sqlFiles = readdirSync(folder).filter((file) => file.endsWith(".sql"));
  return { journal, sqlFiles, snapshots };
}

function listFiles(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" }).sort();
}

// リポジトリのマイグレーションを一時のフォルダに写し、写しへ drizzle-kit generate を流す。
function copyMigrations(): string {
  const copy = join(dir, COPY_NAME);
  cpSync(MIGRATIONS_FOLDER, copy, { recursive: true });
  return copy;
}

// drizzle-kit generate が写しに足したファイルを返す。
async function generatedFiles(copy: string): Promise<string[]> {
  const before = new Set(listFiles(copy));
  const journalBefore = readFileSync(join(copy, "meta/_journal.json"), "utf8");
  // drizzle-kit 0.x は、出力先を cwd からの相対パスとして読むので、一時のフォルダで流す。
  const child = Bun.spawn(
    [
      "bun",
      "--bun",
      DRIZZLE_KIT,
      "generate",
      "--dialect",
      "sqlite",
      "--schema",
      SCHEMA_FILE,
      "--out",
      COPY_NAME,
    ],
    { cwd: dir, stdin: "ignore", stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  const added = listFiles(copy).filter((file) => !before.has(file));
  const journalChanged =
    readFileSync(join(copy, "meta/_journal.json"), "utf8") !== journalBefore;
  if (added.length > 0 || journalChanged) return added;
  // drizzle-kit は、失敗しても終了コード 0 を返すことがあるので、出力で確かめる。
  if (exitCode !== 0 || !stdout.includes("No schema changes")) {
    throw new Error(
      `drizzle-kit generate did not finish (exit ${exitCode}):\n${stdout}\n${stderr}`,
    );
  }
  return [];
}

describe("the repository's migrations", () => {
  test("are chained one after another", () => {
    const problems = findMigrationChainProblems(readFolder(MIGRATIONS_FOLDER));
    if (problems.length > 0)
      throw new Error(describeMigrationProblems(problems));
  });

  test("match schema.ts, so that generating adds nothing", async () => {
    const added = await generatedFiles(copyMigrations());
    if (added.length > 0) {
      throw new Error(
        `drizzle-kit generate added ${added.join(", ")}; schema.ts and the migrations differ.\n${REGENERATE_GUIDE}`,
      );
    }
  }, 30_000);
});

describe("generatedFiles", () => {
  test("finds the migration that a drifted schema needs", async () => {
    const copy = copyMigrations();
    const contents = readFolder(copy);
    const last = contents.journal.at(-1);
    if (last === undefined) throw new Error("no migrations to drop");
    const prefix = last.tag.slice(0, 4);
    // 最後のマイグレーションを捨て、schema.ts がマイグレーションより進んだ状態にする。
    rmSync(join(copy, `${last.tag}.sql`));
    rmSync(join(copy, "meta", `${prefix}_snapshot.json`));
    const journalPath = join(copy, "meta/_journal.json");
    const journal = rawJournalFile.parse(
      JSON.parse(readFileSync(journalPath, "utf8")),
    );
    writeFileSync(
      journalPath,
      JSON.stringify({ ...journal, entries: journal.entries.slice(0, -1) }),
    );

    const added = await generatedFiles(copy);

    expect(added).toContain(join("meta", `${prefix}_snapshot.json`));
    expect(added.some((file) => file.endsWith(".sql"))).toBe(true);
  }, 30_000);
});
