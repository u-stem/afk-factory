import { pathOfHeaderLine } from "@/server/domain/diff-text";

/** 変更の後のファイルごとの、足した行の番号(1から数える)。キーは、リポジトリ直下からのパス。足した行のないファイルは持たない。 */
export type ChangedLines = ReadonlyMap<string, ReadonlySet<number>>;

// hunk の見出し。行数を省いたときは、1行である。
const HUNK = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/**
 * unified diff から、変更の後のファイルごとに、足した行の番号を求める。
 *
 * hunk の中は、見出しの行数だけを読む。中の行が `+++ ` や `diff --git ` に見える文でも、見出しと取り違えないため。
 * 引用符の付いたパスは、元の文字に戻す。
 *
 * @param diff git の unified diff の全文(`GitWorkspace.textDiff`)。
 * @returns ファイルごとの足した行。
 */
export function changedLinesOf(diff: string): ChangedLines {
  const changed = new Map<string, Set<number>>();
  let path: string | null = null;
  // hunk の残りの行数(変更の前と後)と、次の行の、変更の後の番号。
  let before = 0;
  let after = 0;
  let line = 0;
  for (const text of diff.split("\n")) {
    if (before > 0 || after > 0) {
      // 「\ No newline at end of file」は、どちらの行数にも入らない。
      if (text.startsWith("\\")) continue;
      if (text.startsWith("-")) {
        before -= 1;
        continue;
      }
      if (text.startsWith("+")) {
        if (path !== null) {
          const lines = changed.get(path) ?? new Set<number>();
          changed.set(path, lines.add(line));
        }
      } else {
        before -= 1;
      }
      after -= 1;
      line += 1;
      continue;
    }
    if (text.startsWith("diff --git ")) {
      path = null;
    } else if (text.startsWith("+++ ")) {
      path = pathOfHeaderLine(text);
    } else {
      const hunk = HUNK.exec(text);
      if (hunk === null) continue;
      before = Number(hunk[1] ?? 1);
      line = Number(hunk[2]);
      after = Number(hunk[3] ?? 1);
    }
  }
  return changed;
}
