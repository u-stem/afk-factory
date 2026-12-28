/**
 * 定期の確認の画面で、流し方を決めること、すぐに流すこと、変わったコマンドを認め直すことを確かめる。
 *
 * サイドバーと ⌘K からの行き方と、通知が指す行への着き方も確かめる。
 * 開いた行の最近の結果から、足したタスクへ移れること、タスクを削除すると結果だけが残ることも確かめる。
 * 保存を断られたとき、行が消えたとき、読み直しの途中でリポジトリが増えたときの動きも確かめる。
 * まとまりの最後の行が移ったとき、行の理由の文が消えたとき、結果の一覧が出入りしたときに、下の一覧が飛ばないことも確かめる。
 * 「すぐに流す」のボタンと、コマンドが変わった帯の出入りでも、同じことを確かめる。
 * プロダクトの設定の画面を開くと、設定のファイルを読み直すことも確かめる。
 * トーストが、長い名前でも、起きたことを隠さずに伝えることも確かめる。
 * 設定のファイルの登録と、流し方の行は、見本が持つ(`tools/fakes/origins.ts`、`tools/showcase/products.ts`)。
 * 設定をサーバーに書くので、共有のサーバーは使わず、テストごとに自分のサーバーを起こす(docs/development/e2e.md)。
 * 決まりの SSOT は docs/ui/scheduled-checks.md にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { deleteItem, listItems } from "@e2e/pipeline/support";
import type { Locator, Page } from "@playwright/test";
import { stableId } from "@tools/showcase/context";

import type {
  ProductDetail,
  ProductScheduledCheckRow,
  ScheduledCheckRow,
} from "@/client/features/products/api/products-api";
import type { ProductSummary } from "@/shared/api-types";
import { scheduledCheckPath } from "@/shared/scheduled-check-path";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: true });

const PRODUCT_ID = stableId("product", "store");
const BLOG_ID = stableId("product", "blog");
const LIST_API = "/api/scheduled-checks";
const CHECKS_API = `/api/products/${PRODUCT_ID}/scheduled-checks`;
// 設定のファイルの読み直しは、リポジトリごとの取り込みを待つので、遅い環境では、アサーションの既定の5秒を超える。
const CONFIG_READ_MS = 60_000;

// 開いたときと、保存したときに読み直す。
test.describe.configure({ timeout: CONFIG_READ_MS * 2 });

// 行を探す。同じ名前の確認があるので、プロダクトとリポジトリまで指す。
function rowOf(
  page: Page,
  name: string,
  place = "ストア、acme/store-web",
): Locator {
  return page.getByRole("group", { name: `${name}（${place}）`, exact: true });
}

// 行の名前の、開閉のボタン。
function toggleOf(row: Locator): Locator {
  return row.locator("[data-scheduled-check]");
}

// 画面を開く。行の登録は、開いた後の読み直しが終わると出る。
async function openList(page: Page, url: string): Promise<void> {
  const refreshed = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `${CHECKS_API}/refresh`,
    { timeout: CONFIG_READ_MS },
  );
  await openScreen(page, `${url}/scheduled-checks`, "定期の確認");
  await refreshed;
}

// 画面を開き、行を開く。
async function openRow(page: Page, url: string, name: string) {
  await openList(page, url);
  const row = rowOf(page, name);
  await toggleOf(row).press("Enter");
  await expect(toggleOf(row)).toHaveAttribute("aria-expanded", "true");
  return row;
}

// 結果のリンクから、タスクの画面へ移り終えるのを待つ。URL は、タスクを読み終える前に変わるため。
async function expectItemScreen(page: Page, row: Locator): Promise<void> {
  await expect(page).toHaveURL(/\/items\/[^/]+$/);
  await expect(toggleOf(row)).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

// 一覧の応答を、途中で書き換える。
async function rewriteList(
  page: Page,
  rewrite: (
    items: readonly ProductScheduledCheckRow[],
  ) => readonly ProductScheduledCheckRow[],
): Promise<void> {
  await page.route(
    (url) => url.pathname === LIST_API,
    async (route) => {
      const response = await route.fetch();
      const { items }: { items: ProductScheduledCheckRow[] } =
        await response.json();
      await route.fulfill({ response, json: { items: rewrite(items) } });
    },
  );
}

// 時計を1回に進める長さ(ms)。
const STEP_MS = 100;

// 要素の上端の位置の記録。
type TopRecording = {
  /** 条件が成り立つまで、時計を少しずつ進める。応答は実時間で届くので、待つ間も進め続ける。 */
  readonly playUntil: (done: () => Promise<boolean>) => Promise<void>;
  /** 記録を止め、時計を動かし直して、位置の並びを返す。 */
  readonly stop: () => Promise<number[]>;
};

