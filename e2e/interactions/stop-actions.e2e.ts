/**
 * 入力待ちの行の「次にすること」が、止まりの種類で言い分けることを確かめる。
 *
 * サーバーの状態は変えない。決まりの SSOT は docs/ui/list.md の「次にすること」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";

import { openScreen } from "./screen";

for (const [stop, path, action] of [
  ["that asks something", "/items/:awaiting-input/runs", "回答する"],
  ["whose work was done already", "/items/:unchanged-stop/runs", "完了を確認"],
  ["without a known kind", "/items/:checks-repeat/runs", "原因を確認"],
] as const) {
  test(`the row of a stop ${stop} says what to do`, async ({ page }) => {
    await openScreen(page, "/", "タスク");

    await expect(
      page
        .getByRole("main")
        .getByRole("listitem")
        .filter({ has: page.locator(`a[href="${showcasePath(path)}"]`) })
        .last(),
    ).toContainText(action);
  });
}
