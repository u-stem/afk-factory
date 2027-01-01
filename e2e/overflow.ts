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

/**
 * Safari で、箱の左右の縁に切られる文字を集める。
 *
 * 高さを動かす箱は、はみ出しを切る。縁の外へ描く分は `overflow-clip-margin` で残しているが、WebKit はこの指定を使わず、縁でぴったり切る。
 * テストのブラウザ(Chromium)では切れて見えないので、文字の位置で見つける。
 *
 * @param page 開いてある画面。
 * @returns 縁の外へ出た文字と、その幅。なければ空。
 */
export function textsCutInSafari(page: Page): Promise<readonly string[]> {
  return page.evaluate(() => {
    const main = document.querySelector("main");
    if (main === null) return [];
    // いちばん内側の切る箱が、縁の外へ描く指定に頼っていれば、その箱。
    const boxOf = (element: Element) => {
      for (
        let box: Element | null = element;
        box !== null && box !== main;
        box = box.parentElement
      ) {
        const style = getComputedStyle(box);
        if (style.overflowX === "visible") continue;
        return Number.parseFloat(style.overflowClipMargin) > 0 ? box : null;
      }
      return null;
    };
    const texts = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    const found: string[] = [];
    while (texts.nextNode() !== null) {
      const { currentNode } = texts;
      const parent = currentNode.parentElement;
      if (parent === null || currentNode.textContent?.trim() === "") continue;
      const box = boxOf(parent)?.getBoundingClientRect();
      if (box === undefined) continue;
      const range = document.createRange();
      range.selectNodeContents(currentNode);
      const outside = Math.max(
        0,
        ...[...range.getClientRects()].map((rect) =>
          Math.max(box.left - rect.left, rect.right - box.right),
        ),
      );
      // 端数の分だけは、許す。
      if (outside <= 0.5) continue;
      found.push(`${Math.ceil(outside)}px: ${currentNode.textContent ?? ""}`);
    }
    return found;
  });
}
