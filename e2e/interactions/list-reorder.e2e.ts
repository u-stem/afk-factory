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

async function addItem(
  url: string,
  title: string,
  startAfter?: string,
): Promise<void> {
  await expectStatus(
    apiOf(url)["work-items"].$post({
      json: {
        title,
        kind: "chore",
        description: "",
        productId: null,
        repository: null,
        ...(startAfter === undefined ? {} : { startAfter }),
      },
    }),
    201,
    "POST work-items",
  );
}

test("a queued row moves to the top with the keyboard, stays focused, and keeps its place", async ({
  factory,
  page,
}) => {
  for (const title of ["1つ目", "2つ目", "3つ目"]) {
    await addItem(factory.url, title);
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

test("a row that waits for its start time offers no way to move it", async ({
  factory,
  page,
}) => {
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
  await addItem(factory.url, "すぐ始める");
  await addItem(factory.url, "明日から", tomorrow);
  await openScreen(page, factory.url, "作業項目");

  await expect(
    page.getByRole("link", { name: "すぐ始める" }),
  ).toHaveAccessibleDescription(/並び順を変えられます/);
  await expect(
    page.getByRole("link", { name: "明日から" }),
  ).not.toHaveAccessibleDescription(/並び順を変えられます/);
});