// 要素の上端の位置を、描くたびに記録し始める。
// 画面が現れる動きや、前の操作の動きを数えないよう、位置が落ち着いてから始める。
// 記録の間は時計を止め、`playUntil` だけが進める。実時間で動かすと、混んだ機械では、0.2秒の動きの間に1コマも描かれず、途中を通ったかを確かめられないため。
// 時計を止めるので、テストは、画面を開く前に `page.clock.install()` を呼ぶ。
async function recordTops(target: Locator): Promise<TopRecording> {
  const { clock } = target.page();
  await target.evaluate(async (element) => {
    let last = Number.NaN;
    for (let still = 0; still < 10;) {
      await new Promise(requestAnimationFrame);
      const { top } = element.getBoundingClientRect();
      still = top === last ? still + 1 : 0;
      last = top;
    }
  });
  // 止める時刻は、今より後しか選べない。読んでから止めるまでに過ぎたら、読み直す。
  await expect(async () => {
    await clock.pauseAt((await target.evaluate(() => Date.now())) + 1000);
  }).toPass();
  const recorder = await target.evaluateHandle((element) => {
    const tops = [element.getBoundingClientRect().top];
    let frame = requestAnimationFrame(function record() {
      tops.push(element.getBoundingClientRect().top);
      frame = requestAnimationFrame(record);
    });
    return {
      stop: () => {
        cancelAnimationFrame(frame);
        return tops;
      },
    };
  });
  return {
    playUntil: (done) =>
      expect
        .poll(
          async () => {
            await clock.runFor(STEP_MS);
            return done();
          },
          // 進める長さと同じだけ待つ。実時間より速く進めると、応答を待つ間に、トーストなどが消える時刻を過ぎるため。
          { intervals: [STEP_MS], timeout: CONFIG_READ_MS },
        )
        .toBe(true),
    stop: async () => {
      const tops = await recorder.evaluate(({ stop }) => stop());
      await clock.resume();
      return tops;
    },
  };
}

function topOf(target: Locator): Promise<number> {
  return target.evaluate((element) => element.getBoundingClientRect().top);
}

// 要素が、消える動きを終えて外れたか。
async function isGone(target: Locator): Promise<boolean> {
  return (await target.count()) === 0;
}

// 要素が、元の位置へ戻り終えたか。
async function isBackAt(target: Locator, top: number): Promise<boolean> {
  return Math.abs((await topOf(target)) - top) < 0.5;
}

// 位置が上へ、逆へ飛ばずに、途中を通って移ったことを確かめる。
// 途中の位置は3つ以上を求める。動きがなくても、消える要素が2回に分けて外れると、途中の位置が1つ残るため。
function expectGlide(tops: readonly number[]): void {
  const from = tops[0] ?? 0;
  const to = tops.at(-1) ?? 0;
  expect(to).toBeLessThan(from);
  expect(Math.max(...tops)).toBeLessThanOrEqual(from + 1);
  const between = new Set(tops.filter((top) => top < from - 1 && top > to + 1));
  expect(between.size).toBeGreaterThanOrEqual(3);
}

// 前に流した結果の文。
function lastResult(row: Locator): Locator {
  return row.getByText(/^前：/);
}

// トーストの中で、箱からはみ出して見えない部分のある文字。toBeVisible は、箱に隠れた文字も見えると数えるため。
// 読み上げだけの文と、幅を測るための写しは除く。
function cutTexts(toast: Locator): Promise<string[]> {
  return toast.evaluate((root) => {
    const cut: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.parentElement?.closest(".sr-only, .invisible")) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const text = range.getBoundingClientRect();
      for (
        let box = node.parentElement;
        box !== null && box !== root;
        box = box.parentElement
      ) {
        if (getComputedStyle(box).overflow !== "hidden") continue;
        const { right, bottom } = box.getBoundingClientRect();
        // 行の高さより字の箱が高い分は、数えない。
        if (text.right > right + 1 || text.bottom > bottom + 4) {
          cut.push(node.textContent ?? "");
          break;
        }
      }
    }
    return cut;
  });
}

function toastWith(page: Page, text: string): Locator {
  return page
    .getByRole("region", { name: "通知" })
    .getByRole("listitem")
    .filter({ hasText: text });
}

