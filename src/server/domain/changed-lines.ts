import { diffHunks } from "@/server/domain/diff-hunks";

/** 変更の後のファイルごとの、足した行の番号(1から数える)。キーは、リポジトリ直下からのパス。足した行のないファイルは持たない。 */
export type ChangedLines = ReadonlyMap<string, ReadonlySet<number>>;

/**
 * unified diff から、変更の後のファイルごとに、足した行の番号を求める。
 *
 * @param diff git の unified diff の全文(`GitWorkspace.textDiff`)。
 * @returns ファイルごとの足した行。
 */
export function changedLinesOf(diff: string): ChangedLines {
  const changed = new Map<string, Set<number>>();
  for (const { newPath, newStart, lines } of diffHunks(diff)) {
    if (newPath === null) continue;
    let line = newStart;
    for (const text of lines) {
      if (text.startsWith("-")) continue;
      if (text.startsWith("+")) {
        const added = changed.get(newPath) ?? new Set<number>();
        changed.set(newPath, added.add(line));
      }
      line += 1;
    }
  }
  return changed;
}
