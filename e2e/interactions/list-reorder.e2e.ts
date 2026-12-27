/**
 * 着手待ちの行を、キーボードで並べ替えられることを確かめる。
 *
 * 項目をサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 見本も着手も要らないので、空の DB で、着手しないまま起こす。
 * 決まりの SSOT は docs/ui/list.md の「並べ替え」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { listItems } from "@e2e/pipeline/support";
import { apiOf, expectStatus } from "@tools/e2e-support/api";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: false });

test("a queued row moves to the top with the keyboard, stays focused, and keeps its place", async ({
  factory,
  page,
}) => {
  for (const title of ["1つ目", "2つ目", "3つ目"]) {
    await expectStatus(
      apiOf(factory.url)["work-items"].$post({
        json: {
          title,
          kind: "chore",
          description: "",
          productId: null,
          repository: null,
        },
      }),
      201,
      "POST work-items",
    );
  }
  await openScreen(page, factory.url, "作業項目");
  const rows = page
    .getByRole("region", { name: /^着手待ち/ })
    .getByRole("listitem");
  const last = page.getByRole("link", { name: "3つ目" });

  await last.press("Alt+ArrowUp");
  await expect(rows).toContainText(["1つ目", "3つ目", "2つ目"]);
  await expect(
    page.getByText("着手待ちの2番目に動かしました。"),
  ).toBeAttached();
  await last.press("Alt+ArrowUp");

  await expect(rows).toContainText(["3つ目", "1つ目", "2つ目"]);
  await expect(last).toBeFocused();
  await expect
    .poll(async () => (await listItems(factory.url)).map(({ title }) => title))
    .toEqual(["3つ目", "1つ目", "2つ目"]);
});
