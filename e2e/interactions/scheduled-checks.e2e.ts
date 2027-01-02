/**
 * 点検の一覧と詳細で、設定、「今すぐ点検」、変わったコマンドの承認を確かめる。
 *
 * サイドバーと ⌘K からの行き方と、通知が指す点検への着き方も確かめる。
 * 最近の結果から、追加したタスクへ移れること、タスクを削除すると結果だけが残ることも確かめる。
 * 保存に失敗した後にやり直しても、その間に変わった設定を戻さないことも確かめる。
 * 保存を断られたとき、点検が設定ファイルから消えたとき、設定ファイルを読み直せないときの動きも確かめる。
 * 区切りの最後の行がなくなったときに、下の一覧が飛ばないことも確かめる。
 * プロダクトの設定の画面を開くと、設定ファイルを読み直すことも確かめる。
 * トーストが、長い名前でも、起きたことを隠さずに伝えることも確かめる。
 * 設定ファイルの登録と、点検の設定は、見本が持つ(`tools/fakes/origins.ts`、`tools/showcase/products.ts`)。
 * 設定をサーバーに書くので、共有のサーバーは使わず、テストごとに自分のサーバーを起こす(docs/development/e2e.md)。
 * コマンドの中の見えない文字を、承認する所のどこでも符号で見せ、案内を添えることも確かめる。
 * 決まりの SSOT は docs/ui/scheduled-checks.md にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { deleteItem, listItems } from "@e2e/pipeline/support";
import type { Locator, Page } from "@playwright/test";
import { stableId } from "@tools/showcase/context";

import type {
  ProductDetail,
  ProductScheduledCheckRow,
} from "@/client/features/products/api/products-api";
import type { ProductSummary } from "@/shared/api-types";
import { scheduledCheckPath } from "@/shared/scheduled-check-path";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: true });

const PRODUCT_ID = stableId("product", "store");
const BLOG_ID = stableId("product", "blog");
const LIST_API = "/api/scheduled-checks";
const CHECKS_API = `/api/products/${PRODUCT_ID}/scheduled-checks`;
// 設定ファイルの読み直しは、リポジトリごとの取り込みを待つので、遅い環境では、アサーションの既定の5秒を超える。
const CONFIG_READ_MS = 60_000;

// 開いたときと、保存したときに読み直す。
test.describe.configure({ timeout: CONFIG_READ_MS * 2 });

// 「ストア」の点検の、詳細のパス。
function storePath(name: string): string {
  return scheduledCheckPath({
    productId: PRODUCT_ID,
    repository: "acme/store-web",
    name,
  });
}

// 画面を開き、「ストア」の設定ファイルを読み直し終えるのを待つ。登録は、読み直しが終わると出る。
async function openAndRead(
  page: Page,
  url: string,
  title: string,
): Promise<void> {
  const refreshed = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `${CHECKS_API}/refresh`,
    { timeout: CONFIG_READ_MS },
  );
  await openScreen(page, url, title);
  await refreshed;
}

const openList = (page: Page, url: string) =>
  openAndRead(page, `${url}/scheduled-checks`, "点検");
const openCheck = (page: Page, url: string, name: string) =>
  openAndRead(page, `${url}${storePath(name)}`, name);

// 一覧の区切り。
const section = (page: Page, name: string) =>
  page.getByRole("region", { name: new RegExp(`^${name}`) });
// 一覧の行。同じ名前の点検があるので、プロダクトまで指す。
const rowOf = (page: Page, name: string, product = "ストア") =>
  page.getByRole("link", { name: new RegExp(`^${name}\\s*（${product}）`) });
const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name });
const action = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
// 詳細の、最近の結果の行。
const results = (page: Page) =>
  page.getByRole("region", { name: "最近の結果" }).getByRole("listitem");
// 右の欄の、1つの値。
const fact = (page: Page, label: string) =>
  page
    .getByRole("term")
    .filter({ hasText: new RegExp(`^${label}$`) })
    .locator("xpath=following-sibling::dd[1]");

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

// 要素が、消える動きを終えて外れたか。
async function isGone(target: Locator): Promise<boolean> {
  return (await target.count()) === 0;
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

test("the list shows what needs the user first, then the plan by time", async ({
  factory,
  page,
}) => {
  await openList(page, factory.url);

  await expect(section(page, "要対応").getByRole("listitem")).toHaveText([
    /リンク切れ（ブログ）コマンドを実行できませんでした（コマンドを起動できない）確認する$/,
    /決済の API との契約（ストア）コマンドが変わったので、承認するまで実行されません承認する$/,
    // 設定ファイルに誤りがあるリポジトリも並べる。ファイルのないリポジトリは、どこにも出さない。
    /acme\/store-search（ストア）設定ファイルの形式が正しくないので、点検を読み取れません設定を直す$/,
  ]);
  await expect(section(page, "予定").getByRole("listitem")).toHaveText([
    /行末の空白（ストア）AFK-\d+ を追加した次回 /,
    /依存の脆弱性（ストア）AFK-\d+ を追加した次回 /,
  ]);
  await expect(section(page, "未設定").getByRole("listitem")).toHaveText([
    /リンク切れ（ストア）設定する$/,
  ]);
  await expect(page.getByText(/acme\/store-docs/)).toHaveCount(0);

  // 無効な点検は、見出しを押すと開く。詳細から戻っても開いたままで、その行から続けられる。
  const fold = page.getByRole("button", { name: /^無効/ });
  const disabled = rowOf(page, "古い画像の検査");
  await expect(disabled).toBeHidden();
  await fold.press("Enter");
  await disabled.press("Enter");
  await expect(heading(page, "古い画像の検査")).toBeFocused();
  await page.getByRole("link", { name: "点検に戻る" }).press("Enter");
  await expect(disabled).toBeFocused();
});

test("a repository whose file is wrong leads to where it can be read again", async ({
  factory,
  page,
}) => {
  await openList(page, factory.url);
  await rowOf(page, "acme/store-search").press("Enter");

  // 設定の画面では、そのリポジトリの行から続けられる。
  const repository = page
    .getByRole("listitem")
    .locator("> [role=group]")
    .and(page.getByRole("group", { name: "acme/store-search" }));
  await expect(repository).toBeFocused();
  await expect(
    repository.getByRole("button", { name: /再確認/ }),
  ).toBeVisible();

  await page.goBack();
  await expect(rowOf(page, "acme/store-search")).toBeFocused();
});

test("setting up a check approves its command and enables it", async ({
  factory,
  page,
}) => {
  await openCheck(page, factory.url, "リンク切れ");
  await expect(page.getByText("未設定", { exact: true })).toBeVisible();
  await expect(page.getByText("bun run check:links")).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "問題発見時の指示" })
      .getByText("切れたリンクを、今の URL に直してください。"),
  ).toBeVisible();
  await expect(page.getByText("最近の結果")).toHaveCount(0);

  await action(page, "設定").click();
  const dialog = page.getByRole("dialog", { name: "点検の設定" });
  // コマンドは見えるが、書き換える欄はない。
  await expect(dialog.getByText("bun run check:links")).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: /コマンド/ })).toHaveCount(
    0,
  );
  const login = dialog.getByRole("switch", { name: "GitHub の認証情報を渡す" });
  await expect(login).not.toBeChecked();

  await dialog.getByRole("combobox", { name: "頻度" }).click();
  await page.getByRole("option", { name: "毎月" }).click();
  await dialog.getByRole("combobox", { name: "日", exact: true }).click();
  await page.getByRole("option", { name: "31日" }).click();
  await dialog.getByLabel("時刻").fill("07:30");
  await dialog.getByRole("button", { name: "承認して有効にする" }).click();

  await expect(dialog).toBeHidden({ timeout: CONFIG_READ_MS });
  await expect(fact(page, "頻度")).toHaveText("毎月31日 7:30");
  await expect(fact(page, "次回")).toHaveText(/7:30$/);
  await expect(page.getByText("まだ実行していません")).toBeVisible();
  await page.reload();
  await expect(fact(page, "頻度")).toHaveText("毎月31日 7:30");
});

test("a disabled check keeps its settings and can be enabled again", async ({
  factory,
  page,
}) => {
  await openCheck(page, factory.url, "行末の空白");
  await action(page, "無効にする").press("Enter");

  await expect(page.getByText("無効", { exact: true })).toBeVisible();
  await expect(fact(page, "次回")).toHaveCount(0);
  await expect(fact(page, "頻度")).toHaveText("毎日 8:00");
  await expect(action(page, "今すぐ点検")).toHaveCount(0);
  // 消えたボタンのフォーカスを、見出しが受ける。
  await expect(heading(page, "行末の空白")).toBeFocused();

  // 無効な間に設定を変えても、無効のままである。
  await action(page, "設定").click();
  const dialog = page.getByRole("dialog", { name: "点検の設定" });
  await dialog.getByLabel("時刻").fill("07:30");
  await dialog.getByRole("button", { name: "保存" }).click();
  await expect(dialog).toBeHidden({ timeout: CONFIG_READ_MS });
  await expect(fact(page, "頻度")).toHaveText("毎日 7:30");
  await expect(page.getByText("無効", { exact: true })).toBeVisible();

  await action(page, "有効にする").press("Enter");
  await expect(fact(page, "次回")).toHaveText(/7:30$/, {
    timeout: CONFIG_READ_MS,
  });
});

test("a failed save is tried again from the page, with the schedule that was changed meanwhile", async ({
  factory,
  page,
}) => {
  await openCheck(page, factory.url, "行末の空白");
  let failed = false;
  await page.route(
    (url) => url.pathname === CHECKS_API,
    async (route) => {
      const request = route.request();
      if (failed || request.method() !== "PUT") return route.continue();
      failed = true;
      // 保存が落ちる間に、別の画面が時刻を変える。
      const sent: { enabled: boolean } = request.postDataJSON();
      await route.fetch({
        postData: {
          ...sent,
          enabled: true,
          schedule: { cadence: "daily", minuteOfDay: 7 * 60 + 30 },
        },
      });
      await route.fulfill({ status: 500, json: { error: "down" } });
    },
  );

  await action(page, "無効にする").press("Enter");
  await expect(fact(page, "頻度")).toHaveText("毎日 7:30", {
    timeout: CONFIG_READ_MS,
  });
  // トーストからやり直すと、画面を移った後に、古い設定を送ってしまう。
  await expect(page.getByRole("button", { name: "もう一度試す" })).toHaveCount(
    0,
  );
  await action(page, "無効にする").press("Enter");

  await expect(page.getByText("無効", { exact: true })).toBeVisible();
  await expect(fact(page, "頻度")).toHaveText("毎日 7:30");
});

test("running a check at once shows its result and adds no work item", async ({
  factory,
  page,
}) => {
  await openCheck(page, factory.url, "行末の空白");
  await expect(results(page).first()).toContainText("タスクを追加した");
  const before = await listItems(factory.url);

  await action(page, "今すぐ点検").press("Enter");

  await expect(results(page).first()).toContainText("問題なし", {
    timeout: CONFIG_READ_MS,
  });
  await expect(action(page, "今すぐ点検")).toBeEnabled();
  expect(await listItems(factory.url)).toHaveLength(before.length);
});

test("a check whose item is not finished tells why it does not run at once", async ({
  factory,
  page,
}) => {
  await openCheck(page, factory.url, "依存の脆弱性");
  const before = await listItems(factory.url);

  await action(page, "今すぐ点検").press("Enter");

  await expect(
    toastWith(page, "前回追加したタスクが終了していないので、点検できません。"),
  ).toBeVisible();
  expect(await listItems(factory.url)).toHaveLength(before.length);
});

test("the results lead to the item that a round added, until the item is deleted", async ({
  factory,
  page,
}) => {
  await openCheck(page, factory.url, "依存の脆弱性");
  // 結果の日時は、テストを流した日から決まる。今の年でない日時には、年が付く。
  await expect(results(page)).toHaveText([
    /^タスクを追加した AFK-\d+(?:\d{4}年)?\d+月/,
    /^問題なし/,
    /^実行できなかった（setup に失敗）/,
    /^問題なし/,
  ]);
  // Chromium は、印を消した一覧も一覧と数えるので、WebKit のための role を、属性で確かめる。
  await expect(
    page.getByRole("region", { name: "最近の結果" }).locator("ol"),
  ).toHaveAttribute("role", "list");

  const link = results(page).getByRole("link", { name: /^タスク AFK-\d+$/ });
  await link.press("Enter");
  await expect(page).toHaveURL(/\/items\/[^/]+$/);
  // 題は、点検の名前を含む。点検の画面が消えたことではなく、タスクの画面が出たことを確かめる。
  await expect(
    heading(page, "点検「依存の脆弱性」が見つけた問題を直す"),
  ).toBeVisible();
  const id = new URL(page.url()).pathname.replace("/items/", "");
  // 戻ると、移る前のリンクから続けられる。
  await page.goBack();
  await expect(link).toBeFocused();

  await deleteItem(factory.url, id);
  await openCheck(page, factory.url, "依存の脆弱性");
  await expect(results(page).first()).toHaveText(
    /^タスクを追加した(?:\d{4}年)?\d+月/,
  );
  await expect(link).toHaveCount(0);
});

test("a command that changed waits until the user approves the new one", async ({
  factory,
  page,
}) => {
  await openCheck(page, factory.url, "決済の API との契約");
  const notice = page.getByRole("region", {
    name: "コマンドが変わったので、承認するまで実行されません",
  });
  await expect(
    notice.getByRole("group", { name: "前回承認したコマンド" }),
  ).toHaveText("−bun run contract --provider payments");
  await expect(
    notice.getByRole("group", { name: "新しいコマンド" }),
  ).toHaveText("+bun run contract --provider payments --strict");
  // 承認すると従う設定も、同じ画面で見える。
  await expect(fact(page, "頻度")).toHaveText("毎月31日 7:30");
  await expect(fact(page, "GitHub")).toHaveText("認証情報を渡す");
  await expect(action(page, "今すぐ点検")).toHaveCount(0);

  await action(page, "新しいコマンドを承認").press("Enter");

  await expect(notice).toHaveCount(0, { timeout: CONFIG_READ_MS });
  await expect(page.getByText("予定", { exact: true })).toBeVisible();
  await expect(action(page, "今すぐ点検")).toBeVisible();
  await expect(heading(page, "決済の API との契約")).toBeFocused();
});

test("characters that cannot be seen are shown wherever a command is approved", async ({
  factory,
  page,
}) => {
  // 前と今の違いを、幅のない文字だけにする。
  await rewriteList(page, (items) =>
    items.map((item) =>
      item.registration === null || item.setting === null
        ? item
        : {
            ...item,
            registration: { ...item.registration, run: "bun\u{200b} audit" },
            setting: { ...item.setting, approvedCommand: "bun audit" },
          },
    ),
  );
  await openCheck(page, factory.url, "決済の API との契約");

  await expect(
    page.getByRole("group", { name: "前回承認したコマンド" }),
  ).toHaveText("−bun audit");
  await expect(page.getByRole("group", { name: "新しいコマンド" })).toHaveText(
    "+bun見えない文字 U+200B audit",
  );
  await expect(
    page.getByRole("region", { name: "実行するコマンド" }),
  ).toHaveText("bun見えない文字 U+200B audit");

  const note = "見えない文字を符号で表示しています。";
  await expect(page.getByText(note)).toBeVisible();

  await openCheck(page, factory.url, "依存の脆弱性");
  await action(page, "設定").click();
  const dialog = page.getByRole("dialog", { name: "点検の設定" });
  // 有効な点検は、閉じるだけでは実行され続けるので、無効にするよう勧める。
  await expect(dialog.getByText(note)).toContainText("点検を無効にして");
  await expect(
    dialog.getByRole("region", { name: "実行するコマンド" }),
  ).toHaveText("bun見えない文字 U+200B audit");
});

test("a refused save keeps the dialog and what was typed, and tells why", async ({
  factory,
  page,
}) => {
  await openCheck(page, factory.url, "依存の脆弱性");
  await action(page, "設定").click();
  const dialog = page.getByRole("dialog", { name: "点検の設定" });
  await dialog.getByLabel("時刻").fill("07:30");

  // 設定ファイルが読めなくなり、点検は登録を失う。
  let saves = 0;
  await page.route(
    (url) => url.pathname === CHECKS_API,
    async (route) => {
      if (route.request().method() === "PUT") saves += 1;
      // 断るのは、設定の窓の保存だけ。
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

  await expect(dialog.getByRole("alert")).toContainText(
    "設定ファイルを読み取れないので、保存できません。",
  );
  await expect(dialog.getByLabel("時刻")).toHaveValue("07:30");
  await expect(dialog.getByText("bun audit")).toBeVisible();

  // 開いたボタンがもうないので、フォーカスは見出しへ移る。
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(heading(page, "依存の脆弱性")).toBeFocused();

  // 設定ファイルを読めない間も、無効にできる。
  const disabled = page.waitForRequest(
    (request) =>
      request.method() === "PUT" &&
      new URL(request.url()).pathname === CHECKS_API,
  );
  await action(page, "無効にする").press("Enter");
  expect((await disabled).postDataJSON()).toMatchObject({
    enabled: false,
    command: "bun audit",
  });
});

test("removing a check that left the file goes back to the list", async ({
  factory,
  page,
}) => {
  await openCheck(page, factory.url, "古い画像の検査");
  await expect(
    page.getByRole("heading", { name: "設定ファイルにありません" }),
  ).toBeVisible();
  await action(page, "設定を削除").press("Enter");

  await expect(heading(page, "点検")).toBeFocused();
  await expect(
    toastWith(page, "「古い画像の検査」の設定を削除しました"),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^無効/ })).toHaveCount(0);
});

test("the files are read one product at a time, and a repository that appears is read after it", async ({
  factory,
  page,
}) => {
  await openList(page, factory.url);
  const refreshes: string[] = [];
  const first = Promise.withResolvers<void>();
  await page.route(
    (url) => url.pathname.endsWith("/scheduled-checks/refresh"),
    async (route) => {
      refreshes.push(new URL(route.request().url()).pathname);
      if (refreshes.length === 1) await first.promise;
      await route.fulfill({ status: 204 });
    },
  );
  await page.reload();
  await expect.poll(() => refreshes.length).toBe(1);
  const firstRefresh = `/api/products/${BLOG_ID}/scheduled-checks/refresh`;
  expect(refreshes).toEqual([firstRefresh]);

  // 読み直しの途中で、リポジトリが1つ増える。画面のデータは、周期で読み直される。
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
  // 前に読んだ行は、読み直しの間も見える。
  await expect(rowOf(page, "依存の脆弱性")).toBeVisible();
  await expect
    .poll(() => listed, { timeout: CONFIG_READ_MS })
    .toBeGreaterThan(0);
  expect(refreshes).toHaveLength(1);

  first.resolve();
  // 増えたリポジトリの分を、終わった後にもう1回読む。
  await expect
    .poll(() => refreshes.filter((path) => path === firstRefresh).length)
    .toBe(2);
});

test("a product whose files cannot be read tells why, and leaves the others alone", async ({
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
    page.getByText(/^「ブログ」の設定ファイルを読み直せませんでした。./),
  ).toBeVisible();
  await expect(
    page.getByText(/「ストア」の設定ファイルを読み直せませんでした/),
  ).toHaveCount(0);
  await expect(rowOf(page, "依存の脆弱性")).toBeVisible();
});

test("the sidebar and the command palette open the checks, and the palette offers the actions of one", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/proposals`, "提案");
  const link = page.getByRole("link", { name: "点検", exact: true });
  await link.click();
  await expect(heading(page, "点検")).toBeFocused();
  await expect(link).toHaveAttribute("aria-current", "page");

  await openScreen(page, `${factory.url}/proposals`, "提案");
  // テストのブラウザは、Windows の Chrome を名乗る。
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "検索と操作" });
  await palette.getByRole("combobox").fill("点検");
  // 同じ名前の、ドキュメントのページも候補に出る。
  await palette
    .getByRole("group", { name: "移動" })
    .getByRole("option", { name: "点検", exact: true })
    .click();
  await expect(page).toHaveURL(/\/scheduled-checks$/);

  await openCheck(page, factory.url, "依存の脆弱性");
  // 詳細でも、サイドバーの項目は選ばれている。
  await expect(link).toHaveAttribute("aria-current", "page");
  await expect(action(page, "今すぐ点検")).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(
    page.getByRole("group", { name: "この点検" }).getByRole("option"),
  ).toHaveText(["今すぐ点検", "設定", "無効にする"]);
});

test("a notification opens the page of its check, and a check that is gone is not found", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/proposals`, "提案");
  // 通知の Service Worker と同じく、アプリの中の移動で開く。
  await page.evaluate((path) => {
    history.pushState(null, "", path);
    dispatchEvent(new PopStateEvent("popstate"));
  }, storePath("決済の API との契約"));
  await expect(heading(page, "決済の API との契約")).toBeFocused();

  await openScreen(
    page,
    `${factory.url}${storePath("もうない点検")}`,
    "ページが見つかりません",
  );

  // 前の版の通知が指していた URL も、一覧を開く。
  await openScreen(
    page,
    `${factory.url}/scheduled-checks?product=${PRODUCT_ID}&repository=acme%2Fstore-web&name=%22audit%22`,
    "点検",
  );
});

test("the list below glides when the last row of a section leaves", async ({
  factory,
  page,
}) => {
  await page.clock.install();
  // 「要対応」を1件だけにし、後から「予定」へ移す。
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
  const attention = section(page, "要対応");
  await expect(attention).toBeVisible();

  const leaving = await recordTops(
    page.getByRole("heading", { name: /^予定/ }),
  );
  approved = true;
  await leaving.playUntil(() => isGone(attention));
  expectGlide(await leaving.stop());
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
  const skipRefresh = () =>
    page.route(
      (url) => url.pathname.endsWith("/scheduled-checks/refresh"),
      (route) => route.fulfill({ status: 204 }),
    );
  await skipRefresh();
  await rewriteList(page, () => []);
  await openScreen(page, `${factory.url}/scheduled-checks`, "点検");
  const none = page.getByText("点検はまだありません");
  await expect(none).toBeVisible();

  // まだ読んでいないリポジトリがある間は、ないとは言わない。
  // 5秒ごとの読み直しを答えている途中なら、終わるのを待つ。
  await page.unrouteAll({ behavior: "wait" });
  await skipRefresh();
  await rewriteList(page, (items) => items.filter(({ name }) => name === null));
  await page.reload();
  const register = page.getByRole("link", { name: "点検の登録方法を見る" });
  await expect(register).toBeVisible();
  await expect(none).toHaveCount(0);

  await register.click();
  await expect(page).toHaveURL(/\/docs\/scheduled-checks$/);
});

test("deleting a product tells its name and that its checks were disabled", async ({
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
    .press("Enter");

  // 知らせは、点検の読み出し、削除、一覧への移動、全体の読み直しを順に終えてから出る。混んだ CI では、合わせて既定の5秒を超える。
  const toast = toastWith(page, "点検は無効になりました。");
  await expect(toast).toBeVisible({ timeout: 15_000 });
  await expect(toast).toContainText("「ストア」を削除しました");
  expect(await cutTexts(toast)).toEqual([]);
});

test("a long name fits a narrow page, and does not hide what a toast tells", async ({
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
  await rewriteList(page, (items) =>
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
      })),
  );
  await page.route(
    (url) =>
      url.pathname.startsWith(`/api/products/${PRODUCT_ID}/repositories/`),
    (route) => route.fulfill({ status: 204 }),
  );
  const path = scheduledCheckPath({
    productId: PRODUCT_ID,
    repository: fullName,
    name,
  });
  await page.setViewportSize({ width: 320, height: 700 });
  await openScreen(page, `${factory.url}${path}`, name);
  const buttons = page
    .getByRole("region", { name: "この点検の操作" })
    .getByRole("button");
  await expect(buttons).toHaveCount(3, { timeout: CONFIG_READ_MS });
  // どの操作も、画面の中に収まる。
  const { x } = (await buttons.first().boundingBox()) ?? { x: -1 };
  expect(x).toBeGreaterThanOrEqual(0);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);

  await page.setViewportSize({ width: 1280, height: 720 });
  await openScreen(
    page,
    `${factory.url}/products/${PRODUCT_ID}/settings`,
    /ストア/,
  );
  await page.getByRole("button", { name: `${fullName} の操作` }).click();
  await page.getByRole("menuitem", { name: /外す/ }).click();
  const removed = toastWith(page, "点検の設定も削除されました。");
  await expect(removed).toBeVisible();
  // 名前は2行で切ってよいが、設定が消えたことは隠さない。
  expect((await cutTexts(removed)).join("")).not.toMatch(/設定|削除されました/);
});
