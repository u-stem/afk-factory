/**
 * 短い日本語のセルが並ぶ広い表を持つ調査結果を、Chrome で開いても、タブが落ちずに描かれることを確かめる。
 *
 * 表は、見本の「長い調査」の2つ目の調査内容にある(`tools/showcase/investigation-fixtures.ts`)。
 * セルが最後の行の整え(`text-pretty`)を受け継ぐと、この表で、Chrome のタブが落ちた(`markdown-prose.tsx` の `SPACING`)。
 * 落ちると、報告の見出しは出ない。
 */

import { expect, test } from "./fixtures";
import { openScreen } from "./interactions/screen";
import { showcasePath } from "./server-handoff";

test("the result of an investigation with a wide table shows its report", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:investigation-long/result"),
    "管理画面の一覧が、重くなる箇所を洗い出す",
  );

  await expect(
    page.getByRole("heading", { name: "概要", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "商品一覧が、全件を読んでから絞っている",
    }),
  ).toBeVisible();
  // 横にあふれる表の箱は、領域の役割と名前を持つ(`watchTableOverflow`)。
  await expect(
    page.getByRole("region", { name: "表" }).filter({ hasText: "12-21 16:21" }),
  ).toBeVisible();
});
