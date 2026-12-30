/** コマンドを、そのまま描く文と、符号で見せる1文字に分けたもの。 */
export type CommandPart = {
  readonly kind: "text" | "code";
  readonly text: string;
};

// 見えないか、ほかの文字と見分けられない文字。普通の空白、改行、タブは除く。
// - `C`: 制御文字、向きを変える文字や幅のない文字、私用領域、対のないサロゲート、割り当てのない文字
// - `Z`: 普通の空白と見分けられない空白(NBSP、全角の空白など)と、行と段落の区切り
// - `Default_Ignorable_Code_Point`: 異体字選択子、ハングルの埋め字など、描画で無視される文字
// - U+2800: 点字の空白
// - U+FFFC: 埋め込みの場所を示す文字。記号に分類されるが、描くと空白に見える
// - U+FA2E、U+FA2F: 互換漢字。macOS の字体に字形がなく、空白に見える
// 後ろの2行は、分類の名前では選べない。残りの文字を macOS の Chromium で1つずつ描き、何も見えなかったものを足した。
// 絵文字を組み立てる文字(U+200D、U+FE0F)も含む。絵文字の見た目より、隠れた文字を残さないことを優先する。
const UNCLEAR =
  /(?![ \n\t])[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800\uFA2E\uFA2F\uFFFC]/gu;

function codePointText(char: string): string {
  // 正規表現が合った1文字だけが来るので、`undefined` にはならない。`Number()` は型を絞るために使う。
  const hex = Number(char.codePointAt(0)).toString(16).toUpperCase();
  return `U+${hex.padStart(4, "0")}`;
}

/**
 * コマンドを、見えない文字の所で分ける。
 *
 * 人は、画面で見たコマンドを承認する。見えない文字をそのまま描くと、中身の違いに気づけない。
 * `U+200B` と書いてあるだけの文と見分けられるよう、つなげずに、種類を付けて返す。
 *
 * @param text コマンドの全文か、その1行。
 * @returns 元の並びのままの部分。`code` の `text` は、`U+200B` の形の符号である。
 */
export function commandParts(text: string): readonly CommandPart[] {
  const parts: CommandPart[] = [];
  let from = 0;
  for (const { 0: char, index } of text.matchAll(UNCLEAR)) {
    if (index > from) {
      parts.push({ kind: "text", text: text.slice(from, index) });
    }
    parts.push({ kind: "code", text: codePointText(char) });
    from = index + char.length;
  }
  if (from < text.length) parts.push({ kind: "text", text: text.slice(from) });
  return parts;
}

/**
 * コマンドに、符号で見せる文字があるか。
 *
 * @param text コマンドの全文。
 */
export function hasUnclearCharacter(text: string): boolean {
  return commandParts(text).some(({ kind }) => kind === "code");
}
