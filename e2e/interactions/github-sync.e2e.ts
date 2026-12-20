/**
 * 作業項目の一覧の上の帯の「同期」が、「項目を追加」の左に出て、押すと同期を頼み、ツールチップに最後の同期を出すことを確かめる。
 * 2つの設定が両方とも切れていれば、「同期」も ⌘K の「GitHub と同期」も出ない。
 *
 * 設定をサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 見本も着手も要らないので、空の DB で、着手しないまま起こす。リポジトリがないので、同期は何も足さずに読み終える。
 * 決まりの SSOT は docs/ui/list.md の「同期のボタン」と、docs/guide/issues.md の「同期」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { patchSettings } from "@e2e/pipeline/support";

const test = pipelineTest({ showcase: false });

test("the sync button sits left of the add button, syncs on a press, and tells the last sync", async ({
  factory,
  page,
}) => {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  const sync = page.getByRole("button", { name: "同期", exact: true });
  const add = page.getByRole("button", { name: "項目を追加" });

  // 両方が切れていれば、読むものがないので、帯にも ⌘K にも出さない。
  await patchSettings(factory.url, {
    issueIntake: false,
    pullRequestReview: false,
  });
  await page.goto(factory.url);
  await expect(add).toBeVisible();
  await expect(sync).toHaveCount(0);
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "検索と操作" });
  await expect(palette).toBeVisible();
  await expect(
    palette.getByRole("option", { name: "GitHub と同期" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();

  // 「Issue からの追加」を入れると、「項目を追加」の左に出る。
  await patchSettings(factory.url, { issueIntake: true });
  await page.reload();
  await expect(sync).toBeVisible();
  const syncBox = await sync.boundingBox();
  const addBox = await add.boundingBox();
  if (syncBox === null || addBox === null) {
    throw new Error("The buttons of the band have no box");
  }
  expect(syncBox.x + syncBox.width).toBeLessThanOrEqual(addBox.x);

  // 押すと、同期を頼み、読み終えると、また押せるようになる。
  const requested = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/api/github-intake",
  );
  await sync.click();
  expect((await requested).status()).toBe(200);
  await expect(sync).toBeEnabled();

  // マウスを止めると、ツールチップに最後の同期が出る。
  await sync.hover();
  await expect(page.getByRole("tooltip")).toContainText("最後の同期:");

  // ⌘K からも同期できる。
  await page.keyboard.press("Control+k");
  await expect(palette).toBeVisible();
  await expect(
    palette.getByRole("option", { name: "GitHub と同期" }),
  ).toBeVisible();

  expect(problems).toEqual([]);
});