test("deciding how a check runs saves the schedule and approves the command", async ({
  factory,
  page,
}) => {
  const row = await openRow(page, factory.url, "リンク切れ");
  // 開くと、コマンドと頼みの全文が、読むだけで出る。
  await expect(row.getByText("bun run check:links")).toBeVisible();
  await expect(
    row.getByText("切れたリンクを、今の URL に直してください。"),
  ).toBeVisible();
  await expect(row).toHaveAccessibleDescription("まだ設定していません");
  await expect(row.getByText("最近の結果")).toHaveCount(0);

  await row.getByRole("button", { name: "流し方を設定" }).click();
  const dialog = page.getByRole("dialog", { name: "定期の確認の設定" });
  // コマンドは見えるが、書き換える欄はない。
  await expect(dialog.getByText("bun run check:links")).toBeVisible();
  await expect(
    dialog.getByRole("textbox", { name: /コマンド|頼み/ }),
  ).toHaveCount(0);
  const enabled = dialog.getByRole("switch", { name: "流す" });
  const login = dialog.getByRole("switch", { name: "gh のログインを渡す" });
  await expect(enabled).not.toBeChecked();
  await expect(login).not.toBeChecked();

  await enabled.click();
  await dialog.getByRole("combobox", { name: "間隔" }).click();
  await page.getByRole("option", { name: "毎月" }).click();
  await dialog.getByRole("combobox", { name: "日", exact: true }).click();
  await page.getByRole("option", { name: "31日" }).click();
  await dialog.getByLabel("時刻").fill("07:30");
  await dialog.getByRole("button", { name: "保存" }).click();

  await expect(dialog).toBeHidden({ timeout: CONFIG_READ_MS });
  await expect(row).toHaveAccessibleDescription("入（毎月31日 7:30）");
  // 流し方を決めると、まだ流していないことが出る。
  await expect(row.getByText("最近の結果")).toBeVisible();
  await expect(row.getByText("まだ流していません")).toBeVisible();
  await page.reload();
  await expect(row).toHaveAccessibleDescription("入（毎月31日 7:30）");
});

test("running a check at once from the closed row shows its result and adds no work item", async ({
  factory,
  page,
}) => {
  await openList(page, factory.url);
  const row = rowOf(page, "行末の空白");
  const last = lastResult(row);
  await expect(last).toContainText("タスクを足した");
  const before = await listItems(factory.url);

  await row.getByRole("button", { name: "すぐに流す" }).press("Enter");

  // 流す間に消えるボタンのフォーカスを、行の名前が受ける。
  await expect(toggleOf(row)).toBeFocused();
  await expect(last).toContainText("問題なし", { timeout: CONFIG_READ_MS });
  await expect(row.getByRole("button", { name: "すぐに流す" })).toBeVisible();
  expect(await listItems(factory.url)).toHaveLength(before.length);
});

test("a check whose item is not finished tells why it does not run at once", async ({
  factory,
  page,
}) => {
  const row = await openRow(page, factory.url, "依存の脆弱性");
  const last = lastResult(row);
  await expect(last).toContainText("タスクを足した");
  const before = await listItems(factory.url);

  await row.getByRole("button", { name: "すぐに流す" }).press("Enter");

  await expect(
    toastWith(page, "前に足したタスクが終わっていないので、流せません。"),
  ).toBeVisible();
  await expect(last).toContainText("タスクを足した");
  expect(await listItems(factory.url)).toHaveLength(before.length);
});

test("the results of an open row lead to the item that a round added, until the item is deleted", async ({
  factory,
  page,
}) => {
  const row = await openRow(page, factory.url, "依存の脆弱性");
  const results = row.getByRole("listitem");
  await expect(results).toHaveText([
    /タスクを足した AFK-\d+$/,
    /問題なし$/,
    /動かせない（setup が失敗した）$/,
    /問題なし$/,
  ]);

  // Chromium は、印を消した一覧も一覧と数えるので、WebKit のための role を、属性で確かめる。
  await expect(row.locator("ol")).toHaveAttribute("role", "list");

  await results.getByRole("link", { name: /^タスク AFK-\d+$/ }).press("Enter");

  await expectItemScreen(page, row);
  // 戻ると行は閉じているが、その行の名前から続けられる。
  await page.goBack();
  await expect(toggleOf(row)).toBeFocused();
  await expect(toggleOf(row)).toHaveAttribute("aria-expanded", "false");
  await page.goForward();
  await expectItemScreen(page, row);
  const id = new URL(page.url()).pathname.replace("/items/", "");
  await deleteItem(factory.url, id);

  await openRow(page, factory.url, "依存の脆弱性");
  await expect(results.first()).toHaveText(/タスクを足した$/);
  await expect(results.getByRole("link")).toHaveCount(0);
});

