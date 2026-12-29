/**
 * 設定の「コミットの署名」の欄で、断られた値は打った文字のまま残り、複数行の値を保存でき、既定に戻せることを確かめる。
 *
 * 設定をサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 見本も着手も要らないので、空の DB で、着手しないまま起こす。
 * 決まりの SSOT は docs/ui/settings.md の「「コミットの署名」の行」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { apiOf, expectStatus } from "@tools/e2e-support/api";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: false });

// 保存済みの署名と既定の署名を、サーバーから読む。画面の見た目ではなく、サーバーが持つ値を見る。
async function signaturesOf(url: string) {
  const response = await expectStatus(
    apiOf(url).factory.$get(),
    200,
    "GET factory",
  );
  const { settings, defaultCommitSignature } = await response.json();
  return { saved: settings.commitSignature, initial: defaultCommitSignature };
}

test("the commit signature keeps a refused text, saves several lines and goes back to the default", async ({
  factory,
  page,
}) => {
  const { initial } = await signaturesOf(factory.url);
  const savedSignature = async () => (await signaturesOf(factory.url)).saved;
  await openScreen(page, `${factory.url}/settings/work`, "設定");

  const field = page.getByRole("textbox", { name: "コミットの署名" });
  const form = page.locator("form").filter({ has: field });
  const save = form.getByRole("button", { name: "保存" });
  const restore = form.getByRole("button", { name: "既定に戻す" });
  await expect(field).toHaveValue(initial);
  await expect(restore).toBeDisabled();

  // 断られると、理由が欄の説明になり、打った文字とフォーカスが欄に残る。
  await field.fill("Closes #12");
  await save.click();
  await expect(field).toHaveAccessibleDescription(
    "Issue を閉じる語の後に、Issue の番号や URL を続けないでください。",
  );
  await expect(field).toHaveValue("Closes #12");
  await expect(field).toBeFocused();
  expect(await savedSignature()).toBe(initial);

  // 「既定に戻す」は、前の文字が断られた理由も消す。
  await restore.click();
  await expect(field).toHaveValue(initial);
  await expect(field).toHaveAccessibleDescription("");
  await expect(field).not.toHaveAttribute("aria-invalid");

  // 結果を待つ間に「既定に戻す」を押すと、後から届いた理由は出さず、フォーカスも移さない。
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const isSettings = (url: URL) => url.pathname === "/api/factory/settings";
  await page.route(isSettings, async (route) => {
    await released;
    await route.continue();
  });
  await field.fill("Closes #12");
  const refused = page.waitForResponse((response) =>
    isSettings(new URL(response.url())),
  );
  await save.click();
  await expect(save).toHaveAttribute("aria-busy", "true");
  await restore.click();
  await expect(field).toHaveValue(initial);
  release();
  expect((await refused).status()).toBe(400);
  await page.unroute(isSettings);
  // 保存が終わり、変えた所もないので、「保存」が消える。消えたら、結果は画面に届いている。
  await expect(save).toHaveCount(0);
  await expect(field).toHaveValue(initial);
  await expect(field).toHaveAccessibleDescription("");
  await expect(field).not.toHaveAttribute("aria-invalid");
  await expect(restore).toBeFocused();

  // Enter は改行で、保存すると、サーバーが整えた値が欄に出る。
  await field.fill("Made by the factory  ");
  await field.press("End");
  await field.press("Enter");
  await field.pressSequentially("Reviewed-by: A");
  expect(await savedSignature()).toBe(initial);
  await save.click();
  const changed = "Made by the factory\nReviewed-by: A";
  await expect.poll(savedSignature).toBe(changed);
  await expect(field).toHaveValue(changed);
  await expect(field).toHaveAccessibleDescription("");

  await page.reload();
  await expect(field).toHaveValue(changed);

  // 「既定に戻す」は欄だけを変え、「保存」で確定する。
  await restore.click();
  await expect(field).toHaveValue(initial);
  await expect(restore).toBeDisabled();
  expect(await savedSignature()).toBe(changed);
  await save.click();
  await expect.poll(savedSignature).toBe(initial);
});
