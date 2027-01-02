/**
 * タスクの追加の入力だけを出す画面(`/add-item`)を直接開き、追加、失敗、破棄、リンク、送信中に閉じたときの動きを確かめる。
 *
 * タスクをサーバーに書くので、共有のサーバーは使わず、テストごとに自分のサーバーを起こす(docs/development/e2e.md)。
 * 決まりの SSOT は docs/ui/item-form.md の「入力だけの画面」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { listItems, readItem } from "@e2e/pipeline/support";
import type { BrowserContext, Page } from "@playwright/test";

import { ACCESS_KEY_STORAGE_KEY } from "@/client/lib/access-key";

import { chooseFiles, pngFile } from "./image-input";
import { openScreen } from "./screen";

const test = pipelineTest({ showcase: false });

const TITLE = "画面の崩れを直す";
const DESCRIPTION = "狭い幅で、金額の列がはみ出す。";
const UNCONFIRMED =
  "前の追加の結果が分かりません。追加中か追加済みのことがあるので、少し待ってから一覧を確認してください。";
const ADD_API = /\/api\/work-items(\/with-images)?$/;

const titleOf = (page: Page) => page.getByRole("textbox", { name: "タイトル" });
const descriptionOf = (page: Page) =>
  page.getByRole("textbox", { name: "説明" });
// 下端の行の、欄に結べないエラー。画像の断りも `alert` なので、文で見分ける。
const footerAlerts = (page: Page) =>
  page.getByRole("alert").filter({ hasText: /\S/ });
const thumbnails = (page: Page) => page.getByRole("img", { name: /^画像\d$/ });

async function openWindow(page: Page, url: string): Promise<void> {
  await openScreen(page, new URL("/add-item", url).href, "タスクを追加");
  await expect(titleOf(page)).toBeFocused();
}

// 題、説明、画像1枚を入れる。
async function fillIn(page: Page): Promise<void> {
  await page.keyboard.type(TITLE);
  await descriptionOf(page).fill(DESCRIPTION);
  await chooseFiles(page, [pngFile("a.png")]);
  await expect(thumbnails(page)).toHaveCount(1);
}

// サーバーにあるタスクの、題と、説明と、画像の枚数。
async function savedItems(url: string) {
  const items = await Promise.all(
    (await listItems(url)).map(({ id }) => readItem(url, id)),
  );
  return items.map(({ title, description, images }) => [
    title,
    description,
    images.length,
  ]);
}

test("the switch to the preview does not move the title", async ({
  factory,
  page,
}) => {
  await openWindow(page, factory.url);
  const top = async () => (await titleOf(page).boundingBox())?.y;
  const before = await top();

  await descriptionOf(page).fill(DESCRIPTION);
  await expect(page.getByRole("tab", { name: "プレビュー" })).toBeVisible();

  expect(await top()).toBe(before);
});

test("the screen has only the input, and the draft is kept over a reload", async ({
  factory,
  page,
}) => {
  await openWindow(page, factory.url);
  await expect(page).toHaveTitle(/タスクを追加/);
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "閉じる" })).toHaveCount(0);

  await fillIn(page);
  await page.keyboard.press("Escape");
  await page.reload();

  await expect(titleOf(page)).toHaveValue(TITLE);
  await expect(descriptionOf(page)).toHaveValue(DESCRIPTION);
  // 画像は保存しないので、消えた枚数だけを伝える。
  await expect(thumbnails(page)).toHaveCount(0);
  await expect(page.getByText(/^付けていた画像1枚は/)).toBeVisible();
});

for (const keepAdding of [false, true]) {
  test(`adding ${keepAdding ? "with" : "without"} keep-adding makes one item, empties the input and tells it here`, async ({
    factory,
    page,
  }) => {
    await openWindow(page, factory.url);
    await fillIn(page);
    if (keepAdding) {
      await page.getByRole("switch", { name: "続けて追加" }).press("Space");
      await titleOf(page).focus();
    }

    await page.keyboard.press("Control+Enter");

    await expect(
      page
        .getByRole("status")
        .filter({ hasText: `「${TITLE}」を追加しました` }),
    ).toBeVisible();
    await expect(titleOf(page)).toHaveValue("");
    await expect(titleOf(page)).toBeFocused();
    await expect(descriptionOf(page)).toHaveValue("");
    await expect(thumbnails(page)).toHaveCount(0);
    expect(await savedItems(factory.url)).toEqual([[TITLE, DESCRIPTION, 1]]);
    await page.reload();
    await expect(titleOf(page)).toHaveValue("");
    await expect(footerAlerts(page)).toHaveCount(0);
  });
}

for (const image of [false, true]) {
  test(`a slow reload of the lists after adding ${image ? "with" : "without"} an image does not hold the next task back`, async ({
    factory,
    page,
  }) => {
    await openWindow(page, factory.url);
    await page.keyboard.type(TITLE);
    if (image) await chooseFiles(page, [pngFile("a.png")]);
    // 追加の後の読み直しに、答えを返さない。
    await page.route(/\/api\/products$/, () => undefined);
    const reloading = page.waitForRequest(/\/api\/products$/);
    await titleOf(page).press("Control+Enter");
    await reloading;

    await expect(
      page
        .getByRole("status")
        .filter({ hasText: `「${TITLE}」を追加しました` }),
    ).toBeVisible();
    await expect(titleOf(page)).toHaveValue("");
    await expect(titleOf(page)).toBeFocused();
    await expect(thumbnails(page)).toHaveCount(0);

    // 読み直しの間に次を書いて離れても、確認は出ず、追加済みの入力は戻らない。
    await page.keyboard.type("次のタスク");
    let asked = false;
    page.on("dialog", (dialog) => {
      asked = true;
      void dialog.accept();
    });
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await page.reload();
    await expect(titleOf(page)).toHaveValue("次のタスク");
    await expect(footerAlerts(page)).toHaveCount(0);
    expect(asked).toBe(false);
    expect(await listItems(factory.url)).toHaveLength(1);
  });
}

test("a failure shows the reason and keeps the input, and trying again makes one item", async ({
  factory,
  page,
}) => {
  await page.route(ADD_API, (route) => route.abort(), { times: 1 });
  await openWindow(page, factory.url);
  await fillIn(page);

  await page.keyboard.press("Control+Enter");

  await expect(footerAlerts(page)).toHaveText(
    "サーバーに接続できませんでした。もう一度試してください。",
  );
  await expect(titleOf(page)).toHaveValue(TITLE);
  await expect(descriptionOf(page)).toHaveValue(DESCRIPTION);
  await expect(thumbnails(page)).toHaveCount(1);
  expect(await listItems(factory.url)).toHaveLength(0);

  await titleOf(page).press("Control+Enter");
  await expect(titleOf(page)).toHaveValue("");
  expect(await savedItems(factory.url)).toEqual([[TITLE, DESCRIPTION, 1]]);
});

test("after a failure, the draft comes back without a word about the result", async ({
  factory,
  page,
}) => {
  await page.route(ADD_API, (route) => route.abort(), { times: 1 });
  await openWindow(page, factory.url);
  await page.keyboard.type(TITLE);
  await page.keyboard.press("Control+Enter");
  await expect(footerAlerts(page)).toBeVisible();

  await page.reload();

  await expect(titleOf(page)).toHaveValue(TITLE);
  await expect(footerAlerts(page)).toHaveCount(0);
});

test("discarding empties the input and the draft, and starts again from the title", async ({
  factory,
  page,
}) => {
  await openWindow(page, factory.url);
  await fillIn(page);
  await page.getByRole("tab", { name: "プレビュー" }).click();

  await page.getByRole("button", { name: "破棄" }).press("Enter");

  await expect(titleOf(page)).toHaveValue("");
  await expect(titleOf(page)).toBeFocused();
  await expect(descriptionOf(page)).toHaveValue("");
  await expect(thumbnails(page)).toHaveCount(0);
  await page.reload();
  await expect(titleOf(page)).toHaveValue("");
});

test("on a narrow window, discarding from the menu starts again from the title", async ({
  factory,
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openWindow(page, factory.url);
  await page.keyboard.type(TITLE);

  await page.getByRole("button", { name: "その他の操作" }).press("Enter");
  await page.getByRole("menuitem", { name: "破棄" }).press("Enter");

  await expect(titleOf(page)).toHaveValue("");
  await expect(titleOf(page)).toBeFocused();
});

for (const width of [840, 390]) {
  test(`links in the preview open in a new tab and keep the input at ${width}px`, async ({
    factory,
    page,
    context,
  }) => {
    await page.setViewportSize({ width, height: 760 });
    await openWindow(page, factory.url);
    await fillIn(page);
    await descriptionOf(page).fill(
      "[設定](/settings/general) と脚注[^1]\n\n[^1]: 補足",
    );
    if (width === 390) {
      await page.getByRole("button", { name: "その他の操作" }).press("Enter");
      await page.getByRole("menuitem", { name: "プレビュー" }).press("Enter");
    } else {
      await page.getByRole("tab", { name: "プレビュー" }).click();
    }

    const opening = context.waitForEvent("page");
    await page.getByRole("link", { name: "設定" }).click();
    const opened = await opening;

    await expect(opened).toHaveURL(
      new URL("/settings/general", factory.url).href,
    );
    expect(await opened.evaluate(() => window.opener)).toBeNull();
    await expect(page).toHaveURL(new URL("/add-item", factory.url).href);
    // 同じ画面の中の移動は、そのまま通す。
    await page.getByRole("link", { name: "1", exact: true }).click();
    await expect(page).toHaveURL(/\/add-item#/);
    expect(context.pages()).toHaveLength(2);
    if (width === 390) await page.keyboard.press("Escape");
    else await page.getByRole("tab", { name: "書く" }).click();
    await expect(titleOf(page)).toHaveValue(TITLE);
    await expect(thumbnails(page)).toHaveCount(1);
  });
}

// 題だけを書いて追加を送り、答えを返さずに、送信中のままにする。
async function startSending(page: Page, url: string): Promise<void> {
  await openWindow(page, url);
  await page.keyboard.type(TITLE);
  await page.route(ADD_API, () => undefined);
  const sending = page.waitForRequest(ADD_API);
  await page.keyboard.press("Control+Enter");
  await sending;
}

// 追加を送ったまま答えを止め、確認を押し切って閉じる。
async function closeWhileSending(
  context: BrowserContext,
  url: string,
): Promise<void> {
  const page = await context.newPage();
  await startSending(page, url);

  const asked = page.waitForEvent("dialog");
  await page.close({ runBeforeUnload: true });
  const stay = await asked;
  expect(stay.type()).toBe("beforeunload");
  await stay.dismiss();
  await expect(titleOf(page)).toHaveValue(TITLE);

  const askedAgain = page.waitForEvent("dialog");
  const closed = page.waitForEvent("close");
  await page.close({ runBeforeUnload: true });
  await (await askedAgain).accept();
  await closed;
}

test("closing without sending asks nothing", async ({ factory, context }) => {
  const page = await context.newPage();
  await openWindow(page, factory.url);
  await fillIn(page);
  let asked = false;
  page.on("dialog", (dialog) => {
    asked = true;
    void dialog.accept();
  });

  const closed = page.waitForEvent("close");
  await page.close({ runBeforeUnload: true });
  await closed;

  expect(asked).toBe(false);
});

const SURFACES = [
  {
    name: "the screen",
    open: openWindow,
  },
  {
    name: "the dialog",
    open: async (page: Page, url: string) => {
      await openScreen(page, url, "タスク");
      await page.getByRole("button", { name: "タスクを追加" }).press("Enter");
      await expect(titleOf(page)).toBeFocused();
    },
  },
];

// 知らせを消す操作。`left` は、その後に開き直したときの題。
const ENDINGS: readonly {
  readonly name: string;
  readonly act: (page: Page) => Promise<void>;
  readonly left: string;
}[] = [
  {
    name: "writing",
    act: (page) => page.keyboard.type("。"),
    left: `${TITLE}。`,
  },
  {
    name: "choosing a kind",
    act: async (page) => {
      await page.getByRole("button", { name: /^種別/ }).press("Enter");
      await page.getByRole("menuitemradio", { name: "調査" }).press("Enter");
    },
    left: TITLE,
  },
  {
    name: "attaching an image",
    act: (page) => chooseFiles(page, [pngFile("a.png")]),
    left: TITLE,
  },
  {
    name: "a failed add",
    act: async (page) => {
      await page.route(ADD_API, (route) => route.abort(), { times: 1 });
      await page.keyboard.press("Control+Enter");
    },
    left: TITLE,
  },
  {
    name: "discarding",
    act: (page) => page.getByRole("button", { name: "破棄" }).press("Enter"),
    left: "",
  },
  {
    name: "adding",
    act: (page) => page.keyboard.press("Control+Enter"),
    left: "",
  },
];

for (const { name, open } of SURFACES) {
  test(`${name} tells that the result is unknown after closing while sending, until the input is changed, added or discarded`, async ({
    factory,
    page,
    context,
  }) => {
    test.slow();
    await closeWhileSending(context, factory.url);
    await open(page, factory.url);
    const unconfirmed = page.getByText(UNCONFIRMED);
    await expect(unconfirmed).toBeVisible();
    await expect(titleOf(page)).toHaveValue(TITLE);
    const left = await page.evaluate(() => Object.entries(localStorage));

    for (const ending of ENDINGS) {
      await test.step(ending.name, async () => {
        await page.evaluate((stored) => {
          for (const [key, value] of stored) {
            localStorage.setItem(key, String(value));
          }
        }, left);
        // 触らずに開き直しても、知らせは残る。
        await open(page, factory.url);
        await expect(unconfirmed).toBeVisible();

        await ending.act(page);
        await expect(unconfirmed).toHaveCount(0);

        await expect
          .poll(() =>
            page.evaluate(() => localStorage.getItem("work-item-draft")),
          )
          .toEqual(
            ending.left === ""
              ? null
              : expect.stringContaining(`"title":"${ending.left}"`),
          );
        await open(page, factory.url);
        await expect(titleOf(page)).toHaveValue(ending.left);
        await expect(unconfirmed).toHaveCount(0);
      });
    }
  });
}

// 送信中に、ウィンドウを閉じずにページを離れる操作。
const LEAVINGS: readonly {
  readonly name: string;
  readonly leave: (page: Page, url: string) => Promise<unknown>;
}[] = [
  { name: "reloading", leave: (page) => page.reload() },
  {
    name: "opening another address",
    leave: (page, url) => page.goto(new URL("/settings/general", url).href),
  },
  { name: "going back", leave: (page) => page.goBack() },
];

for (const { name, leave } of LEAVINGS) {
  test(`the result is still unknown after ${name} while sending an input that was changed since`, async ({
    factory,
    page,
  }) => {
    await openScreen(page, factory.url, "タスク");
    await startSending(page, factory.url);
    await titleOf(page).press("End");
    await page.keyboard.type("。");
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem("work-item-draft")))
      .toContain(`${TITLE}。`);

    page.on("dialog", (dialog) => void dialog.accept());
    await leave(page, factory.url);
    await openWindow(page, factory.url);

    await expect(titleOf(page)).toHaveValue(`${TITLE}。`);
    await expect(page.getByText(UNCONFIRMED)).toBeVisible();
  });
}

test("an add refused for a key that stopped working is told as unknown after signing in again", async ({
  factory,
  page,
}) => {
  await openWindow(page, factory.url);
  await page.keyboard.type(TITLE);
  // ブラウザの鍵は替えず、追加の要求だけを使えない鍵で送る。
  // 鍵を替えると、Ctrl を押したときの `/api/presence` などが先に 401 を受け、追加を送る前にフォームが外れることがある。
  await page.route(ADD_API, (route) =>
    route.continue({
      headers: {
        ...route.request().headers(),
        authorization: `Bearer ${"x".repeat(43)}`,
      },
    }),
  );
  const refused = page.waitForResponse(ADD_API);
  await page.keyboard.press("Control+Enter");
  expect((await refused).status()).toBe(401);
  await expect(
    page.getByRole("heading", { level: 1, name: "サインインしてください" }),
  ).toBeVisible();

  await page.evaluate(([name, key]) => localStorage.setItem(name, key), [
    ACCESS_KEY_STORAGE_KEY,
    factory.accessKey,
  ] as const);
  await openWindow(page, factory.url);

  await expect(titleOf(page)).toHaveValue(TITLE);
  await expect(page.getByText(UNCONFIRMED)).toBeVisible();
  expect(await listItems(factory.url)).toHaveLength(0);
});

test("an input changed while sending leaves no word after the add failed", async ({
  factory,
  page,
}) => {
  await openWindow(page, factory.url);
  await page.keyboard.type(TITLE);
  const held = Promise.withResolvers<void>();
  await page.route(ADD_API, async (route) => {
    await held.promise;
    await route.abort();
  });
  const sending = page.waitForRequest(ADD_API);
  await page.keyboard.press("Control+Enter");
  await sending;
  await titleOf(page).press("End");
  await page.keyboard.type("。");
  held.resolve();
  await expect(footerAlerts(page)).toHaveText(
    "サーバーに接続できませんでした。もう一度試してください。",
  );
  await page.keyboard.type("。");

  await openWindow(page, factory.url);

  await expect(titleOf(page)).toHaveValue(`${TITLE}。。`);
  await expect(footerAlerts(page)).toHaveCount(0);
});

// 戻すときに、画面が自分で整える下書き。整えた後の下書きに残らない語を `dropped` に置く。
const ADJUSTED_DRAFTS = [
  {
    name: "the kind can no longer be chosen",
    draft: { title: TITLE, kind: "setup", description: "" },
    dropped: '"setup"',
  },
  {
    name: "the product is gone",
    draft: {
      title: TITLE,
      kind: "feature",
      description: "",
      productId: "00000000-0000-4000-8000-000000000000",
    },
    dropped: "productId",
  },
];

for (const { name: surface, open } of SURFACES) {
  for (const { name, draft, dropped } of ADJUSTED_DRAFTS) {
    test(`${surface} keeps telling that the result is unknown when ${name}`, async ({
      factory,
      page,
    }) => {
      await openWindow(page, factory.url);
      await page.evaluate((text) => {
        localStorage.setItem("work-item-draft", text);
        localStorage.setItem("work-item-draft-sending", text);
      }, JSON.stringify(draft));

      await open(page, factory.url);
      await expect(page.getByText(UNCONFIRMED)).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(() => localStorage.getItem("work-item-draft")),
        )
        .not.toContain(dropped);

      // 触らずに開き直す。
      await open(page, factory.url);
      await expect(titleOf(page)).toHaveValue(TITLE);
      await expect(page.getByText(UNCONFIRMED)).toBeVisible();

      // 伝えた後に入力を変えれば、知らせも印も消える。
      await titleOf(page).press("End");
      await page.keyboard.type("。");
      await expect(page.getByText(UNCONFIRMED)).toHaveCount(0);
      await open(page, factory.url);
      await expect(titleOf(page)).toHaveValue(`${TITLE}。`);
      await expect(page.getByText(UNCONFIRMED)).toHaveCount(0);
    });
  }
}

test("a mark that does not match the draft is dropped without a word", async ({
  factory,
  page,
  context,
}) => {
  await closeWhileSending(context, factory.url);
  // ほかの画面が、下書きを書き換えた後である。
  const other = await context.newPage();
  await openScreen(
    other,
    new URL("/add-item", factory.url).href,
    "タスクを追加",
  );
  const draft = await other.evaluate(() =>
    localStorage.getItem("work-item-draft"),
  );
  await other.evaluate(
    (text) => localStorage.setItem("work-item-draft", text),
    (draft ?? "").replace(TITLE, "別のタスク"),
  );

  await openWindow(page, factory.url);

  await expect(titleOf(page)).toHaveValue("別のタスク");
  await expect(footerAlerts(page)).toHaveCount(0);
  expect(
    await page.evaluate(() => localStorage.getItem("work-item-draft-sending")),
  ).toBeNull();
});
