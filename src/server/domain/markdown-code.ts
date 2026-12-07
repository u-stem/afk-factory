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
