/**
 * 折り返しの印を入れた文を、どの幅で描いても、Chrome のタブが落ちないことを確かめる。
 *
 * 落ちるかどうかは幅で変わるので、1つの画面を開くだけでは見つからない。部品の HTML だけを置き、幅を少しずつ変える。
 * 落ちたことのある並びは、`needsBreakMark`(`src/client/lib/phrases.ts`)にある。
 */

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { Phrases } from "@/client/components/phrases";
import { WrappedText } from "@/client/components/wrapped-text";

import { expect, test } from "./fixtures";

// 前の分け方で落ちた文と、途中で改行しない部分のすぐ後に空白が来る文。
const TEXTS = [
  "古いサーバーの応答に `startAfter` がないと、CLI が `RangeError` で終わる",
  "`GH_TOKEN` か `GITHUB_TOKEN` があれば、そのトークンだけを使う",
  "指摘を直した後の最初の再レビューでは、NITS と IMO だけでも1回は自動で修正に渡す",
  "見つかったリポジトリは全部で2つ 3つと続く文です",
];

// 部品が付ける class のうち、改行に効くものだけを写す。
const STYLE = `
  p { font: 14px/1.5 sans-serif; text-wrap: pretty; line-break: strict; }
  p > span { overflow-wrap: anywhere; }
  .whitespace-nowrap { white-space: nowrap; }
`;

for (const [name, component, rule] of [
  ["phrases", Phrases, "p > span { word-break: keep-all; }"],
  ["ordinary breaks", WrappedText, ""],
] as const) {
  test(`a text with ${name} can be drawn at any width`, async ({ page }) => {
    const paragraphs = TEXTS.map(
      (text) =>
        `<p>${renderToStaticMarkup(createElement(component, { text }))}</p>`,
    );
    await page.setContent(
      `<!doctype html><meta charset="utf-8"><style>${STYLE}${rule}</style><main>${paragraphs.join("")}</main>`,
    );

    // タブが落ちると、`evaluate` は例外で終わる。
    const drawn = await page.locator("main").evaluate((main) => {
      let count = 0;
      for (let width = 60; width <= 700; width += 2) {
        main.style.width = `${width}px`;
        main.getBoundingClientRect();
        count += 1;
      }
      return count;
    });

    expect(drawn).toBe(321);
  });
}
