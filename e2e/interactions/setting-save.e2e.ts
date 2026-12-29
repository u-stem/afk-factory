/**
 * 設定の欄の「取り消す」と「保存」が、値を変えた行の下にだけ出て、済んだら消えることを確かめる。
 *
 * 設定をサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 見本も着手も要らないので、空の DB で、着手しないまま起こす。
 * 決まりの SSOT は docs/ui/principles.md の「今の値を示す欄」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { apiOf, expectStatus } from "@tools/e2e-support/api";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: false });

const NUMBER = { name: "MCP から追加できる数 件", exact: true } as const;

test("only the row that was changed offers to save, and taking the change back hides it", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/settings/limits`, "設定");
  const main = page.getByRole("main");
  const save = main.getByRole("button", { name: "保存" });
  const cancel = main.getByRole("button", { name: "取り消す" });
  const limit = page.getByRole("textbox", NUMBER);
  await expect(limit).toHaveValue("20");
  await expect(save).toHaveCount(0);

  await limit.fill("30");
  await expect(save).toHaveCount(1);
  await expect(save).toHaveAccessibleDescription("MCP から追加できる数");

  await cancel.click();
  await expect(limit).toHaveValue("20");
  await expect(limit).toBeFocused();
  await expect(save).toHaveCount(0);

  // 手で元の値に戻しても、同じである。書き方だけの違いは、同じ値とみなす。
  await limit.fill("30");
  await expect(save).toHaveCount(1);
  await limit.fill("20.0");
  await expect(save).toHaveCount(0);
});

test("a refused value keeps the buttons, and its reason leaves with the change", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/settings/limits`, "設定");
  const save = page.getByRole("main").getByRole("button", { name: "保存" });
  const limit = page.getByRole("textbox", NUMBER);

  await limit.fill("101");
  await save.click();
  await expect(limit).toHaveAccessibleDescription(
    "1 から 100 の整数で入れてください。",
  );
  await expect(save).toHaveCount(1);

  await page.getByRole("button", { name: "取り消す" }).click();
  await expect(limit).toHaveValue("20");
  await expect(limit).toHaveAccessibleDescription("");
  await expect(limit).not.toHaveAttribute("aria-invalid");
});

test("the buttons leave after a save, and the focus stays in the row", async ({
  factory,
  page,
}) => {
  const api = apiOf(factory.url);
  const created = await expectStatus(
    api.products.$post({ json: { name: "ブログ" } }),
    201,
    "POST products",
  );
  const { id } = await created.json();
  const sent: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (request.method() !== "GET" && pathname.startsWith(`/api/products/`)) {
      sent.push(pathname);
    }
  });
  await openScreen(page, `${factory.url}/products/${id}/settings`, /ブログ/);
  const save = page.getByRole("main").getByRole("button", { name: "保存" });
  const cancel = page.getByRole("button", { name: "取り消す" });
  const name = page.getByRole("textbox", { name: "名前", exact: true });
  const prefix = page.getByRole("textbox", { name: /^Issue と PR のラベル/ });
  const time = page.getByRole("textbox", { name: /時間 分$/ });
  await expect(name).toHaveValue("ブログ");

  // 変えていない欄の Enter では、何も送らない。
  await name.press("Enter");

  for (const [field, text] of [
    [name, "日記"],
    [prefix, "diary"],
    [time, "30"],
  ] as const) {
    await field.fill(text);
    await expect(save).toHaveCount(1);
    await save.press("Enter");
    // 「取り消す」は、保存したことを取り消すように見えるので、先に消える。
    await expect(cancel).toHaveCount(0);
    await expect(field).toBeFocused();
    await expect(save).toHaveCount(0);
    await expect(field).toHaveValue(text);
  }
  expect(sent).toHaveLength(3);
});