test("a command that changed waits until the user approves the new one", async ({
  factory,
  page,
}) => {
  const row = await openRow(page, factory.url, "決済の API との契約");
  const approve = row.getByRole("button", { name: "新しいコマンドを認める" });
  const notice = row.getByRole("group", { name: /認めるまで流れません/ });
  await expect(
    notice.getByText("bun run contract --provider payments", { exact: true }),
  ).toBeVisible();
  await expect(
    notice.getByText("bun run contract --provider payments --strict"),
  ).toBeVisible();
  // 認めると掛かる流し方を、押す前に見せる。
  await expect(
    notice.getByText("入（毎月31日 7:30）、gh のログインを渡します"),
  ).toBeVisible();

  // 閉じた行からは、新しいコマンドを見ないまま認められない。
  await toggleOf(row).press("Enter");
  await expect(approve).toHaveCount(0);
  await expect(
    row.getByText("コマンドが変わったので、認めるまで流れません").last(),
  ).toBeVisible();
  await toggleOf(row).press("Enter");

  await approve.press("Enter");

  // 別のまとまりへ移る間は、前の行も縮みながら残るので、移った先の行を指す。
  const moved = page
    .getByRole("region", { name: "確認", exact: true })
    .locator(row);
  await expect(moved).toHaveAccessibleDescription(
    "入（毎月31日 7:30）、gh のログインを渡します",
    {
      timeout: CONFIG_READ_MS,
    },
  );
  await expect(
    row.getByText("bun run contract --provider payments", { exact: true }),
  ).toBeHidden();
  // 移った行は開いたままで、消えたボタンのフォーカスを、その名前が受ける。
  await expect(toggleOf(moved)).toHaveAttribute("aria-expanded", "true");
  await expect(toggleOf(moved)).toBeFocused();
});

test("a refused save keeps the dialog and what was typed, and tells why", async ({
  factory,
  page,
}) => {
  const row = await openRow(page, factory.url, "依存の脆弱性");
  await row.getByRole("button", { name: "流し方を変更" }).click();
  const dialog = page.getByRole("dialog", { name: "定期の確認の設定" });
  await dialog.getByLabel("時刻").fill("07:30");

  // 設定のファイルが読めなくなり、行は登録を失う。
  let saves = 0;
  await page.route(
    (url) => url.pathname === CHECKS_API,
    async (route) => {
      if (route.request().method() === "PUT") saves += 1;
      // 断るのは、ダイアログの保存だけ。
      if (route.request().method() !== "PUT" || saves > 1) {
        await route.continue();
        return;
      }
      await route.fulfill({
        status: 409,
        json: { error: "Conflict", reason: "config_unreadable" },
      });
    },
  );
  await rewriteList(page, (items) =>
    items
      .filter(({ setting }) => setting !== null)
      .map((item) => ({
        ...item,
        state: "config_unreadable",
        registration: null,
      })),
  );
  await dialog.getByRole("button", { name: "保存" }).click();

  await expect(
    page.getByText("設定のファイルがないか、読めません").first(),
  ).toBeVisible();
  await expect(dialog.getByRole("alert")).toContainText(
    "設定のファイルを読めないので、保存できません。",
  );
  await expect(dialog.getByLabel("時刻")).toHaveValue("07:30");
  await expect(dialog.getByText("bun audit")).toBeVisible();

  // 開いたボタンがもうないので、フォーカスは行の名前へ移る。
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(toggleOf(row)).toBeFocused();

  // ファイルを読めない間も、流すのをやめられる。
  await row.getByRole("button", { name: "切にする" }).press("Enter");
  await expect(
    page.getByText(
      "「依存の脆弱性（ストア、acme/store-web）」を切にしました。",
    ),
  ).toBeVisible();
});

test("deleting a check that left the file moves the focus to the heading", async ({
  factory,
  page,
}) => {
  const row = await openRow(page, factory.url, "古い画像の検査");
  await row.getByRole("button", { name: "設定を削除" }).press("Enter");

  await expect(row).toHaveCount(0);
  await expect(
    page.getByRole("heading", { level: 1, name: "定期の確認" }),
  ).toBeFocused();
});

