/**
 * 画面のモックアップだけの直しを、番号付きの見本から場所を指して頼む操作を確かめる。
 *
 * 場所の番号の付き方の細部は `src/client/features/work-items/lib/mockup-places.small.test.ts` が、直しを待つ間と結果の文は `src/server/presentation/api.medium.test.ts` が、状態ごとに確かめる。
 * 共有のサーバーの状態は変えない。見本のタスクには作業のフォルダがないので、頼みは、本物のサーバーが断る。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";
import { MOCKUP_REVISED_TITLES } from "@tools/showcase/gate-document-fixtures";

import { openScreen } from "./screen";

const MOCKUP_API = /\/api\/work-items\/[^/]+\/runs\/[^/]+\/mockup$/;
const REDO_API = /\/mockup-redo$/;
const RUNS_API = /\/api\/work-items\/[^/]+\/runs(\?.*)?$/;

const openItem = (page: Page) =>
  openScreen(
    page,
    showcasePath("/items/:mockup-revised-failed/runs"),
    MOCKUP_REVISED_TITLES.failed,
  );

async function openDialog(page: Page) {
  await openItem(page);
  await page.getByRole("button", { name: "モックアップを直す" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "モックアップを直す" });
  await expect(dialog).toBeFocused();
  return {
    dialog,
    mockup: dialog.frameLocator("iframe"),
    places: dialog.getByRole("combobox", { name: "場所（任意）" }),
    note: dialog.getByRole("textbox", { name: "直してほしい点" }),
    submit: dialog.getByRole("button", { name: /^直す/ }),
    // 仮に決めたことも並びなので、名前で見分ける。
    picked: dialog
      .getByRole("list", { name: "選んだ場所" })
      .getByRole("listitem"),
  };
}

test("the numbers point at a title, a cell of a row, a field and the text of the empty state", async ({
  page,
}) => {
  const { mockup, places } = await openDialog(page);
  await expect(places).toBeVisible();

  // 印は、文と操作の要素の中の先頭か、中に入れられない要素の直前にある。
  const marked = (n: number) => mockup.locator(`afk-mark[data-n="${n}"]`);
  await expect(marked(2).locator("..")).toHaveText("注文の履歴");
  await expect(marked(5).locator("..")).toHaveText("山田商店");
  await expect(
    marked(3).locator("xpath=following-sibling::*[1]"),
  ).toHaveAttribute("aria-label", "名前で絞り込む");
  await expect(marked(33).locator("..")).toHaveText("見つかりません");
  // 印は、見本の要素の場所を変えない。入力欄の左上に重なる。
  await expect
    .poll(async () => {
      const field = await mockup.locator(".wide .field.new").boundingBox();
      const mark = await marked(3).boundingBox();
      return [
        Math.round((mark?.x ?? 0) - (field?.x ?? -1)),
        Math.round((mark?.y ?? 0) - (field?.y ?? -1)),
      ];
    })
    .toEqual([0, 0]);

  await places.press("Enter");
  await expect(
    page.getByRole("option", { name: "33 「見つかりません」", exact: true }),
  ).toBeAttached();
  // 区切りの名前は、読み上げにだけ残す。目に見えるのは、先頭にある見出しの項目だけである。
  const section = page.getByRole("group", {
    name: "一致する注文がないとき",
    exact: true,
  });
  await expect(section.getByRole("option").first()).toHaveAccessibleName(
    "30 「一致する注文がないとき」",
  );
  await expect(section.getByText("一致する注文がないとき")).toHaveCount(1);
  // 番号は、ページの中の見本には出さない。
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(
    page.frameLocator('iframe[title="画面のモックアップ"]').locator("afk-mark"),
  ).toHaveCount(0);
});

test("the numbers do not move what they mark, however it is laid out", async ({
  page,
}) => {
  const html = `<style>button,div,label,li{border:1px solid;padding:6px 10px;width:200px}</style>
<button style="display:flex;justify-content:space-between">Pick<i>v</i></button>
<button style="display:flex;gap:12px"><i>+</i>Add</button>
<button style="display:inline-flex;justify-content:center;gap:12px;position:relative">Save<i>v</i></button>
<button style="display:flex;flex-direction:column;gap:12px;overflow:hidden">Up<i>Down</i></button>
<div style="display:grid;grid-template-columns:1fr 1fr">Name<i>Ada</i><i>Bob</i></div>
<label style="display:flex;gap:12px"><input type="checkbox">Agree</label>
<ul><li style="display:flex;justify-content:flex-end;gap:12px;transform:scale(1)">Total<i>3</i></li></ul>
<p>Plain <a>link</a> words</p>`;
  await page.route(MOCKUP_API, (route) => route.fulfill({ json: { html } }));
  const { mockup, places } = await openDialog(page);
  await expect(places).toBeVisible();

  const { marked, plain, corners } = await mockup
    .locator("body")
    .evaluate((body) => {
      const marks = Array.from(body.querySelectorAll("afk-mark"));
      const shown = Array.from(body.querySelectorAll(":not(afk-mark)"));
      // 文字の位置も見る。要素の枠が動かなくても、中の文字だけがずれることがある。
      const boxes = () =>
        shown.flatMap((element) => {
          const words = Array.from(element.childNodes)
            .filter((node) => node.nodeType === 3 && node.nodeValue?.trim())
            .map((node) => {
              const range = document.createRange();
              range.selectNodeContents(node);
              return range.getBoundingClientRect();
            });
          return [element.getBoundingClientRect(), ...words].map(
            ({ x, y, width, height }) =>
              [element.localName, x, y, width, height].join(" "),
          );
        });
      const corners = marks
        .filter((mark) => mark.parentElement?.matches("button,div,li"))
        .map((mark) => {
          const at = mark.getBoundingClientRect();
          const box = mark.parentElement?.getBoundingClientRect();
          return Math.max(
            Math.abs(at.x - (box?.x ?? Infinity)),
            Math.abs(at.y - (box?.y ?? Infinity)),
          );
        });
      const marked = boxes();
      for (const mark of marks) mark.remove();
      return { marked, plain: boxes(), corners };
    });

  expect(marked).toEqual(plain);
  // 印は、要素の左上に重なる。枠線の太さまでのずれは許す。
  expect(corners).toHaveLength(6);
  expect(Math.max(...corners)).toBeLessThanOrEqual(1);
});

test("the switch of the states has no number, and still switches in the numbered frame", async ({
  page,
}) => {
  const { mockup, places } = await openDialog(page);
  await expect(places).toBeVisible();
  const states = mockup.getByRole("group", { name: "見る状態" });
  await expect(states.locator("afk-mark")).toHaveCount(0);
  // 上に留まる切り替えに、下を通る要素の番号を重ねない。重なると、切り替えの番号に見える。
  await expect(states).toHaveCSS("position", "sticky");
  await expect(states).toHaveCSS("z-index", "2147483647");
  await expect(mockup.locator("afk-mark").first()).toHaveCSS(
    "z-index",
    "2147483646",
    { pseudo: "after" },
  );

  await states.getByText("一致する注文がないとき").click();
  await expect(mockup.getByText("見つかりません")).toBeVisible();
  await page.keyboard.press("ArrowUp");
  await expect(
    mockup.getByRole("heading", { name: "変更の前（広い幅）" }),
  ).toBeVisible();

  await places.press("Enter");
  await expect(
    page.getByRole("option", { name: "変更の後（広い幅）" }),
  ).toBeAttached();
  await expect(page.getByRole("option", { name: /ラジオボタン/ })).toHaveCount(
    0,
  );
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the keyboard alone chooses a place, takes it back and asks", async ({
    page,
  }) => {
    const bodies: unknown[] = [];
    await page.route(REDO_API, async (route) => {
      bodies.push(route.request().postDataJSON());
      await route.fulfill({ json: {} });
    });
    const { dialog, places, note, submit, picked } = await openDialog(page);
    await expect(places).toBeVisible();

    // 見本の中の操作を通って、選択欄に届く。
    for (let step = 0; step < 20; step += 1) {
      if (await places.evaluate((field) => field === document.activeElement)) {
        break;
      }
      await page.keyboard.press("Tab");
    }
    await expect(places).toBeFocused();
    const option = (number: number) =>
      page.getByRole("option", { name: new RegExp(`^${number} `) });
    await page.keyboard.press("Enter");
    await expect(option(1)).toBeFocused();
    for (let number = 2; number <= 3; number += 1) {
      await page.keyboard.press("ArrowDown");
      await expect(option(number)).toBeFocused();
    }
    await page.keyboard.press("Enter");
    await expect(places).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(option(1)).toBeFocused();
    await page.keyboard.press("End");
    await expect(option(33)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(places).toBeFocused();
    await expect(picked).toHaveText([
      "3入力欄「名前で絞り込む」",
      "33「見つかりません」",
    ]);

    await page.keyboard.press("Tab");
    await expect(
      dialog.getByRole("button", { name: "3番の場所を外す", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(picked).toHaveText(["33「見つかりません」"]);
    await expect(places).toBeFocused();

    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(note).toBeFocused();
    await page.keyboard.type("Center it.");
    await expect(submit).not.toHaveAttribute("aria-disabled");
    const widths = await page
      .locator("html")
      .evaluate((root) => [root.scrollWidth, root.clientWidth]);
    expect(widths).toEqual([390, 390]);
    await page.keyboard.press("Control+Enter");

    await expect(dialog).toHaveCount(0);
    expect(bodies).toEqual([
      {
        digest: expect.stringMatching(/^[0-9a-f]{64}$/),
        note: "Center it.",
        places: [
          {
            number: 33,
            label: "見つかりません",
            heading: "一致する注文がないとき",
            tag: "div",
            nth: 21,
            html: '<div class="empty new">見つかりません</div>',
          },
        ],
      },
    ]);
  });
});

test("what the mockup assumes can be read while the note is written", async ({
  page,
}) => {
  const { dialog } = await openDialog(page);

  await expect(
    dialog.getByText("打つたびに絞り込み、「検索」のボタンは置きません。"),
  ).toBeVisible();
});

test("five places are the most, and a full list does not open", async ({
  page,
}) => {
  const { dialog, places, picked } = await openDialog(page);
  for (const number of [1, 2, 3, 4, 5]) {
    await places.press("Enter");
    await page.getByRole("option", { name: new RegExp(`^${number} `) }).click();
  }
  await expect(picked).toHaveCount(5);
  await expect(places).toHaveAttribute("aria-disabled", "true");

  await places.press("Enter");
  await expect(page.getByRole("option")).toHaveCount(0);

  await dialog.getByRole("button", { name: "3番の場所を外す" }).press("Enter");
  await expect(places).not.toHaveAttribute("aria-disabled");
});

test.describe("when the server refuses", () => {
  test.use({
    allowedErrors: { patterns: [{ text: /status of 4\d\d/, url: REDO_API }] },
  });

  test("a note that is blank, invisible or too long tells why under the field, and is kept whole", async ({
    page,
  }) => {
    const { dialog, note, submit } = await openDialog(page);
    for (const [text, reason] of [
      ["", "入力してください。"],
      ["\u200b\u2060", "入力してください。"],
      ["a".repeat(2001), "2000文字以内で入力してください。"],
    ] as const) {
      await note.fill(text);
      // 同じ理由が続くので、文だけでは、答えが届いたか分からない。答えを待つ間は、次の送信が無視される。
      const answered = page.waitForResponse(REDO_API);
      await note.press("Control+Enter");
      await answered;
      await expect(submit).not.toHaveAttribute("aria-busy");

      await expect(note).toHaveAccessibleDescription(reason);
      await expect(note).toBeFocused();
      await expect(note).toHaveValue(text);
    }
    await expect(dialog).toBeVisible();
  });

  // 場所の形が決まりに合わなければ、400 が先に返る。作業のフォルダがないことまで進めば、画面が作る形を、サーバーが受け取っている。
  test("the server reads the places that the screen sends, and the note stays after a refusal", async ({
    page,
  }) => {
    const { dialog, places, note, picked } = await openDialog(page);
    await places.press("Enter");
    await page.getByRole("option", { name: /^3 / }).click();
    await note.fill("Move it.");
    await note.press("Control+Enter");

    await expect(dialog.getByRole("alert")).toHaveText(
      /作業のフォルダが見つからない/,
    );
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await page
      .getByRole("button", { name: "モックアップを直す" })
      .press("Enter");

    await expect(note).toHaveValue("Move it.");
    await expect(picked).toHaveCount(1);
  });
});

test.describe("when the mockup cannot be read again", () => {
  test.use({
    allowedErrors: { patterns: [{ text: /ERR_FAILED/, url: MOCKUP_API }] },
  });

  test("the chosen places stay in sight, and can be taken back", async ({
    page,
  }) => {
    const bodies: {
      readonly places: readonly { readonly number: number }[];
    }[] = [];
    await page.route(REDO_API, async (route) => {
      bodies.push(route.request().postDataJSON());
      await route.fulfill({ json: {} });
    });
    const { dialog, places, note, picked } = await openDialog(page);
    for (const number of [1, 3]) {
      await places.press("Enter");
      await page
        .getByRole("option", { name: new RegExp(`^${number} `) })
        .click();
      // 選択肢が閉じ終える前の Escape は、ダイアログに届かない。
      await expect(page.getByRole("option")).toHaveCount(0);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // 読んでいる間も見るために、答えを止めておく。
    const held = Promise.withResolvers<void>();
    await page.route(
      MOCKUP_API,
      async (route) => {
        await held.promise;
        await route.abort();
      },
      { times: 1 },
    );
    await page
      .getByRole("button", { name: "モックアップを直す" })
      .press("Enter");
    await expect(picked).toHaveCount(2);
    await expect(places).toHaveCount(0);
    held.resolve();
    const reload = dialog.getByRole("button", { name: "再読み込み" });
    await expect(reload).toBeVisible();
    await expect(picked).toHaveCount(2);
    await dialog
      .getByRole("button", { name: "1番の場所を外す" })
      .press("Enter");
    await expect(picked).toHaveText(["3入力欄「名前で絞り込む」"]);
    // 選択欄がない間は、注文の欄へ移す。
    await expect(note).toBeFocused();

    await reload.press("Enter");
    await expect(places).toBeVisible();
    await expect(picked).toHaveCount(1);
    await note.fill("Move it.");
    await note.press("Control+Enter");
    await expect(dialog).toHaveCount(0);
    expect(
      bodies.map((body) => body.places.map(({ number }) => number)),
    ).toEqual([[3]]);
  });
});

test("a mockup without anything to point at still takes a note", async ({
  page,
}) => {
  await page.route(MOCKUP_API, (route) =>
    route.fulfill({ json: { html: "<div style='height:9px'></div>" } }),
  );
  const { dialog, note, places } = await openDialog(page);

  await expect(dialog.locator("iframe")).toBeVisible();
  await expect(places).toHaveCount(0);
  await note.fill("Draw it again.");
  await expect(
    dialog.getByRole("button", { name: /^直す/ }),
  ).not.toHaveAttribute("aria-disabled");
});

test.describe("a mockup that tries to reach the network", () => {
  test.use({
    allowedErrors: {
      patterns: [{ text: /Content Security Policy|sandboxed/, url: /^/ }],
    },
  });

  test("sends nothing from the numbered frame, and its words stay words", async ({
    page,
  }) => {
    const reached: string[] = [];
    using outside = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => {
        reached.push(new URL(request.url).pathname);
        return new Response("");
      },
    });
    const to = `http://127.0.0.1:${outside.port}`;
    const html = `<style>@import url("${to}/css");button{background:url("${to}/button")}</style>
<script>fetch("${to}/script")</script><img src="${to}/image" alt="絵" onerror="fetch('${to}/error')">
<form action="${to}/form"><button style="border-image:url('${to}/style')">送る</button></form><a href="${to}/link" target="_top">リンク</a>
<p>&lt;img src=${to}/text onerror=alert(1)&gt;</p>`;
    await page.route(MOCKUP_API, (route) => route.fulfill({ json: { html } }));
    const { dialog, mockup, places, picked } = await openDialog(page);
    await expect(mockup.locator("afk-mark")).toHaveCount(4);
    await expect(dialog.locator("iframe")).toHaveAttribute("sandbox", "");

    await mockup.getByText("送る").click();
    // 印の下に入らない、文字の真ん中を押す。
    await mockup
      .getByText("リンク", { exact: true })
      .click({ position: { x: 24, y: 8 } });
    await places.press("Enter");
    await page.getByRole("option", { name: /^4 「<img src=/ }).click();
    await expect(picked).toContainText("<img src=");
    // 通信しないことは、待つ相手がない。止まっていなければ届くだけの間を置く。
    await page.waitForTimeout(500);

    expect(reached).toEqual([]);
  });
});

test("while the mockup is being revised, the page says so and takes the decisions away", async ({
  page,
}) => {
  await page.route(RUNS_API, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const [run] = body.items;
    Object.assign(run, { pauseReason: "mockup_redo", resumeRequested: true });
    Object.assign(run.mockupRevisions.at(-1), {
      result: null,
      finishedAt: null,
    });
    run.design.mockupRedoable = false;
    await route.fulfill({ response, json: body });
  });
  await openItem(page);

  await expect(
    page.getByRole("status").filter({
      hasText: "モックアップを直しています。終わると、設計の確認に戻ります。",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: /この設計で進める|設計をやり直す|モックアップを直す|要件からやり直す/,
    }),
  ).toHaveCount(0);
  await expect(page.getByText("1件目 · まだ終わっていません")).toBeVisible();
});

test("a failed revision keeps the mockup and the approval, and tells the note and the reason", async ({
  page,
}) => {
  await openItem(page);

  await expect(
    page.getByText(
      /^モックアップを直せませんでした（.+）。前のモックアップのままです。$/,
    ),
  ).toBeVisible();
  await expect(
    page
      .frameLocator('iframe[title="画面のモックアップ"]')
      .getByRole("heading", { name: "変更の後（広い幅）" }),
  ).toBeVisible();
  const approve = page.getByRole("button", { name: "この設計で進める" });
  await expect(approve).toBeVisible();
  // 承認を止めている間も、ボタンは見えている。
  await expect(approve).not.toHaveAttribute("aria-disabled");
  const revisions = page.getByRole("list", { name: "モックアップの直し" });
  await expect(revisions).toContainText("名前の欄に、消すボタンを付ける。");
  await expect(revisions).toContainText("理由: ");
});

test("the notes and the places stay readable after the limit is reached, and the button is gone", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:mockup-revised-limit/runs"),
    MOCKUP_REVISED_TITLES.limit,
  );

  await expect(
    page.getByRole("button", { name: "設計をやり直す" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "モックアップを直す" }),
  ).toHaveCount(0);
  await expect(
    page
      .getByRole("list", { name: "モックアップの直し" })
      .getByRole("listitem"),
  ).toContainText([
    /^1件目 · 直しました.*場所: 3 入力欄「名前で絞り込む」、33「見つかりません」$/s,
    /^2件目 · 直しませんでした.*場所: 32 入力欄「名前で絞り込む」理由: /s,
  ]);
  await expect(
    page.getByText("設計から変えるときは「設計をやり直す」を使ってください。"),
  ).toBeVisible();
});
