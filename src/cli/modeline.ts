/**
 * エディタの設定を書き換える行(modeline)を探す。
 *
 * `afkctl edit --edit` は、サーバーの説明をエディタで開く。説明は、MCP の入口から別のエージェントが書いたかもしれない。
 * vim の modeline と Emacs のファイル変数は、開いたエディタの設定を、ファイルの中身から書き換えるので、開く前に探して断る。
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

// vim の modeline。`vi:`、`vim:`、`ex:` の前は、行頭か空白である(`regex:` のような語を拾わないため)。
// `vim700:` や `vim>=700:` のように、版を付ける書き方もある。見逃さないよう、大文字と小文字は区別しない。
const VIM_MODELINE = /(?:^|\s)(?:vi|vim|ex)(?:[<=>]?\d+)?:/i;

const EMACS_MODE_LINE = /-\*-.*-\*-/;

/**
 * 説明の中の、エディタの設定を書き換える行を探す。
 *
 * - vim: 先頭と末尾の 5 行の `vi:`、`vim:`、`ex:`
 * - Emacs: 先頭の 2 行の `-*- … -*-`
 * - Emacs: 末尾の 3000 文字の `Local Variables:`
 *
 * @param text 説明。サーバーが返した、洗っていない文字列。
 * @returns 見つけた行。行の順。なければ空。
 */
export function findModelines(text: string): Modeline[] {
  const lines = text.split(/\r\n|\n|\r/);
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
  const tailStart = Math.max(0, text.length - EMACS_TAIL_CHARS);
  const marker = text.indexOf("Local Variables:", tailStart);
  if (marker !== -1) {
    const index = text.slice(0, marker).split(/\r\n|\n|\r/).length - 1;
    note(index, "emacs-variables");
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
