/**
 * 文を、Markdown の1つのコードの範囲にする。
 *
 * PR の本文に、リポジトリ、エージェント、人から来た文を載せるときに使う。
 * 中身は、HTML としても、通知の宛先(`@org/team`)や課題の参照(`#12`)としても読まれない。
 * 改行は空白にする。空の行で段落が切れると、範囲の外に出るため。
 * 中身の ` より長い ` の並びで囲む。中身が ` で始まるか終わるときは、囲みとつながらないよう空白で離す(両端の空白は1つずつ表示から除かれる)。
 *
 * @param text 包む文。空でないこと。
 * @returns コードの範囲。1行になる。
 */
export function codeSpan(text: string): string {
  const flat = text.replaceAll(/[\r\n]+/g, " ");
  const longest = Math.max(
    0,
    ...(flat.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = "`".repeat(longest + 1);
  const padded =
    flat.startsWith("`") || flat.endsWith("`") ? ` ${flat} ` : flat;
  return `${fence}${padded}${fence}`;
}

// 文字数を上限に切る。サロゲートペアの途中では切らない。
function clip(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : text;
}

/**
 * リポジトリ、エージェント、レジストリから来た文を、PR の本文の記録に書くために、コードの範囲にする。
 *
 * `<` と `>` を含む文は、書かず、`hidden` に置き換える。
 * 記録の終わりのタグ(`</details>`)や、折りたたみの始まりを、本文に残さないため。
 * コードの範囲にしても、文字は本文に残り、記録を書き換える処理が、それを記録の構造として読みうる。
 * 記録に書く、リポジトリ、エージェント、レジストリの文は、`codeSpan` ではなく、この関数で包む。
 *
 * @param text 包む文。空でないこと。
 * @param hidden 書けない文の代わりに書く、決まった文。
 * @param max 文字数の上限。超えた分は切って `…` を足す。省くと、切らない。
 * @returns コードの範囲か、`hidden`。
 */
export function safeSpan(text: string, hidden: string, max?: number): string {
  if (/[<>]/.test(text)) return hidden;
  return codeSpan(max === undefined ? text : clip(text, max));
}

// フェンスの行。行頭の空白は3つまで。それ以上の字下げは、コードの塊の行で、フェンスではない。
const FENCE_LINE = /^ {0,3}(?:`{3,}|~{3,})/;

/**
 * 閉じずに終わったコードのフェンスを、末尾で閉じる。
 *
 * エージェントが書いた文の後ろに、ファクトリーの文を足すとき、文がフェンスを開いたままだと、足した文がコードとして描かれる。
 * 文を長さで切った後にも、同じことが起きる。
 * 閉じる行は、開いた行と同じ種類(バッククォートかチルダ)で、同じ長さにする。
 * 開いたフェンスがなければ、そのまま返す。
 *
 * @param text 閉じるフェンスを探す文。
 * @returns 開いたフェンスが残っていれば、閉じる行を足した文。ほかは、そのまま。
 */
export function closeCodeFence(text: string): string {
  let open: string | undefined;
  for (const line of text.split("\n")) {
    const match = FENCE_LINE.exec(line);
    if (match === null) continue;
    const marker = match[0].trimStart();
    const rest = line.slice(match[0].length);
    if (open === undefined) {
      // バッククォートのフェンスの説明に、バッククォートは書けない。書いてあれば、行内のコードである。
      if (!(marker.startsWith("`") && rest.includes("`"))) open = marker;
    } else if (
      marker.charAt(0) === open.charAt(0) &&
      marker.length >= open.length &&
      rest.trim() === ""
    ) {
      open = undefined;
    }
  }
  if (open === undefined) return text;
  return `${text.endsWith("\n") ? text : `${text}\n`}${open}`;
}
