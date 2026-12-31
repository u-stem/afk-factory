/**
 * ページで起きたエラーを集める。テストの終わりに、空であることを確かめるのに使う。
 */

import type { Page } from "@playwright/test";

/** 見逃す `console.error` の条件。両方に合うものだけを見逃す。 */
export type AllowedError = {
  /** `console.error` の文。 */
  readonly text: RegExp;
  /** 失敗した要求の URL。 */
  readonly url: RegExp;
};

// 画面のモックアップの枠(`iframe` の `srcdoc`)が、スクリプトを止めたという文。見本にスクリプトがなくても、Playwright の記録(`trace`)が枠に差し込むスクリプトで出る。場所の URL は、空のときもある。
const SCRIPT_BLOCKED_IN_MOCKUP: AllowedError = {
  text: /^Blocked script execution in 'about:srcdoc'/,
  url: /^(?:about:srcdoc)?$/,
};

// 実装した画面の画像と並べるモックアップが、親のタスクと一緒に消えているときの 404。ブラウザが、応答だけで文を出す。画面は、もう残っていないことを伝える。
const MOCKUP_GONE: AllowedError = {
  text: /^Failed to load resource: .* 404 /,
  url: /\/runs\/[^/]+\/screenshots\/mockup$/,
};

/**
 * ページの `console.error`、`pageerror`、5xx の応答を、起きるたびに足していく並びを返す。
 *
 * 中断した要求(`requestfailed`)は、応答がないので数えない。画面のモックアップの枠がスクリプトを止めた文と、画像と並べるモックアップがもう残っていない 404 も、数えない。
 *
 * @param page 見るページ。開く前に呼ぶ。
 * @param allowed 見逃す `console.error`。省くと、見逃さない。
 * @returns 起きたエラーの1行ずつ。後から足される。
 */
export function watchBrowserErrors(
  page: Page,
  allowed: readonly AllowedError[] = [],
): readonly string[] {
  const found: string[] = [];
  page.on("console", (message) => {
    const { url } = message.location();
    if (
      message.type() === "error" &&
      ![SCRIPT_BLOCKED_IN_MOCKUP, MOCKUP_GONE, ...allowed].some(
        (entry) => entry.text.test(message.text()) && entry.url.test(url),
      )
    ) {
      found.push(`console.error: ${message.text()}`);
    }
  });
  page.on("pageerror", (error) => {
    found.push(`pageerror: ${error.message}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 500) {
      found.push(`${response.status()} ${response.url()}`);
    }
  });
  return found;
}
