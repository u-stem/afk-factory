/**
 * 離席の幕が、Esc と読み込み直しでは消えず、戻ると、離席が入れた自動進行を切に戻すことを確かめる。
 * 定期の確認だけが流れた離席から戻ると、「おかえり」に数と結果が出て、定期の確認の画面へ移れることも確かめる。
 * 幕は、開いている重ねものに数えず、下にダイアログがあれば数える。幕が消えたとき、フォーカスは元の場所へ戻る。
 *
 * 状態をサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 見本も着手も要らないので、空の DB で、着手しないまま起こす。定期の確認の流し方は、テストが API で足す。
 * 決まりの SSOT は docs/ui/away.md と、docs/factory/away.md にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { registerProduct } from "@e2e/pipeline/support";
import type { Page } from "@playwright/test";
import { apiOf, expectStatus } from "@tools/e2e-support/api";

import { OVERLAY_SELECTOR } from "@/client/lib/screen-busy";

const test = pipelineTest({ showcase: false });

// 自動進行が入っているかを、サーバーから読む。画面の見た目ではなく、サーバーが持つ値を見る。
async function autoRunOf(url: string): Promise<boolean> {
  const response = await expectStatus(
    apiOf(url).factory.$get(),
    200,
    "GET factory",
  );
  return (await response.json()).settings.autoRun;
}

// 設定のファイルの読み直しと、確認を1回流すことは、リポジトリの取り込みを待つので、遅い環境では時間がかかる。
const CHECK_MS = 60_000;

// すぐに成功する定期の確認(`tools/fakes/origins.ts`)を、入にする。予定の時刻では流れないよう、曜日を3日後にする。
async function enableCheck(url: string) {
  const checks = apiOf(url).products[":id"]["scheduled-checks"];
  const id = await registerProduct(url, "Store", ["acme/store-web"]);
  await expect
    .poll(
      async () =>
        (await checks.refresh.$post({ param: { id }, json: {} })).status,
      { timeout: CHECK_MS },
    )
    .toBe(204);
  const read = async () => {
    const response = await expectStatus(
      checks.$get({ param: { id } }),
      200,
      "GET scheduled-checks",
    );
    const { items } = await response.json();
    const row = items.find((item) => item.name === "行末の空白");
    if (row === undefined) throw new Error("No scheduled check");
    return row;
  };
  const { name, registration, repository } = await read();
  if (name === null || registration === null) throw new Error("No command");
  await expectStatus(
    checks.$put({
      param: { id },
      json: {
        repositoryId: repository.id,
        name,
        command: registration.run,
        enabled: true,
        schedule: {
          cadence: "weekly",
          weekday: (new Date().getDay() + 3) % 7,
          minuteOfDay: 0,
        },
        passGhLogin: false,
      },
    }),
    204,
    "PUT scheduled-checks",
  );
  const checkId = (await read()).setting?.id;
  if (checkId === undefined) throw new Error("No setting");
  return {
    run: () =>
      expectStatus(
        checks[":checkId"].run.$post({ param: { id, checkId }, json: {} }),
        204,
        "POST run",
      ),
    lastOutcome: async () => (await read()).progress?.last?.outcome,
  };
}

// 画面の自動の読み込み直しを止める、開いている重ねものがあるか。画面が使う、本物のセレクターで、本物の DOM を調べる。
function busyOverlayOpen(page: Page): Promise<boolean> {
  return page.evaluate(
    (selector) => document.querySelector(selector) !== null,
    OVERLAY_SELECTOR,
  );
}

test("the veil of an away stays through Esc and a reload, and returning turns auto-run off again", async ({
  factory,
  page,
}) => {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  const veil = page.getByRole("alertdialog", { name: "離席中" });

  await page.goto(factory.url);
  expect(await autoRunOf(factory.url)).toBe(false);

  // 離席を始めると、切れていた自動進行も入り、幕が出る。
  await page.getByRole("button", { name: "離席する" }).click();
  await expect(veil).toBeVisible();
  await expect(
    veil.getByText("自動進行を入れました。戻ると切になります。"),
  ).toBeVisible();
  expect(await autoRunOf(factory.url)).toBe(true);

  // 幕だけなら、読み込み直しを止める重ねものに数えない。
  expect(await busyOverlayOpen(page)).toBe(false);

  // Esc では閉じない。
  await page.keyboard.press("Escape");
  await expect(veil).toBeVisible();

  // 読み込み直しても、離席はサーバーが持つので、幕が出る。
  await page.reload();
  await expect(veil).toBeVisible();

  // 戻ると、幕が消え、離席が入れた自動進行が切に戻る。
  // 読み込み直した後は、幕を出す前の要素がないので、フォーカスは本文の見出しへ移る。
  await veil.getByRole("button", { name: "離席から戻る" }).click();
  await expect(veil).toHaveCount(0);
  expect(await autoRunOf(factory.url)).toBe(false);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

  // 何も起きなかった離席は、前回の離席にならない。「前回の離席」は、⌘K に並ばない。
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "検索と操作" });
  await palette.getByRole("combobox").fill("前回");
  await expect(palette.getByRole("option")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();

  // 追加のダイアログに入力した途中で、⌘K から離席を始める。ダイアログは閉じず、幕がその上に重なる。
  await page.getByRole("button", { name: "タスクを追加" }).click();
  const dialog = page.getByRole("dialog", { name: "タスクを追加" });
  const title = dialog.getByRole("textbox", { name: "タイトル" });
  await title.fill("Keep this draft");
  // ダイアログの中身を描き直し続ける。フォーカスが行き場を失った一瞬に描き直しが重なると、ダイアログの部品が外枠へフォーカスを移すため。
  await dialog.evaluate((element) => {
    setInterval(() => {
      const node = document.createElement("span");
      node.hidden = true;
      element.append(node);
      node.remove();
    }, 0);
  });
  // 描画を遅くして、パレットが閉じきる前に幕が出る順を、起こしやすくする。この順でも、入力の中へ戻れることを確かめるため。
  const devtools = await page.context().newCDPSession(page);
  await devtools.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.keyboard.press("Control+k");
  await palette.getByRole("combobox").fill("離席する");
  await page.keyboard.press("Enter");
  await expect(veil).toBeVisible();
  await devtools.send("Emulation.setCPUThrottlingRate", { rate: 1 });

  // 下にダイアログがあれば、読み込み直しを止める重ねものに数える。
  expect(await busyOverlayOpen(page)).toBe(true);

  // 戻ると、幕が消え、下のダイアログの入力の中へフォーカスが戻る。入力は残る。
  await veil.getByRole("button", { name: "離席から戻る" }).click();
  await expect(veil).toHaveCount(0);
  await expect(title).toHaveValue("Keep this draft");
  await expect(title).toBeFocused();
  expect(await autoRunOf(factory.url)).toBe(false);

  expect(problems).toEqual([]);
});

test("an away in which only a scheduled check ran leads to its count and result", async ({
  factory,
  page,
}) => {
  test.setTimeout(CHECK_MS * 3);
  const check = await enableCheck(factory.url);
  await page.goto(factory.url);
  await page.getByRole("button", { name: "離席する" }).click();
  const veil = page.getByRole("alertdialog", { name: "離席中" });
  await expect(veil).toBeVisible();
  await check.run();
  await expect.poll(check.lastOutcome, { timeout: CHECK_MS }).toBe("passed");

  await veil.getByRole("button", { name: "離席から戻る" }).click();

  const welcome = page.getByRole("heading", {
    level: 1,
    name: "おかえりなさい",
  });
  const notice = page.getByRole("link", { name: "定期の確認が1件流れました" });
  await expect(welcome).toBeVisible();
  await expect(notice).toHaveAccessibleDescription("問題なし：1件");
  await expect(
    page.getByText("離れている間に、変わったことはありません"),
  ).toHaveCount(0);

  // 見出しへフォーカスが移る前に押すと、キーが見出しに届き、リンクが動かない。
  await expect(welcome).toBeFocused();
  await notice.press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: "定期の確認" }),
  ).toBeVisible();

  // 後からも、⌘K の「前回の離席」で開き直せる。
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "検索と操作" });
  await palette.getByRole("combobox").fill("前回の離席");
  await palette.getByRole("option", { name: "前回の離席" }).click();
  await expect(welcome).toBeVisible();
  await expect(notice).toBeVisible();
});
