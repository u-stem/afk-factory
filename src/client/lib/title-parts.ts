import { code, plain, type TextPart } from "@/client/lib/text-parts";

// 空でない、バッククォートで囲んだ片。
const INLINE_CODE = /`([^`\n]+)`/g;

/**
 * エージェントが書いた題を、ただの文と名前の片に分ける。バッククォートで囲んだ部分を、名前の片にする。
 *
 * 題は1行の文字列で、Markdown としては読まない(見出しの中にリンクなどを置かせない)。
 * エージェントが、関数やファイルの名前をバッククォートで囲んで書くので、囲みの記号をそのまま出さず、コードの字体で出す。
 * 閉じていない記号と、中身のない記号は、ただの文字として残す。
 *
 * @param title 題。
 */
export function titleParts(title: string): readonly TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of title.matchAll(INLINE_CODE)) {
    if (match.index > last) parts.push(plain(title.slice(last, match.index)));
    parts.push(code(match[0].slice(1, -1)));
    last = match.index + match[0].length;
  }
  if (last < title.length) parts.push(plain(title.slice(last)));
  return parts;
}

/**
 * エージェントが書いた題を、囲みの記号を除いた文字にする。
 *
 * 題は、Markdown として読まずに出すので、エージェントが名前を囲んだバッククォートが、そのまま見えるため。
 * 何件も並べる題は、コードの字体(`titleParts`)にせず、これで出す。続く題の中で字体が混ざると、読みにくいため。
 *
 * @param title 題。
 * @returns 題の文字。閉じていない記号と、中身のない記号は残る。
 */
export function titleText(title: string): string {
  return titleParts(title)
    .map(({ text }) => text)
    .join("");
}
