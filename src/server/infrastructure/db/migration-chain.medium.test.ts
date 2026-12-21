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
  SCHEMA_DRIFT_GUIDE,
} from "./migration-chain.test-support";

const MIGRATIONS_FOLDER = join(import.meta.dir, "migrations");
const SCHEMA_FILE = join(import.meta.dir, "schema.ts");
// 一時のフォルダの schema からは、パッケージを名前で解決できないので、パスで読む。
const SQLITE_CORE = join(
  import.meta.dir,
  "../../../../node_modules/drizzle-orm/sqlite-core/index.js",
);
const DRIZZLE_KIT = join(
  import.meta.dir,
  "../../../../node_modules/.bin/drizzle-kit",
);

const JOURNAL_FILE = join("meta", "_journal.json");

// 一時のフォルダの中での、マイグレーションのフォルダの名前。
const COPY_NAME = "migrations";

const journalFile = z.object({
  entries: z.array(z.object({ idx: z.number(), tag: z.string() })),
});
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

// drizzle-kit generate が写しに足したか書き換えたファイルを返す。
async function generatedFiles(
  copy: string,
  schemaFile: string = SCHEMA_FILE,
): Promise<string[]> {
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
      schemaFile,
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
  const changed = journalChanged ? [...added, JOURNAL_FILE] : added;
  if (changed.length > 0) return changed;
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
        `drizzle-kit generate changed ${added.join(", ")}; schema.ts and the migrations differ.\n${SCHEMA_DRIFT_GUIDE}`,
      );
    }
  }, 30_000);
});

describe("generatedFiles", () => {
  test("finds the migration that a drifted schema needs", async () => {
    // リポジトリの最後のマイグレーションの中身に頼らないよう、表を1つ足した schema を書く。
    const drifted = join(dir, "drifted-schema.ts");
    writeFileSync(
      drifted,
      [
        `export * from ${JSON.stringify(SCHEMA_FILE)};`,
        `import { sqliteTable, text } from ${JSON.stringify(SQLITE_CORE)};`,
        `export const driftProbe = sqliteTable("drift_probe", { id: text("id").primaryKey() });`,
        "",
      ].join("\n"),
    );

    const changed = await generatedFiles(copyMigrations(), drifted);

    expect(changed).toContain(JOURNAL_FILE);
    expect(changed.some((file) => file.endsWith("_snapshot.json"))).toBe(true);
    expect(changed.some((file) => file.endsWith(".sql"))).toBe(true);
  }, 30_000);
});