test("the rows stay usable while the files are read, and a repository that appears is read after it", async ({
  factory,
  page,
}) => {
  await openList(page, factory.url);
  const refreshes: string[] = [];
  const first = Promise.withResolvers<void>();
  await page.route(
    (url) => url.pathname.endsWith("/scheduled-checks/refresh"),
    async (route) => {
      const { pathname } = new URL(route.request().url());
      refreshes.push(pathname);
      if (refreshes.length === 1) await first.promise;
      await route.fulfill({ status: 204 });
    },
  );
  await page.reload();
  // プロダクトを1つずつ読む。
  await expect.poll(() => refreshes.length).toBe(1);
  const firstRefresh = refreshes[0];
  expect(firstRefresh).toBe(
    `/api/products/${BLOG_ID}/scheduled-checks/refresh`,
  );

  // 読み直しの途中で、リポジトリが1つ増える。設定を削除すると、画面のデータが読み直される。
  let listed = 0;
  await page.route(
    (url) => url.pathname === "/api/products",
    async (route) => {
      const response = await route.fetch();
      const { items }: { items: ProductSummary[] } = await response.json();
      await route.fulfill({
        response,
        json: {
          items: items.map((item) =>
            item.id === BLOG_ID
              ? { ...item, repositories: [...item.repositories, "acme/added"] }
              : item,
          ),
        },
      });
      listed += 1;
    },
  );
  // 前に読んだ行は、読み直しの間も見えて、操作できる。
  const row = rowOf(page, "古い画像の検査");
  await toggleOf(row).click();
  await row.getByRole("button", { name: "設定を削除" }).click();
  await expect(row).toHaveCount(0);
  await expect.poll(() => listed).toBeGreaterThan(0);
  expect(refreshes).toHaveLength(1);

  first.resolve();
  // 増えたリポジトリの分を、終わった後にもう1回読む。
  await expect
    .poll(() => refreshes.filter((path) => path === firstRefresh).length)
    .toBe(2);
});

test("a product whose files cannot be read tells why, and leaves the others usable", async ({
  factory,
  page,
}) => {
  await page.route(
    (url) =>
      url.pathname === `/api/products/${BLOG_ID}/scheduled-checks/refresh`,
    (route) =>
      route.fulfill({ status: 500, json: { error: "Internal Server Error" } }),
  );
  await openList(page, factory.url);

  await expect(
    page.getByText(/^「ブログ」の定期の確認を読み直せませんでした。./),
  ).toBeVisible();
  await expect(
    page.getByText(/「ストア」の定期の確認を読み直せませんでした/),
  ).toHaveCount(0);
  await expect(
    rowOf(page, "依存の脆弱性").getByRole("button", { name: "すぐに流す" }),
  ).toBeVisible();
});

