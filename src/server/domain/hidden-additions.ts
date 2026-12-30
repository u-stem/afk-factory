import type { TreeChange } from "@/server/domain/ci-files";
import { type DiffHunk, diffHunks } from "@/server/domain/diff-hunks";
import { hiddenCharacterRuns } from "@/server/domain/hidden-characters";
import { hasUiCodeExtension } from "@/server/domain/ui-code";

// 中身が文として差分に出るはずのファイル。コード、設定、文書の拡張子と、拡張子のない名前である。
// バイナリの拡張子を除く形にはしない。知らない種類の素材を足すたびに、当たってしまうため。
const TEXT_FILE = new RegExp(
  [
    // コード。画面のコードは、`ui-code.ts` の決まりを使い、ここには書かない。
    String.raw`\.(?:[cm]?[jt]sx?|pyi?|rb|php|go|rs|java|kts?|swift|[chmr]|cc|cpp|cxx|hh|hpp|hxx|cs|fsx?|vb|mm|scala|groovy|lua|p[lm]|(?:a|ba|c|da|fi|k|tc|z)?sh|ps1|psm1|bat|cmd|sql|exs?|dart|zig|nix|clj|hs|ml|el|vim|jl|sol|proto|graphql|gql|prisma|svg)$`,
    // 設定と文書
    String.raw`\.(?:mdx?|rst|adoc|txt|csv|tsv|xml|jsonc?|ya?ml|toml|ini|cfg|conf|env|properties|tf|tfvars|hcl|gradle|cmake|mod|sum|lock|npmrc|editorconfig|gitattributes|gitignore)$`,
    String.raw`(?:^|\/)(?:Makefile|Dockerfile[^/]*|Gemfile|Rakefile|Procfile)$`,
    String.raw`(?:^|\/)\.husky\/[^/.]+$`,
  ].join("|"),
  "i",
);

// 拡張子のない名前。
const NO_EXTENSION = /(?:^|\/)[^/.]+$/;

/**
 * 中身が文として差分に出るはずのファイルか答える。
 *
 * そのファイルが、git にバイナリとして扱われていれば、中身を差分で確かめられない。NUL を1つ入れたコードも当たる。
 * 拡張子のない実行ファイルは、スクリプトかバイナリかを名前で見分けられないので、どちらも当たる。バイナリでも、中身を確かめられないことは同じである。
 *
 * @param file 変わったファイル。`path` はリポジトリ直下からのパス。
 */
export function isTextFile({
  path,
  newMode,
}: Pick<TreeChange, "path" | "newMode">): boolean {
  return (
    TEXT_FILE.test(path) ||
    hasUiCodeExtension(path) ||
    (newMode === "100755" && NO_EXTENSION.test(path))
  );
}

// 行の前後の空白。後ろ側は、空白の並びの頭からだけ照らす。付けないと、行の途中の長い空白で、長さの2乗の時間がかかる。
// `trim()` は使わない。U+FEFF や U+2028 も、空白として落とすため。
const OUTER_SPACES = /^[ \t]+|(?<![ \t\r])[ \t\r]+$/g;

// 見えない文字のある、足した行か消した行。`text` は、前後の空白を除いた中身で、`hunk` は、差分の中の何番目の hunk かである。
type HiddenLine = {
  readonly path: string;
  readonly hunk: number;
  readonly text: string;
  readonly runs: readonly string[];
};

// 足した行のうち、ファイルの1行目の、`lines` の中の位置。なければ -1。
function firstLineIndex({ newStart, lines }: DiffHunk): number {
  return newStart === 1 ? lines.findIndex((line) => !line.startsWith("-")) : -1;
}

/**
 * 見えない文字のある、足した行(`+`)か消した行(`-`)を集める。
 *
 * ファイルの先頭の BOM は、ありふれた書き方で、コードも隠せないので、数えない。
 * 消した行では、何行目かが分からないので、行の頭にある BOM を、どれも数えない。打ち消せる数が減るだけで、足した文字は見落とさない。
 */
function hiddenLinesOf(
  hunks: readonly DiffHunk[],
  mark: "+" | "-",
): readonly HiddenLine[] {
  return hunks.flatMap((hunk, number) => {
    const path = mark === "+" ? hunk.newPath : hunk.oldPath;
    if (path === null) return [];
    const first = firstLineIndex(hunk);
    return hunk.lines.flatMap((line, index) => {
      if (!line.startsWith(mark)) return [];
      const body = line.slice(1);
      const text =
        mark === "-" || index === first ? body.replace(/^\uFEFF/, "") : body;
      // 差分は LF で分けてあり、CRLF の行は CR で終わる。LF を戻さないと、その CR が、単独の CR に見える。
      const runs = hiddenCharacterRuns(`${text}\n`).map((run) => run.text);
      return runs.length === 0
        ? []
        : [{ path, hunk: number, text: text.replace(OUTER_SPACES, ""), runs }];
    });
  });
}

// 値ごとの数。
function countsOf(values: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

// 残っていれば、1つ減らして true を返す。
function take(counts: Map<string, number>, value: string): boolean {
  const left = counts.get(value) ?? 0;
  if (left === 0) return false;
  counts.set(value, left - 1);
  return true;
}

/**
 * 差分で、描いても見えない文字を足したファイルを返す。
 *
 * 次のものは、足したことにしない。
 * - 動かしただけの行。前後の空白のほかが同じ行を、どこかのファイルで消したもの。改名も当たる
 * - 同じ hunk で書き換えた行に、前からあった並び。動かした行の分は、除いて数える
 * - ファイルの先頭の BOM
 * 離れた所か別のファイルで消した、中身の違う行とは、打ち消さない。関わりのない行を消して、足したことを隠せるため。
 *
 * @param diff git の unified diff の全文(`GitWorkspace.textDiff`)。
 * @returns ファイルのパス。差分の順で、重ならない。
 */
export function filesAddingHidden(diff: string): readonly string[] {
  // ほとんどの差分には1つもないので、hunk に分ける前に終える。
  if (hiddenCharacterRuns(diff).length === 0) return [];
  const hunks = diffHunks(diff);
  const added = hiddenLinesOf(hunks, "+");
  const removed = hiddenLinesOf(hunks, "-");
  const removedTexts = countsOf(removed.map(({ text }) => text));
  const addedTexts = countsOf(added.map(({ text }) => text));
  const written = added.filter(({ text }) => !take(removedTexts, text));
  const dropped = removed.filter(({ text }) => !take(addedTexts, text));
  const key = (hunk: number, run: string) => `${hunk} ${run}`;
  const keptRuns = countsOf(
    dropped.flatMap(({ hunk, runs }) => runs.map((run) => key(hunk, run))),
  );
  const paths = written
    .filter(
      ({ hunk, runs }) =>
        runs.filter((run) => !take(keptRuns, key(hunk, run))).length > 0,
    )
    .map(({ path }) => path);
  return Array.from(new Set(paths));
}
