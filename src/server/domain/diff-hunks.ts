import { pathOfHeaderLine } from "@/server/domain/diff-text";

/** unified diff の hunk の1つ。 */
export type DiffHunk = {
  /** 変更の前のファイルのパス。足したファイルでは null。 */
  readonly oldPath: string | null;
  /** 変更の後のファイルのパス。消したファイルでは null。 */
  readonly newPath: string | null;
  /** 変更の後の、最初の行の番号(1から数える)。 */
  readonly newStart: number;
  /** 見出しの後ろに git が付けた、直前の宣言の行。なければ空。 */
  readonly heading: string;
  /** 先頭の印(空白、`-`、`+`)を付けたままの行。「\ No newline at end of file」は入らない。 */
  readonly lines: readonly string[];
};

// hunk の見出し。行数を省いたときは、1行である。
const HUNK = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?/;

/**
 * unified diff を、hunk に分ける。
 *
 * hunk の中は、見出しの行数だけを読む。中の行が `+++ ` や `diff --git ` に見える文でも、見出しと取り違えないため。
 * 引用符の付いたパスは、元の文字に戻す。
 *
 * @param diff git の unified diff の全文(`GitWorkspace.textDiff`)。
 * @returns hunk。差分に書かれた順。
 */
export function diffHunks(diff: string): readonly DiffHunk[] {
  const hunks: DiffHunk[] = [];
  const rest = diff.split("\n").values();
  let oldPath: string | null = null;
  let newPath: string | null = null;
  for (const text of rest) {
    if (text.startsWith("--- ")) oldPath = pathOfHeaderLine(text);
    if (text.startsWith("+++ ")) newPath = pathOfHeaderLine(text);
    const header = HUNK.exec(text);
    if (header === null) continue;
    const [whole, before, start, after] = header;
    hunks.push({
      oldPath,
      newPath,
      newStart: Number(start),
      heading: text.slice(whole.length),
      lines: takeBody(rest, Number(before ?? 1), Number(after ?? 1)),
    });
  }
  return hunks;
}

// 見出しの行数だけ、hunk の行を取り出す。
function takeBody(
  rest: Iterator<string>,
  before: number,
  after: number,
): readonly string[] {
  const lines: string[] = [];
  let oldLeft = before;
  let newLeft = after;
  while (oldLeft > 0 || newLeft > 0) {
    const next = rest.next();
    if (next.done === true) break;
    const text = next.value;
    // 「\ No newline at end of file」は、どちらの行数にも入らない。
    if (text.startsWith("\\")) continue;
    if (!text.startsWith("+")) oldLeft -= 1;
    if (!text.startsWith("-")) newLeft -= 1;
    lines.push(text);
  }
  return lines;
}
