/** スマホのキーボードを、`visualViewport` の値だけで真似る。画面が見えている範囲に合わせることを確かめるのに使う。 */

import type { Locator, Page } from "@playwright/test";

/** 真似るキーボードの高さ(px)。 */
export const KEYBOARD_HEIGHT = 336;

/** スマホのキーボードが出たときの知らせを起こす。見えている範囲だけが縮み、レイアウトの範囲は変わらない。 */
export async function raiseKeyboard(page: Page): Promise<void> {
  await page.evaluate((keyboard) => {
    const viewport = window.visualViewport;
    if (viewport === null) throw new Error("no visual viewport");
    Object.defineProperty(viewport, "height", {
      configurable: true,
      value: window.innerHeight - keyboard,
    });
    viewport.dispatchEvent(new Event("resize"));
  }, KEYBOARD_HEIGHT);
}

/** キーボードが占める所の、まん中にある要素が、画面の中のものか。違えば、後ろの画面が透けて見える。 */
export const coversBehindKeyboard = (dialog: Locator) =>
  dialog.evaluate(
    (element, keyboard) =>
      element.contains(
        document.elementFromPoint(
          window.innerWidth / 2,
          window.innerHeight - keyboard / 2,
        ),
      ),
    KEYBOARD_HEIGHT,
  );
