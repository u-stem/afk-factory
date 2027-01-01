/**
 * 見本で開ける画面を、すべて開いて確かめる。
 *
 * パスは、`globalSetup` が起こしたサーバーの見本から導かれる(`tools/showcase/paths.ts`)。ここには書かない。
 * 画面を足すときは、見本に行を足す(docs/development/e2e.md の「画面を足すとき」)。
 * パスごとに1つのテストを作るので、落ちたときは、テストの題が置き場のパスを指す。
 * 画面を開いて、見出しが出るまで待ち、次のことを確かめる。
 *
 * - 404 の画面でも、エラーの画面でもない
 * - 見出し(h1)が1つ見える
 * - ページの `console.error`、`pageerror`、5xx がない(`browserErrors`)
 * - `checkOverflow` のプロジェクトでは、ページ自体が横にはみ出さず、文字が本文の枠の外へ出ない
 */

import { findViolations } from "./accessibility";
import { expect, test } from "./fixtures";
import { textsCutInSafari, textsOutsidePage } from "./overflow";
import { readServer } from "./server-handoff";

// 見本が、404 の画面を見せるために置いた、存在しないパス(`FIXED_PATHS`)。ここだけは、404 の画面が出るのが正しい。
const NOT_FOUND_TEMPLATE = "/nope";

const NOT_FOUND_TITLE = "ページが見つかりません";
const ERROR_TITLE = "問題が発生しました";

for (const { template, path } of readServer().paths) {
  test(template, async ({ page, checkOverflow, colorScheme }) => {
    test.info().annotations.push({ type: "path", description: path });
    await page.goto(path);

    // 統計の見出しは、数字を読み終える前に、骨組みと一緒に出ることがある。待ちの表示がなくなるまで待つ。
    // その後に遅れて起きるエラーは、拾えない。
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toBeVisible();
    await expect(
      page.getByRole("progressbar", { name: "読み込み中" }),
    ).toHaveCount(0);

    if (template === NOT_FOUND_TEMPLATE) {
      await expect(heading).toHaveText(NOT_FOUND_TITLE);
    } else {
      await expect(heading).not.toHaveText(NOT_FOUND_TITLE);
    }
    await expect(heading).not.toHaveText(ERROR_TITLE);

    if (colorScheme === "dark") {
      await expect(page.locator("html")).toHaveClass(/(^|\s)dark(\s|$)/);
    }

    expect(await findViolations(page), `violations of ${path}`).toEqual([]);

    if (checkOverflow) {
      const overflow = await page.evaluate(() => {
        const element = document.scrollingElement;
        return element === null ? 0 : element.scrollWidth - element.clientWidth;
      });
      expect(
        overflow,
        `horizontal overflow of the page at ${path}`,
      ).toBeLessThanOrEqual(0);
      expect(
        await textsOutsidePage(page),
        `texts outside the page at ${path}`,
      ).toEqual([]);
      expect(
        await textsCutInSafari(page),
        `texts that Safari cuts at ${path}`,
      ).toEqual([]);
    }
  });
}