test("the sidebar and the command palette open the checks of every product", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/proposals`, "改善案");
  const link = page.getByRole("link", { name: "定期の確認", exact: true });
  await link.click();
  await expect(
    page.getByRole("heading", { level: 1, name: "定期の確認" }),
  ).toBeFocused();
  await expect(link).toHaveAttribute("aria-current", "page");

  // 同じ名前の確認も、プロダクトとリポジトリで見分けられる。
  await expect(rowOf(page, "リンク切れ")).toBeVisible();
  const attention = page.getByRole("region", { name: /^要対応 \d+件$/ });
  const blog = rowOf(page, "リンク切れ", "ブログ、acme/blog-web");
  await expect(attention.locator(blog)).toHaveAccessibleDescription(
    /^確認を動かせませんでした。入（/,
  );

  await openScreen(page, `${factory.url}/proposals`, "改善案");
  // テストのブラウザは、Windows の Chrome を名乗る。
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "検索と操作" });
  await palette.getByRole("combobox").fill("定期の確認");
  // 同じ名前の、ドキュメントのページも候補に出る。
  await palette
    .getByRole("group", { name: "移動" })
    .getByRole("option", { name: "定期の確認", exact: true })
    .click();
  await expect(page).toHaveURL(/\/scheduled-checks$/);
});

test("a notification opens its row, and does no harm when the row is gone", async ({
  factory,
  page,
}) => {
  const target = {
    productId: PRODUCT_ID,
    repository: "acme/store-web",
    name: "決済の API との契約",
  };
  await openScreen(
    page,
    `${factory.url}${scheduledCheckPath(target)}`,
    "定期の確認",
  );
  const row = rowOf(page, target.name);
  await expect(row).toBeFocused();
  await expect(toggleOf(row)).toHaveAttribute("aria-expanded", "true");
  // 着いた後は、読み込み直しても、また動かさない。
  await expect(page).toHaveURL(/\/scheduled-checks$/);

  // もうこの画面にいるときに、通知がほかの行を指しても、その行へ着く。
  const blog = {
    productId: BLOG_ID,
    repository: "acme/blog-web",
    name: "リンク切れ",
  };
  // 通知の Service Worker と同じく、アプリの中の移動で開く。
  await page.evaluate((path) => {
    history.pushState(null, "", path);
    dispatchEvent(new PopStateEvent("popstate"));
  }, scheduledCheckPath(blog));
  const other = rowOf(page, blog.name, "ブログ、acme/blog-web");
  await expect(other).toBeFocused();
  await expect(toggleOf(other)).toHaveAttribute("aria-expanded", "true");
  await expect(page).toHaveURL(/\/scheduled-checks$/);

  const gone = scheduledCheckPath({ ...target, name: "もうない確認" });
  await openScreen(page, `${factory.url}${gone}`, "定期の確認");
  await expect(
    page.getByRole("heading", { level: 1, name: "定期の確認" }),
  ).toBeFocused();
  await expect(toggleOf(row)).toHaveAttribute("aria-expanded", "false");

  // 前の版の通知が指していた URL も、設定の画面を開く。節はもうない。
  await openScreen(
    page,
    `${factory.url}/products/${PRODUCT_ID}/settings?repository=acme%2Fstore-web`,
    /ストア/,
  );
  await expect(
    page.getByRole("heading", { name: "定期の確認", exact: true }),
  ).toHaveCount(0);
});

test("a notification opened on a work item does not pass through the row that added it", async ({
  factory,
  page,
}) => {
  const added = await openRow(page, factory.url, "依存の脆弱性");
  await added
    .getByRole("listitem")
    .getByRole("link", { name: /^タスク AFK-\d+$/ })
    .press("Enter");
  await expectItemScreen(page, added);
  const itemUrl = page.url();

  const target = {
    productId: PRODUCT_ID,
    repository: "acme/store-web",
    name: "行末の空白",
  };
  const heading = page.getByRole("heading", { level: 1, name: "定期の確認" });
  for (const { name, focused } of [
    { name: target.name, focused: rowOf(page, target.name) },
    // 指す行がなければ、見出しが受ける。
    { name: "もうない確認", focused: heading },
  ]) {
    await openScreen(page, itemUrl, /./);
    const passed = await page.evaluateHandle(() => {
      const names: (string | null)[] = [];
      document.addEventListener("focusin", ({ target: element }) => {
        if (element instanceof HTMLElement) {
          names.push(element.getAttribute("data-scheduled-check"));
        }
      });
      return names;
    });
    // 通知の Service Worker と同じく、アプリの中の移動で開く。
    await page.evaluate(
      (path) => {
        history.pushState(null, "", path);
        dispatchEvent(new PopStateEvent("popstate"));
      },
      scheduledCheckPath({ ...target, name }),
    );

    await expect(focused).toBeFocused();
    // 行の名前のボタンは、どれもフォーカスを受けない。
    const names = await passed.jsonValue();
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((key) => key !== null)).toEqual([]);
  }
});

test("the list below glides when the last row of a group leaves", async ({
  factory,
  page,
}) => {
  await page.clock.install();
  // 「要対応」を1件だけにし、後から「確認」へ移す。
  let approved = false;
  await rewriteList(page, (items) =>
    items
      .filter(
        ({ name, product }) =>
          product.id === PRODUCT_ID &&
          (name === "決済の API との契約" || name === "依存の脆弱性"),
      )
      .map((item) =>
        approved && item.state === "command_changed"
          ? { ...item, state: "ready" }
          : item,
      ),
  );
  await openList(page, factory.url);
  const attention = page.getByRole("region", { name: "要対応 1件" });
  await expect(attention).toBeVisible();

  const leaving = await recordTops(
    page.getByRole("heading", { name: "確認", exact: true }),
  );
  approved = true;
  await leaving.playUntil(() => isGone(attention));
  expectGlide(await leaving.stop());
});

test("the list below glides when the results go with a deleted setting and come back", async ({
  factory,
  page,
}) => {
  await page.clock.install();
  // 押すときに画面が流れると、下の行の動きと見分けられないので、流れない高さにする。
  await page.setViewportSize({ width: 1280, height: 1600 });
  const row = await openRow(page, factory.url, "依存の脆弱性");
  const results = row.getByRole("listitem");
  await expect(results).toHaveCount(4);
  const below = rowOf(page, "行末の空白");

  const leaving = await recordTops(below);
  const topBefore = await topOf(below);
  await row.getByRole("button", { name: "設定を削除" }).press("Enter");
  // 流したことがあるので、項目ごと消え、「まだ流していません」とは言わない。
  await leaving.playUntil(() => isGone(row.getByText("最近の結果")));
  await expect(results).toHaveCount(0);
  await expect(row.getByText("まだ流していません")).toHaveCount(0);
  expectGlide(await leaving.stop());

  const returning = await recordTops(below);
  const topWithout = await topOf(below);
  await page.getByRole("button", { name: "元に戻す" }).press("Enter");
  // 項目は動きの初めから見えるので、下の行が元の位置へ戻り終えるまで進める。
  expect(topWithout).toBeLessThan(topBefore);
  await returning.playUntil(() => isBackAt(below, topBefore));
  await expect(results).toHaveCount(4);
  await expect(row.getByText("最近の結果")).toBeVisible();
  await expect(row.getByText("まだ流していません")).toHaveCount(0);
  expectGlide((await returning.stop()).toReversed());
});

test("the list below glides when the reason in a row goes away", async ({
  factory,
  page,
}) => {
  await page.clock.install();
  // 切の行は、ファイルを読めたときも、まとまりを移らない。
  let read = false;
  await rewriteList(page, (items) =>
    items.flatMap((item) => {
      if (item.name === null) return [item];
      if (item.name !== "依存の脆弱性" || item.setting === null) return [];
      return [
        {
          ...item,
          state: read ? "ready" : "config_unread",
          setting: { ...item.setting, enabled: false },
          progress: null,
        },
      ];
    }),
  );
  await openList(page, factory.url);
  const reason = rowOf(page, "依存の脆弱性")
    .getByText("設定のファイルをまだ読んでいません")
    .filter({ visible: true });
  await expect(reason.last()).toBeVisible();

  const leaving = await recordTops(
    page.getByRole("heading", { name: "登録を読めていないリポジトリ" }),
  );
  read = true;
  await leaving.playUntil(() =>
    isGone(
      rowOf(page, "依存の脆弱性").getByText(
        "設定のファイルをまだ読んでいません",
      ),
    ),
  );
  expectGlide(await leaving.stop());
});

test("the list below glides on a narrow screen when the run button goes and comes back", async ({
  factory,
  page,
}) => {
  await page.clock.install();
  // 狭い幅では、ボタンが文の下の1行を占める。
  await page.setViewportSize({ width: 390, height: 1600 });
  let running = false;
  await rewriteList(page, (items) =>
    items.flatMap((item) => {
      if (item.name === null) return [item];
      if (item.name !== "行末の空白" || item.progress === null) return [];
      const activity = running ? "running" : null;
      return [{ ...item, progress: { ...item.progress, activity } }];
    }),
  );
  await openList(page, factory.url);
  // 縮む間のボタンは、役割で探すと数えない(aria-hidden)。外れるまで待てるよう、文で探す。
  const button = rowOf(page, "行末の空白").getByText("すぐに流す", {
    exact: true,
  });
  await expect(button).toBeVisible();
  const below = page.getByRole("heading", {
    name: "登録を読めていないリポジトリ",
  });

  const leaving = await recordTops(below);
  const topBefore = await topOf(below);
  running = true;
  await leaving.playUntil(() => isGone(button));
  expectGlide(await leaving.stop());

  const returning = await recordTops(below);
  running = false;
  await returning.playUntil(() => isBackAt(below, topBefore));
  await expect(button).toBeVisible();
  expectGlide((await returning.stop()).toReversed());
});

test("the list below glides when the notice of a changed command goes away in place and comes back", async ({
  factory,
  page,
}) => {
  await page.clock.install();
  await page.setViewportSize({ width: 1280, height: 1600 });
  // 切の確認は、認めてもまとまりを移らず、帯だけが消える。
  let changedAgain = false;
  await rewriteList(page, (items) =>
    items.flatMap((item) => {
      if (item.name === null) return [item];
      if (item.name !== "決済の API との契約" || item.setting === null) {
        return [];
      }
      return [
        {
          ...item,
          state: changedAgain ? "command_changed" : item.state,
          setting: { ...item.setting, enabled: false },
        },
      ];
    }),
  );
  const row = await openRow(page, factory.url, "決済の API との契約");
  const notice = row.getByRole("group", { name: /コマンドが変わった/ });
  await expect(notice).toBeVisible();

  const below = page.getByRole("heading", {
    name: "登録を読めていないリポジトリ",
  });

  const leaving = await recordTops(below);
  const topBefore = await topOf(below);
  await row
    .getByRole("button", { name: "新しいコマンドを認める" })
    .press("Enter");
  // 縮む間の帯は、役割で探すと数えない(aria-hidden)。外れるまで待てるよう、中の文で待つ。
  await leaving.playUntil(() => isGone(row.getByText("前に認めたコマンド")));
  expectGlide(await leaving.stop());
  // 消えたボタンのフォーカスを、行の名前が受ける。
  await expect(toggleOf(row)).toBeFocused();

  const returning = await recordTops(below);
  changedAgain = true;
  await returning.playUntil(() => isBackAt(below, topBefore));
  await expect(notice).toBeVisible();
  expectGlide((await returning.stop()).toReversed());
});

test("opening the settings of a product reads its files again", async ({
  factory,
  page,
}) => {
  // 画面には何も出ないので、頼んだことだけを確かめる。
  const refreshed = page.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      new URL(request.url()).pathname === `${CHECKS_API}/refresh`,
    { timeout: CONFIG_READ_MS },
  );
  await openScreen(
    page,
    `${factory.url}/products/${PRODUCT_ID}/settings`,
    /ストア/,
  );
  await refreshed;
});

test("without any check, the screen tells how to register one", async ({
  factory,
  page,
}) => {
  await page.route(
    (url) => url.pathname.endsWith("/scheduled-checks/refresh"),
    (route) => route.fulfill({ status: 204 }),
  );
  await rewriteList(page, () => []);
  await openScreen(page, `${factory.url}/scheduled-checks`, "定期の確認");
  const none = page.getByText("定期の確認はまだありません。");
  await expect(none).toBeVisible();

  // 登録を読めていないリポジトリがある間は、ないとは言わない。
  // 5秒ごとの読み直しを答えている途中なら、終わるのを待つ。
  await page.unrouteAll({ behavior: "wait" });
  await page.route(
    (url) => url.pathname.endsWith("/scheduled-checks/refresh"),
    (route) => route.fulfill({ status: 204 }),
  );
  await rewriteList(page, (items) => items.filter(({ name }) => name === null));
  await page.reload();
  await expect(
    page.getByRole("region", { name: "登録を読めていないリポジトリ" }),
  ).toBeVisible();
  await expect(none).toHaveCount(0);

  await page.getByRole("link", { name: "定期の確認の書き方を読む" }).click();
  await expect(page).toHaveURL(/\/docs\/scheduled-checks$/);
});

test("deleting a product tells its name and that its checks were switched off", async ({
  factory,
  page,
}) => {
  await openScreen(
    page,
    `${factory.url}/products/${PRODUCT_ID}/settings`,
    /ストア/,
  );
  await page.getByRole("button", { name: "削除", exact: true }).click();
  await page
    .getByRole("alertdialog", { name: "「ストア」を削除しますか？" })
    .getByRole("button", { name: "削除" })
    .click();

  // 知らせは、定期の確認の読み出し、削除、一覧への移動、全体の読み直しを順に終えてから出る。混んだ CI では、合わせて既定の5秒を超える。
  const toast = toastWith(page, "定期の確認は切になりました。");
  await expect(toast).toBeVisible({ timeout: 15_000 });
  await expect(toast).toContainText("「ストア」を削除しました");
  expect(await cutTexts(toast)).toEqual([]);
});

test("a long name does not hide what happened to a check", async ({
  factory,
  page,
}) => {
  const fullName = `acme-online-store/${"storefront-web-application-".repeat(3)}main`;
  const name = "依存の脆弱性".repeat(8);
  await page.route(
    (url) => url.pathname === `/api/products/${PRODUCT_ID}`,
    async (route) => {
      const response = await route.fetch();
      const product: ProductDetail = await response.json();
      const repositories = product.repositories.map((repository) =>
        repository.fullName === "acme/store-web"
          ? { ...repository, fullName }
          : repository,
      );
      await route.fulfill({ response, json: { ...product, repositories } });
    },
  );
  // 一覧と設定の画面に、同じ行を1つだけ返す。
  const longRow = <T extends ScheduledCheckRow>(items: readonly T[]) =>
    items
      .filter(
        (item) =>
          item.name === "依存の脆弱性" &&
          item.repository.fullName === "acme/store-web",
      )
      .map((item) => ({
        ...item,
        name,
        repository: { ...item.repository, fullName },
        registration: null,
        state: "config_unreadable" as const,
      }));
  await rewriteList(page, longRow);
  await page.route(
    (url) => url.pathname === CHECKS_API,
    async (route) => {
      if (route.request().method() === "PUT") {
        await route.fulfill({ status: 204 });
        return;
      }
      const response = await route.fetch();
      const { items }: { items: ScheduledCheckRow[] } = await response.json();
      await route.fulfill({ response, json: { items: longRow(items) } });
    },
  );
  await page.route(
    (url) =>
      url.pathname.startsWith(`/api/products/${PRODUCT_ID}/repositories/`),
    (route) => route.fulfill({ status: 204 }),
  );
  await openScreen(page, `${factory.url}/scheduled-checks`, "定期の確認");
  const row = rowOf(page, name, `ストア、${fullName}`);
  await toggleOf(row).click();

  await row.getByRole("button", { name: "切にする" }).click();
  const switchedOff = toastWith(page, "切にしました");
  await expect(switchedOff).toBeVisible();
  expect(await cutTexts(switchedOff)).toEqual([]);

  await openScreen(
    page,
    `${factory.url}/products/${PRODUCT_ID}/settings`,
    /ストア/,
  );
  await page.getByRole("button", { name: `${fullName} の操作` }).click();
  await page.getByRole("menuitem", { name: /外す/ }).click();
  const note = "定期の確認の設定も消えました。";
  const removed = toastWith(page, note);
  await expect(removed).toBeVisible();
  // 名前は2行で切ってよいが、設定が消えたことは隠さない。
  expect((await cutTexts(removed)).join("")).not.toMatch(/設定|消えました/);
});
