import { generateDiffFile } from "@git-diff-view/file";

/** 差分の部品(`@git-diff-view`)が描く、1つのファイルの差分。 */
export type DiffFile = ReturnType<typeof generateDiffFile>;

// 色分けするファイル。包みに入れた言語は YAML だけである(tools/build/highlight-plugin.ts)。
const YAML_PATH = /\.ya?ml$/i;

// 変わった部分(ハンク)の前後に出す行の数。ライブラリの既定は 4 行である。
const CONTEXT_LINES = 3;

/**
 * 色分けする中身の、片側の文字の数の上限。前か後の中身が超えれば、色分けせずに出す。
 *
 * 色分けは描く前に同期で済ませるので、大きなファイルでは画面が数秒止まるため。
 */
export const HIGHLIGHT_MAX_CHARS = 100_000;

/** 隠れた行をすべて広げる操作の名前。ライブラリのハンクの操作と、ファイルごとの操作で揃える。 */
export const EXPAND_ALL_TEXT = "すべて広げる";

// 広げる操作の、ライブラリの英語の名前(`data-title`)と、日本語の読み上げの名前。
const EXPAND_LABELS: Readonly<Record<string, string>> = {
  "Expand Up": "上へ広げる",
  "Expand Down": "下へ広げる",
  "Expand All": EXPAND_ALL_TEXT,
};

/**
 * 差分に色分けを付けるファイルか。YAML のファイルで、前と後の中身が `HIGHLIGHT_MAX_CHARS` 以下のときだけ付ける。
 *
 * @param path ファイルのパス。拡張子で決める。
 * @param text 前と後の中身。ない側は空の文字列で渡す。
 */
export function highlightsSyntax(
  path: string,
  text: { readonly before: string; readonly after: string },
): boolean {
  return (
    YAML_PATH.test(path) &&
    text.before.length <= HIGHLIGHT_MAX_CHARS &&
    text.after.length <= HIGHLIGHT_MAX_CHARS
  );
}

/**
 * 前と後の中身から、1列(unified)の差分を組み立てる。
 *
 * 色分けするファイル(`highlightsSyntax`)は、ここで色分けまで済ませる(同期)。描いた後に色が替わって、ちらつかないようにするため。
 * ほかのファイルは色分けしない。YAML のほかの言語は包みに入っていないため。大きな YAML のファイルも、画面を止めないため色分けしない。
 * 中身の文字は、ライブラリが HTML の特別な文字を逃がしてから描く。
 *
 * @param path ファイルのパス。拡張子で、色分けするかを決める。
 * @param before 前の中身。ないファイルは空の文字列で渡す。
 * @param after 後の中身。ないファイルは空の文字列で渡す。
 * @returns ハンクの前後 3 行だけを出し、ほかの行を広げる操作の後ろに隠した差分。
 */
export function buildDiffFile(
  path: string,
  before: string,
  after: string,
): DiffFile {
  const highlight = highlightsSyntax(path, { before, after });
  const lang = highlight ? "yaml" : "plaintext";
  const file = generateDiffFile(path, before, path, after, lang, lang, {
    context: CONTEXT_LINES,
  });
  if (highlight) file.init();
  else file.initRaw();
  file.buildUnifiedDiffLines();
  return file;
}

/**
 * 広げる操作で出せる、隠れた行が残っているか。
 *
 * @param file 組み立てた差分。
 */
export function hasHiddenLines(file: DiffFile): boolean {
  for (let index = 0; index < file.unifiedLineLength; index++) {
    if (file.getUnifiedLine(index).isHidden === true) return true;
  }
  return false;
}

/**
 * 広げる操作の、日本語の読み上げの名前。
 *
 * @param title ライブラリがボタンに付ける英語の名前(`data-title`)。
 * @returns 日本語の名前。知らない名前なら undefined。
 */
export function expandButtonLabel(
  title: string | undefined,
): string | undefined {
  return title === undefined ? undefined : EXPAND_LABELS[title];
}
