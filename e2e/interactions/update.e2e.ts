/**
 * 設定の「バージョン」の行の「更新する」が、動いている作業を待ち、取り消せ、作業が終わると更新を始めることを確かめる。
 *
 * 状態を変えるので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 眠る偽の claude で、動いている作業を作る。更新は、偽の afkctl が記録を書くだけで、本物の更新は動かない。
 * 決まりの SSOT は docs/ui/settings.md の「版の行」と、docs/development/release.md の「画面から始める更新」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import {
  addWorkItem,
  patchSettings,
  readItem,
  registerProduct,
} from "@e2e/pipeline/support";
import { apiOf, expectStatus } from "@tools/e2e-support/api";

const test = pipelineTest({ showcase: false, startsWork: true });
test.describe.configure({ timeout: 120_000 });

// 眠る偽の claude が、動き出すまで待つ長さ。
const RUNNING_MS = 60_000;

// 動いている作業を止めてから、更新が始まったと画面に出るまで待つ長さ。
const UPDATE_START_MS = 30_000;

test("the update button waits for the running work, can be cancelled, and starts when the work ends", async ({
  factory,
  page,
}) => {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });

  // 動いている作業を作る。眠る偽の claude が、止められるまで動き続ける。
  await patchSettings(factory.url, { autoRun: true });
  const productId = await registerProduct(factory.url, "Update", [
    "acme/store-admin",
  ]);
  const id = await addWorkItem(factory.url, {
    title: "Add the returns list to the admin screen",
    kind: "feature",
    description: "List the returns, newest first.",
    productId,
    repository: "acme/store-admin",
  });
  await expect
    .poll(async () => (await readItem(factory.url, id)).status, {
      timeout: RUNNING_MS,
    })
    .toBe("running");
  // 続きの作業を始めないよう、自動進行は切る。動いている作業は、そのまま動き続ける。
  await patchSettings(factory.url, { autoRun: false });

  await page.goto(`${factory.url}settings`);
  // 更新中の文は、上の知らせと「バージョン」の行の両方に出る。
  const sentence = (text: string) =>
    page.getByText(text, { exact: true }).first();
  const start = page.getByRole("button", { name: "更新する" });
  const cancel = page.getByRole("button", { name: "取り消す" });

  // 動いている作業があるので、終わってから更新することを添える。
  await expect(
    sentence("v0.22.0 があります。進行中の作業が終わってから更新します。"),
  ).toBeVisible();

  // 押すと、すぐ待ちになり、同じボタンが「取り消す」に替わる。
  const box = await start.boundingBox();
  if (box === null) throw new Error("The update button has no box");
  const cancelRequests: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "DELETE") cancelRequests.push(request.url());
  });
  await start.click();
  await expect(
    sentence("進行中の作業が終わるのを待っています。新しい作業は始めません。"),
  ).toBeVisible();
  await expect(cancel).toBeVisible();

  // 続けて押した2回目は、同じ場所に出た「取り消す」を押しても、取り消さない。
  // 本物の2回目の押下と同じく、`detail` が 2 の押下を1回だけ送る。
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  // 取り消しが送られていれば、次の読み出しの前に、送られている。
  await expectStatus(apiOf(factory.url).factory.$get(), 200, "GET factory");
  expect(cancelRequests).toEqual([]);
  await expect(cancel).toBeVisible();

  // ほかの画面の上の知らせから、取り消しのある画面へ行ける。
  await page.goto(factory.url);
  await page.getByRole("link", { name: "全般の設定を開く" }).click();
  await expect(cancel).toBeVisible();

  // 取り消すと、新しい作業の開始を止めるのをやめて、押す前に戻る。
  await cancel.click();
  await expect(
    sentence("v0.22.0 があります。進行中の作業が終わってから更新します。"),
  ).toBeVisible();
  await expect
    .poll(async () => {
      const response = await expectStatus(
        apiOf(factory.url).factory.$get(),
        200,
        "GET factory",
      );
      return (await response.json()).hold;
    })
    .toBeNull();

  // もう一度押して、動いている作業を止めると、更新が始まる。始まった後は、操作がない。
  await start.click();
  await expect(cancel).toBeVisible();
  await expectStatus(
    apiOf(factory.url)["work-items"][":id"].pause.$post({
      param: { id },
      json: {},
    }),
    204,
    "POST pause",
  );
  // 見張りの間隔(5秒)と、画面の読み直し(5秒)を待つ。
  await expect(
    sentence("v0.22.0 に更新しています。その間、サーバーは止まります。"),
  ).toBeVisible({ timeout: UPDATE_START_MS });
  await expect(start).toHaveCount(0);
  await expect(cancel).toHaveCount(0);

  expect(problems).toEqual([]);
});
