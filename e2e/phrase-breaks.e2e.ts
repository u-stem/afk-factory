/**
 * 文節の切れ目を入れた文を、どの幅で描いても、Chrome のタブが落ちないことを確かめる。
 *
 * 落ちるかどうかは幅で変わるので、1つの画面を開くだけでは見つからない。部品の HTML だけを置き、幅を少しずつ変える。
 * 落ちる並びと理由は、`needsBreakMark`(`src/client/lib/phrases.ts`)にある。
 */

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { Phrases } from "@/client/components/phrases";

import { expect, test } from "./fixtures";

// 切れ目の後に空白が来る文。空白の前に `<wbr>` を置くと、どれも落ちた。
const TEXTS = [
  "古いサーバーの応答に `startAfter` がないと、`afkctl` が `RangeError` で終わる",
  "`GH_TOKEN` か `GITHUB_TOKEN` があれば、そのトークンだけを使う",
  "指摘を直した後の最初の再レビューでは、NITS と IMO だけでも1回は自動で修正に渡す",
];

// `Phrases` が付ける class のうち、改行に効くものだけを写す。
const STYLE = `
  p { font: 14px/1.5 sans-serif; text-wrap: pretty; word-break: keep-all; overflow-wrap: anywhere; }
  .whitespace-nowrap { white-space: nowrap; }
  .keep-with-previous::before { content: "\\2060"; }
`;

test("a text with phrase breaks can be drawn at any width", async ({
  page,
}) => {
  const paragraphs = TEXTS.map(
    (text) =>
      `<p>${renderToStaticMarkup(createElement(Phrases, { text }))}</p>`,
  );
  await page.setContent(
    `<!doctype html><meta charset="utf-8"><style>${STYLE}</style><main>${paragraphs.join("")}</main>`,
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
