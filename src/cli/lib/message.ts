import { type Style, withMark } from "@/cli/lib/style";
import { COMMAND_NAME } from "@/shared/app-name";

// 文の中の `afktory …` のコマンド。ASCII の語が続く間だけをコマンドとする。
// 日本語の助詞や、全角の括弧と句読点で終わる。語の終わりのピリオドは含めない。
// `<パス>` のような、角括弧の中の値は、コマンドの一部として続ける。
// 後ろに語が続かない名前は、アプリの名前なので、コマンドとしない。
const COMMAND = new RegExp(
  String.raw`(?<![\w./-])${COMMAND_NAME}(?: (?:[\w./=#@%+~-]*[\w/=#@%+~-]|<[^<>\s]+>))+`,
  "g",
);

// 空の文字には、装飾を掛けない。制御列だけの空の組を、出力に残さないため。
function paintNonEmpty(text: string, paint: (text: string) => string): string {
  return text === "" ? text : paint(text);
}

/**
 * 助言や次の手の文を、地の文を薄く、`afktory …` のコマンドを水色にして出す。
 *
 * 薄字の中に水色を入れ子にしない。薄字は、コマンドの前後で区切って掛ける。
 * 入れ子にすると、薄字の終わりの制御が、コマンドの色の後ろの文字まで届かず、色と薄さが崩れる。
 * 呼び出し側は、端末の制御に使える文字を、先に除いておく(`stripControl`)。除く前に色を付けると、色の制御まで消える。
 *
 * @param style 装飾の組。
 * @param text 洗った後の文。
 * @returns 装飾を付けた文。色を使わないときは、文のまま。
 */
export function hintText(style: Style, text: string): string {
  let result = "";
  let last = 0;
  for (const match of text.matchAll(COMMAND)) {
    result += paintNonEmpty(text.slice(last, match.index), style.dim);
    result += style.cyan(match[0]);
    last = match.index + match[0].length;
  }
  return result + paintNonEmpty(text.slice(last), style.dim);
}

/**
 * 文の中の `afktory …` のコマンドだけを水色にする。地の文は、そのまま出す。
 *
 * 呼び出し側は、端末の制御に使える文字を、先に除いておく(`stripControl`)。
 *
 * @param style 装飾の組。
 * @param text 洗った後の文。
 * @returns 装飾を付けた文。色を使わないときは、文のまま。
 */
export function commandText(style: Style, text: string): string {
  return text.replaceAll(COMMAND, (command) => style.cyan(command));
}

/**
 * 失敗の1行を作る。
 *
 * 端末では `✗ 文`。端末でないときは、文の前に `afktory:` を付ける。出力を読む道具が、何の失敗か見分けられるようにするため。
 *
 * @param style 失敗を書く先(標準エラー)の装飾の組。
 * @param text 洗った後の、失敗の文。
 */
export function failureLine(style: Style, text: string): string {
  return style.marked
    ? withMark(style, "failed", text)
    : `${COMMAND_NAME}: ${text}`;
}
