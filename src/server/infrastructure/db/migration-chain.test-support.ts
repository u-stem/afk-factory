/** journal の1行のうち、つながりの検査に使う欄。 */
export interface ChainJournalEntry {
  idx: number;
  tag: string;
}

/** snapshot の1つのファイルのうち、つながりの検査に使う欄。 */
export interface ChainSnapshot {
  /** `meta/` の中のファイル名（例: `0000_snapshot.json`）。 */
  file: string;
  id: string;
  prevId: string;
}

/** マイグレーションのフォルダから読んだ、つながりの検査の入力。 */
export interface MigrationFolderContents {
  journal: readonly ChainJournalEntry[];
  /** フォルダの直下の `.sql` のファイル名。 */
  sqlFiles: readonly string[];
  snapshots: readonly ChainSnapshot[];
}

// drizzle-kit が、最初の snapshot の prevId に書く値。
const ROOT_PREV_ID = "00000000-0000-0000-0000-000000000000";

/** つながりの崩れで落ちたときに添える、衝突の後の作り直しの手順への案内。 */
export const REGENERATE_GUIDE =
  "Regenerate the migrations as described in \"マイグレーション\" of docs/development/database.md: discard this branch's migrations, take main's journal and snapshots, and run `bun run db:generate --name <name>`.";

/**
 * schema.ts とマイグレーションのずれで落ちたときに添える案内。
 *
 * よくある原因は生成の流し忘れなので、ブランチのマイグレーションを捨てさせない。
 */
export const SCHEMA_DRIFT_GUIDE =
  'Run `bun run db:generate --name <name>` to add the migration that schema.ts needs (see "マイグレーション" of docs/development/database.md). Do not discard the migrations of this branch unless their numbers collide with main.';

/**
 * 名前の変更に見えるずれで、drizzle-kit が端末なしに尋ねられず止まったときに添える案内。
 */
export const SCHEMA_RENAME_GUIDE =
  'drizzle-kit asks whether a column or table was renamed, which needs a TTY. Answer it as described in "マイグレーション" of docs/development/database.md, for example with `script -q /dev/null bun run db:generate --name <name>`.';

// drizzle-kit は、tag の先頭に4桁の番号を付ける。
function numberPrefix(idx: number): string {
  return String(idx).padStart(4, "0");
}

// idx が位置と一致し、tag が idx の番号で始まれば、番号も名前も昇順に並び、重ならない。
function journalProblems(journal: readonly ChainJournalEntry[]): string[] {
  const problems: string[] = [];
  journal.forEach((entry, position) => {
    if (entry.idx !== position) {
      problems.push(
        `journal entry "${entry.tag}" has idx ${entry.idx}, expected ${position}`,
      );
    }
    if (!entry.tag.startsWith(`${numberPrefix(entry.idx)}_`)) {
      problems.push(
        `journal entry "${entry.tag}" does not start with its number ${numberPrefix(entry.idx)}`,
      );
    }
  });
  return problems;
}

// 期待する名前と、実際の名前の差を、両方の向きで並べる。
function fileSetProblems(
  kind: string,
  expected: readonly string[],
  actual: readonly string[],
): string[] {
  const actualSet = new Set(actual);
  const expectedSet = new Set(expected);
  return [
    ...expected
      .filter((name) => !actualSet.has(name))
      .map((name) => `${kind} "${name}" is in the journal but missing`),
    ...actual
      .filter((name) => !expectedSet.has(name))
      .map((name) => `${kind} "${name}" is not in the journal`),
  ];
}

function chainProblems(
  journal: readonly ChainJournalEntry[],
  snapshots: readonly ChainSnapshot[],
): string[] {
  const byFile = new Map(
    snapshots.map((snapshot) => [snapshot.file, snapshot]),
  );
  const problems: string[] = [];
  const seenIds = new Set<string>();
  let previous: ChainSnapshot | undefined;
  // 1つ前の snapshot が欠けていると、prevId が指すべき id は分からない。
  let previousMissing = false;
  for (const entry of journal) {
    const snapshot = byFile.get(`${numberPrefix(entry.idx)}_snapshot.json`);
    // 欠けた snapshot は、ファイルの組の検査が知らせる。
    if (snapshot === undefined) {
      previousMissing = true;
      continue;
    }
    const expected = previous === undefined ? ROOT_PREV_ID : previous.id;
    if (!previousMissing && snapshot.prevId !== expected) {
      problems.push(
        `snapshot "${snapshot.file}" has prevId ${snapshot.prevId}, expected ${expected}${previous === undefined ? "" : ` (the id of "${previous.file}")`}`,
      );
    }
    if (seenIds.has(snapshot.id)) {
      problems.push(
        `snapshot "${snapshot.file}" has the id ${snapshot.id} of an earlier snapshot`,
      );
    }
    seenIds.add(snapshot.id);
    previous = snapshot;
    previousMissing = false;
  }
  return problems;
}

/**
 * マイグレーションの journal、SQL、snapshot のつながりの崩れを並べる。
 *
 * 並行する PR の衝突の解消で、journal や snapshot を手でつなぎ合わせたときに
 * 起きる崩れを見つけるためのもの。
 * @param contents フォルダから読んだ journal とファイル
 * @returns 崩れの説明。崩れがなければ空
 */
export function findMigrationChainProblems(
  contents: MigrationFolderContents,
): string[] {
  const { journal, sqlFiles, snapshots } = contents;
  return [
    ...journalProblems(journal),
    ...fileSetProblems(
      "SQL file",
      journal.map((entry) => `${entry.tag}.sql`),
      sqlFiles,
    ),
    ...fileSetProblems(
      "snapshot",
      journal.map((entry) => `${numberPrefix(entry.idx)}_snapshot.json`),
      snapshots.map((snapshot) => snapshot.file),
    ),
    ...chainProblems(journal, snapshots),
  ];
}

/**
 * 崩れの説明を、作り直しの案内を添えた1つの文にする。
 * @param problems `findMigrationChainProblems` などが返した崩れの説明
 * @returns 崩れがなければ空の文字列
 */
export function describeMigrationProblems(problems: readonly string[]): string {
  if (problems.length === 0) return "";
  return [...problems.map((problem) => `- ${problem}`), REGENERATE_GUIDE].join(
    "\n",
  );
}
