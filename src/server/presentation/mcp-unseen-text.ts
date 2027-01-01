/**
 * MCP の入口が返す、エージェントやリポジトリが書いた文から、画面で読む人に見えないものを除く。
 *
 * 除くのは、制御文字と、描いても見えない文字と、描画されない HTML である。
 * 判断を任せたエージェントだけが読める文で、判断を動かせないようにするためである。
 */
import {
  stripHiddenHtml,
  stripInvisibleCharacters,
} from "@/server/domain/untrusted-text";

/**
 * 文から、画面で読む人に見えないものを除く。
 *
 * @param text 除く文。
 * @returns 見える分だけの文。
 */
export const visibleText = (text: string): string =>
  stripHiddenHtml(stripInvisibleCharacters(text)).text;

/**
 * 値の中のすべての文を、`visibleText` に通す。
 *
 * @param value JSON にできる値。
 * @returns 同じ形の値。型は、結果の形で解いて戻す。
 */
export function visibleTextsOf(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value), (_key, one: unknown) =>
    typeof one === "string" ? visibleText(one) : one,
  );
}
