// `理由:` で始まるコメントの始まり。
const NOTE_START = String.raw`<!--\s*理由:`;

// 理由のコメントの全体。中に別の `<!--` があれば、閉じ忘れて次のコメントまで続いたとみなし、当てない。
// 当てると、間にある指示まで、黙って除いてしまうため。
const NOTE = String.raw`${NOTE_START}(?:(?!-->|<!--)[\s\S])*-->`;

// コメントだけの行。改行も含む。
const NOTE_LINE = String.raw`[ \t]*${NOTE}[ \t]*(?:\r?\n|$)`;

const BLANK_LINE = String.raw`[ \t]*\r?\n`;

// 文の先頭か空行の後に続く、コメントだけの行の並び。それぞれの直後の空行も、1つ含む。
// 整形の道具が、コメントの前後に空行を入れるので、コメントの行だけを除くと、空行が2つ続くため。
// 前に空行がないときは含めない。含めると、前後の段落がつながるため。
// 行の先頭に `^` を使わない。`m` の `^` は `\r` の直後にも当たり、CRLF の行末を空行とみなすため。
const NOTE_BLOCK = String.raw`(?<=(?<![\s\S])|(?<![^\n])${BLANK_LINE})(?:${NOTE_LINE}(?:${BLANK_LINE})?)+`;

// 最後の選択肢は、同じ行にほかの文があるときに、コメントだけを除く。
const NOTES = new RegExp(
  String.raw`${NOTE_BLOCK}|^${NOTE_LINE}|[ \t]*${NOTE}`,
  "gm",
);

const UNCLOSED_NOTE = new RegExp(NOTE_START);

// 除かれない書き方の、理由のコメントの始まり。全角のコロン、コロンの前の空白、別のコメントに分けた「消してよい条件」に当たる。
const MISWRITTEN_NOTE = /<!--\s*(?:理由\s*[:：]|消してよい条件)/;

/**
 * 拡張の手法のファイルから、`理由:` で始まる HTML コメントを除く。
 *
 * 同梱のものを写して直すと、理由のコメントも写るためである。本体の事情を書いた文なので、エージェントに渡さず、長さにも数えない。
 * 書き方を誤ったコメントは、本体と違い、そのまま残す。人のリポジトリの文なので、止める理由にしないためである。
 *
 * @param text Markdown の全文。
 * @returns 除いた文。
 */
export function dropInstructionNotes(text: string): string {
  return text.replaceAll(NOTES, "");
}

/**
 * 本体の指示の Markdown から、`理由:` で始まる HTML コメントを除く。
 *
 * コメントの前後がどちらも空行なら、後の空行も1つ除く。
 * ほかのコメントは残す。本体の PR のテンプレートのコメントは、エージェントへの指示そのものであるため。
 * コードブロックの中かは見分けない。
 *
 * @param text Markdown の全文。
 * @param file エラーの文に書く、ファイルのパス。
 * @returns 除いた文。理由のコメントがなければ、`text` と同じ文。
 * @throws 閉じていない理由のコメントか、除かれない書き方の理由のコメントがあるとき。
 */
export function removeInstructionNotes(text: string, file: string): string {
  const passed = dropInstructionNotes(text);
  if (UNCLOSED_NOTE.test(passed)) {
    throw new Error(
      `${file}: a comment that starts with "理由:" is not closed`,
    );
  }
  if (MISWRITTEN_NOTE.test(passed)) {
    throw new Error(
      `${file}: a comment with a reason or a condition for removal must start with "理由:"`,
    );
  }
  return passed;
}
