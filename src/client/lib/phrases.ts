import { loadDefaultJapaneseParser } from "budoux";

import { splitKeptParts } from "@/client/lib/wrapped-text";

// モデルの読み込みは1度だけにする。
// 入口は linkedom を読むが、ブラウザ向けのバンドルでは、パッケージの browser の指定で外れる。
const parser = loadDefaultJapaneseParser();

// 途中で改行させない部分の、内側の位置(部分の先頭と末尾を除く)。
function insideKeptParts(text: string): ReadonlySet<number> {
  const inside = new Set<number>();
  let at = 0;
  for (const part of splitKeptParts(text)) {
    const end = at + part.text.length;
    if (part.keepTogether) {
      for (let one = at + 1; one < end; one++) inside.add(one);
    }
    at = end;
  }
  return inside;
}

/**
 * 日本語の文を、文節で分ける。真ん中にそろえた短い文(`Phrases`)だけで使う。
 *
 * Safari には `word-break: auto-phrase` がないので、BudouX の日本語のモデルで分ける。
 * モデルは URL の `?` の後などでも分けるので、途中で改行させない部分(`splitKeptParts`)の中の切れ目は、つなぎ直す。
 *
 * @param text 分ける文。
 * @returns 文節の並び。つなげると元の文に戻る。空文字なら空の並び。
 */
export function splitPhrases(text: string): readonly string[] {
  if (text === "") return [];
  const inside = insideKeptParts(text);
  const cuts: number[] = [];
  let at = 0;
  for (const phrase of parser.parse(text)) {
    if (at > 0 && !inside.has(at)) cuts.push(at);
    at += phrase.length;
  }
  const ends = [...cuts, text.length];
  return [0, ...cuts].map((start, index) => text.slice(start, ends[index]));
}

// 改行してよい空白か、ASCII の閉じかっこで始まる文節。改行しない空白(NBSP)と、全角の空白は含めない。
const STARTS_WITHOUT_BREAK = /^[ \t\n\r\f)\]}]/;

/**
 * 文節の前に、改行の切れ目(`<wbr>`)を置くかどうかを返す。
 *
 * - ASCII の閉じかっこの前には置かない。行の頭に、閉じかっこと句点だけを残さないため
 * - 空白の前には置かない。空白で改行できるので、切れ目がなくても、改行してよい場所は減らない
 *
 * 空白の前に置くと、Chrome がページごと落ちたことがある。`text-wrap` が `pretty` か `balance` の段落で、
 * nowrap の要素、`<wbr>`、空白の順に並び、幅が合ったときに起きた(Chrome 159 と Chromium 160)。
 * 今の分け方で落ちる文は見つけていないが、外から来る文も出すので、この並びを作らない。
 *
 * @param phrase 切れ目の後に来る文節。
 */
export function needsBreakMark(phrase: string): boolean {
  return !STARTS_WITHOUT_BREAK.test(phrase);
}
