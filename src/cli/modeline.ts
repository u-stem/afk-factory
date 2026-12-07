/**
 * エディタの設定を書き換える行(modeline)を探す。
 *
 * `afkctl edit --edit` は、サーバーの説明をエディタで開く。説明は、MCP の入口から別のエージェントが書いたかもしれない。
 * vim の modeline と Emacs のファイル変数は、開いたエディタの設定を、ファイルの中身から書き換えるので、開く前に探して断る。
 *
 * 見逃すと、エディタの設定を書き換えられる。見誤って止めると、`edit --edit` は無視する指定もなく断る。
 * そのため、エディタ自身の読み方に合わせ、読まない書き方は見つけない。版によって読み方が変わる書き方だけは、見逃さないよう、見つける。
 */

/** 見つけた行。`line` は 1 から数える。 */
export type Modeline = {
  readonly line: number;
  readonly kind: "vim" | "emacs-mode" | "emacs-variables";
};

// vim が modeline を探す、先頭と末尾の行数(`modelines` の既定)。
const VIM_WINDOW = 5;

// Emacs の `Local Variables:` を探す、末尾の文字数。Emacs と同じく 3000 文字である。
const EMACS_TAIL_CHARS = 3000;

// Emacs が `-*- … -*-` を読む、先頭の行数。1行目と、シバンの次の2行目。
const EMACS_MODE_LINES = 2;

// vim が空白と見なす文字。ASCII の空白、タブ、改行、垂直タブ、改頁、復帰だけである(全角の空白や NBSP は含まない)。
const VIM_SPACE = String.raw`[\t-\r ]`;

// `vim` の後に付く、版の指定。`vim700:`、`vim>700:`、`vim>:`、`vim<700:`、`vim=700:`。
// 比べる記号が `<` と `=` のときは、数字がないと、どの版の vim も読まない。`>` だけが、数字なしで読まれる。
// 版は、読む側の vim の版と比べて決まる(`vim9999:` と `vim<700:` は、vim 9.1 は読まないが、版が違えば読む)ので、数字は何でも見つける。
const VIM_VERSION = String.raw`(?:>\d*|[<=]\d+|\d+)?`;

// vim の modeline。`vi:`、`vim:` は、行頭か空白の後ろである。`ex:` は、空白の後ろだけで、行頭では読まれない。
// `Vim:`(大文字の V)は、コロンの後ろに `set ` が続く形だけが読まれる。
// どれも、`vi` や `vim` の前に語が付く(`regex:`、`lvi:`)ものと、大文字の `Ex:`、`VIM:` は読まれない。
const VIM_MODELINE = new RegExp(
  `(?:^|${VIM_SPACE})(?:vi:|vim${VIM_VERSION}:|Vim${VIM_VERSION}:[ \\t]*set[ \\t])|${VIM_SPACE}ex:`,
);

// Emacs のファイル変数の行。行の中ならどこでもよい。
const EMACS_MODE_LINE = /-\*-.*-\*-/s;

// Emacs のローカル変数の始まり。大文字と小文字は区別されない。
const EMACS_VARIABLES_START = /local variables:/;

// ローカル変数の終わりの行(`End:`)。コメントの印の後ろにも付くので、語の途中でなければよい(`weekend:` は終わりではない)。
const EMACS_VARIABLES_END = /(?<![a-z0-9])end:/i;

/**
 * 説明の中の、エディタの設定を書き換える行を探す。
 *
 * - vim: 先頭と末尾の 5 行の `vi:`、`vim:`、`ex:`、`Vim: set `(読まれる書き方だけ)
 * - Emacs: 先頭の 2 行の `-*- … -*-`
 * - Emacs: 末尾の 3000 文字の `Local Variables:` と、その後ろの `End:`(大文字と小文字は区別しない)
 *
 * @param text 説明。サーバーが返した、洗っていない文字列。
 * @returns 見つけた行。行の順。なければ空。
 */
export function findModelines(text: string): Modeline[] {
  // 先頭の BOM は、エディタが読み込むときに外す。行頭の位置を決めるのに邪魔なので、外して調べる。
  const body = text.startsWith("﻿") ? text.slice(1) : text;
  // 行は LF で分ける(vim も Emacs も、LF と CRLF が行の終わりで、CR だけでは分けない)。
  const lines = body.split("\n");
  // 最後が改行で終わる説明は、空の行が1つ余分にできる。エディタには、その行はない。
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  const found = new Map<number, Modeline>();
  const note = (index: number, kind: Modeline["kind"]) => {
    if (!found.has(index)) found.set(index, { line: index + 1, kind });
  };
  lines.forEach((line, index) => {
    const inVimWindow =
      index < VIM_WINDOW || index >= lines.length - VIM_WINDOW;
    if (inVimWindow && VIM_MODELINE.test(line)) note(index, "vim");
    if (index < EMACS_MODE_LINES && EMACS_MODE_LINE.test(line)) {
      note(index, "emacs-mode");
    }
  });
  // `g` の正規表現は、探し始める位置を持つ。呼ぶたびに新しく作り、持ち越さない。
  const marker = new RegExp(EMACS_VARIABLES_START, "gi");
  marker.lastIndex = Math.max(0, body.length - EMACS_TAIL_CHARS);
  for (let match = marker.exec(body); match; match = marker.exec(body)) {
    if (EMACS_VARIABLES_END.test(body.slice(marker.lastIndex))) {
      note(
        body.slice(0, match.index).split("\n").length - 1,
        "emacs-variables",
      );
    }
  }
  return [...found.values()].toSorted((a, b) => a.line - b.line);
}

const KIND_TEXTS = {
  vim: "vim の modeline",
  "emacs-mode": "Emacs のファイル変数",
  "emacs-variables": "Emacs のローカル変数",
} as const satisfies Record<Modeline["kind"], string>;

/**
 * 見つけた行を、どの行が何かの文にする。行の中身は、載せない。
 *
 * @param found `findModelines` が返した行。
 * @returns 例: `1 行目（vim の modeline）、14 行目（Emacs のローカル変数）`。
 */
export function describeModelines(found: readonly Modeline[]): string {
  return found
    .map(({ line, kind }) => `${line} 行目（${KIND_TEXTS[kind]}）`)
    .join("、");
}
