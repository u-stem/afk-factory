/**
 * 幅の狭いスマホで、一覧の行の文字が重ならないことを確かめる。
 *
 * サーバーの状態は変えない。決まりの SSOT は docs/ui/list.md の「行」にある。
 */

import { expect, test } from "@e2e/fixtures";
import type { Page } from "@playwright/test";

import { openScreen } from "./screen";

// 同じ行の中で、重なって読めない文字の組を集める。
function overlappingTexts(page: Page): Promise<readonly string[]> {
  return page.evaluate(() => {
    type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;
    const shared = (one: Box, other: Box): Box => ({
      left: Math.max(one.left, other.left),
      right: Math.min(one.right, other.right),
      top: Math.max(one.top, other.top),
      bottom: Math.min(one.bottom, other.bottom),
    });
    // はみ出しを切る箱の中で、見えている所。2行で切った題の続きと、読み上げだけに残す文字は、残らない。
    const seen = (rect: Box, parent: Element | null, row: Element) => {
      let box = rect;
      for (
        let one = parent;
        one !== null && one !== row;
        one = one.parentElement
      ) {
        if (getComputedStyle(one).overflowY !== "visible") {
          box = shared(box, one.getBoundingClientRect());
        }
      }
      return box;
    };
    const textsOf = (row: Element) => {
      const texts = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      const found: { text: string; rect: Box }[] = [];
      while (texts.nextNode() !== null) {
        const { currentNode } = texts;
        // 親の行の中に並ぶサブタスクは、自分の行として見る。
        if (currentNode.parentElement?.closest("li") !== row) continue;
        const range = document.createRange();
        range.selectNodeContents(currentNode);
        for (const rect of range.getClientRects()) {
          found.push({
            text: currentNode.textContent ?? "",
            rect: seen(rect, currentNode.parentElement, row),
          });
        }
      }
      return found;
    };
    const collide = (one: Box, other: Box) => {
      const { left, right, top, bottom } = shared(one, other);
      return right - left > 1 && bottom - top > 4;
    };
    return [...document.querySelectorAll("main li")].flatMap((row) => {
      const texts = textsOf(row);
      return texts.flatMap((one, index) =>
        texts
          .slice(index + 1)
          .filter(({ rect }) => collide(one.rect, rect))
          .map(({ text }) => `${one.text} / ${text}`),
      );
    });
  });
}

test("no words of a row run into each other on the narrowest phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await openScreen(page, "/", "タスク");
  await expect(
    page.getByRole("main").getByText("原因を確認", { exact: true }).first(),
  ).toBeVisible();

  expect(await overlappingTexts(page)).toEqual([]);
});
