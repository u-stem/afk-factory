import type { Page } from "@playwright/test";

/**
 * 本文の枠の右端より外へ出た文字を集める。
 *
 * ページの幅が画面を超えたかだけを見ると、左右の余白の中に収まるはみ出しを見逃す。文字がもう少し長くなると、そのままページが横に広がる。
 * 横に流せる箱と、はみ出しを切る箱の中は、除く。
 *
 * @param page 開いてある画面。
 * @returns はみ出した文字と、その幅。なければ空。
 */
export function textsOutsidePage(page: Page): Promise<readonly string[]> {
  return page.evaluate(() => {
    const main = document.querySelector("main");
    const frame = main?.querySelector("[data-page-heading]")?.parentElement;
    if (main === null || frame === null || frame === undefined) return [];
    // 端数の分だけは、許す。
    const limit = frame.getBoundingClientRect().right + 0.5;
    // 読み上げだけに残す文字(`sr-only`)も、切る箱なので、ここで除かれる。
    const isClipped = (element: Element) => {
      for (
        let box: Element | null = element;
        box !== null && box !== main;
        box = box.parentElement
      ) {
        if (getComputedStyle(box).overflowX !== "visible") return true;
      }
      return false;
    };
    const texts = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    const found: string[] = [];
    while (texts.nextNode() !== null) {
      const { currentNode } = texts;
      const parent = currentNode.parentElement;
      if (parent === null || currentNode.textContent?.trim() === "") continue;
      const range = document.createRange();
      range.selectNodeContents(currentNode);
      const right = Math.max(
        0,
        ...[...range.getClientRects()].map((rect) => rect.right),
      );
      if (right <= limit || isClipped(parent)) continue;
      found.push(
        `${Math.ceil(right - limit)}px: ${currentNode.textContent ?? ""}`,
      );
    }
    return found;
  });
}
