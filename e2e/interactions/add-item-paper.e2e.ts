/**
 * スマホでない幅の、タスクの追加と編集の窓を確かめる。題と説明を枠なしで書き、ほかの欄は、下に並ぶ札の隣で選ぶ。
 *
 * 追加も編集も送らない。サーバーの状態を変えないので、共有のサーバーで流せる。
 * 決まりの SSOT は docs/ui/principles.md の「タスクの入力の窓」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Locator, Page } from "@playwright/test";

import { chooseFiles, pngFile } from "./image-input";
import { openScreen } from "./screen";

const LONG = Array.from({ length: 60 }, (_, line) => `${line + 1}行目。`).join(
  "\n",
);

async function openPaper(page: Page): Promise<Locator> {
  await openScreen(page, "/", "タスク");
  await page.getByRole("button", { name: "タスクを追加" }).press("Enter");
  const paper = page.getByRole("dialog", { name: "タスクを追加" });
  await expect(titleOf(paper)).toBeFocused();
  return paper;
}

const titleOf = (paper: Locator) =>
  paper.getByRole("textbox", { name: "タイトル" });
const descriptionOf = (paper: Locator) =>
  paper.getByRole("textbox", { name: "説明" });
const previewTab = (paper: Locator) =>
  paper.getByRole("tab", { name: "プレビュー" });

// 開く動きに左右されない、窓の中での位置。
function topInWindow(inner: Locator): Promise<number> {
  return inner.evaluate((element) => {
    const box = element.closest('[role="dialog"]');
    return Math.round(
      element.getBoundingClientRect().top -
        (box?.getBoundingClientRect().top ?? Number.NaN),
    );
  });
}

test("the description starts empty, and Enter in the title moves on to it", async ({
  page,
}) => {
  const paper = await openPaper(page);

  await page.keyboard.type("検索を速くする");
  await page.keyboard.press("Enter");

  await expect(titleOf(paper)).toHaveValue("検索を速くする");
  await expect(descriptionOf(paper)).toHaveValue("");
  await expect(descriptionOf(paper)).toBeFocused();
});

test("the title and the chips stay in place while a long description scrolls", async ({
  page,
}) => {
  const paper = await openPaper(page);
  await titleOf(paper).fill("検索を速くする");
  await descriptionOf(paper).fill(LONG);
  await page.keyboard.press("Control+End");
  await page.keyboard.type("最後の行。");

  await expect(titleOf(paper)).toBeInViewport({ ratio: 1 });
  await expect(paper.getByRole("button", { name: /^種別/ })).toBeInViewport({
    ratio: 1,
  });
  // 書いている行は、札の上の、地の色へ溶かす所(16px)に掛からない。
  const [end, chips] = await paper.evaluate((element) => {
    const text = element.querySelector('textarea[aria-label="説明"]');
    const list = element.querySelector('ul[aria-label="タスクの項目"]');
    return [
      text?.getBoundingClientRect().bottom ?? Number.NaN,
      list?.parentElement?.getBoundingClientRect().top ?? Number.NaN,
    ];
  });
  expect(end).toBeLessThanOrEqual((chips ?? 0) - 16);
});

test("the preview swaps in place, and the switch shows only when there is something to see", async ({
  page,
}) => {
  const paper = await openPaper(page);
  await expect(previewTab(paper)).toHaveCount(0);
  await titleOf(paper).fill("検索を速くする");
  const before = await topInWindow(titleOf(paper));
  await descriptionOf(paper).fill("## 背景\n\n**経理**が使います。");
  await expect(previewTab(paper)).toBeVisible();
  expect(await topInWindow(titleOf(paper))).toBe(before);

  await previewTab(paper).click();

  await expect(paper.getByRole("heading", { name: "背景" })).toBeVisible();
  await expect(paper.getByText("経理が使います。")).toBeVisible();
  // 隠れている間の入力欄は、読み上げにも出ない。
  expect(
    await descriptionOf(paper).evaluate((text) => text.closest("[inert]")),
  ).not.toBeNull();
  await paper.getByRole("tab", { name: "書く" }).click();
  await expect(descriptionOf(paper)).toHaveValue(
    "## 背景\n\n**経理**が使います。",
  );
});

test("the shortcut goes to the preview and back to where the text was", async ({
  page,
}) => {
  const paper = await openPaper(page);
  await page.keyboard.press("Control+Shift+P");
  await expect(titleOf(paper)).toBeFocused();
  await descriptionOf(paper).fill(LONG);
  const scrolled = () =>
    descriptionOf(paper).evaluate(
      (text) => text.parentElement?.parentElement?.scrollTop,
    );
  const before = await scrolled();
  expect(before).toBeGreaterThan(0);

  await page.keyboard.press("Control+Shift+P");
  await expect(previewTab(paper)).toBeFocused();
  await expect(paper.getByRole("tabpanel", { name: "プレビュー" })).toHaveText(
    /^1行目。/,
  );
  await page.keyboard.press("Control+Shift+P");

  await expect(descriptionOf(paper)).toBeFocused();
  // カーソルを見える所へ運ぶ分の、1px のずれは許す。
  expect(Math.abs(((await scrolled()) ?? 0) - (before ?? 0))).toBeLessThan(3);
});

test("the headings take in what is already written, and the button goes away", async ({
  page,
}) => {
  const paper = await openPaper(page);
  await descriptionOf(paper).fill("経理が、手で写しているため。");
  const headings = paper.getByRole("button", { name: "見出しを入れる" });

  await headings.press("Enter");

  await expect(descriptionOf(paper)).toHaveValue(
    /^## 目的\n経理が、手で写しているため。\n\n## 受け入れ条件\n/,
  );
  await expect(descriptionOf(paper)).toBeFocused();
  await expect(headings).toBeHidden();
});

test("a menu starts at what is chosen, and gives the focus back to its chip", async ({
  page,
}) => {
  const paper = await openPaper(page);
  const kind = paper.getByRole("button", { name: /^種別/ });
  await kind.press("Enter");
  const option = (name: string) => page.getByRole("menuitemradio", { name });
  await expect(option("機能")).toBeFocused();
  await expect(option("機能")).toBeChecked();

  await page.keyboard.press("ArrowDown");
  await expect(option("不具合")).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(option("機能")).toBeHidden();
  await expect(kind).toHaveAccessibleName("種別: 不具合");
  await expect(kind).toBeFocused();

  // Esc は、メニューだけを閉じる。
  await kind.press("Enter");
  await expect(option("不具合")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(option("不具合")).toBeHidden();
  await expect(paper).toBeVisible();
  await expect(kind).toBeFocused();
});

test("another chip opens with one press while a menu is open", async ({
  page,
}) => {
  const paper = await openPaper(page);
  await paper.getByRole("button", { name: /^種別/ }).click();
  await expect(
    page.getByRole("menuitemradio", { name: "不具合" }),
  ).toBeVisible();

  await paper.getByRole("button", { name: /^流れ/ }).click();

  await expect(
    page.getByRole("menuitemcheckbox", { name: /^要件を決める/ }),
  ).toBeVisible();
  await expect(page.getByRole("menuitemradio")).toHaveCount(0);
});

test("the save shortcut in a menu only picks, so nothing is sent with the old value", async ({
  page,
}) => {
  const paper = await openPaper(page);
  let sent = 0;
  page.on("request", (request) => {
    if (request.method() === "POST") sent += 1;
  });
  await titleOf(paper).fill("検索を速くする");
  const kind = paper.getByRole("button", { name: /^種別/ });
  await kind.press("Enter");
  await page.getByRole("menuitemradio", { name: "改善" }).focus();

  await page.keyboard.press("Control+Enter");

  await expect(kind).toHaveAccessibleName("種別: 改善");
  await expect(paper).toBeVisible();
  expect(sent).toBe(0);
});

test("the factory chooses the flow until a document is picked", async ({
  page,
}) => {
  const paper = await openPaper(page);
  const flow = paper.getByRole("button", { name: /^流れ/ });
  await expect(flow).toHaveText("おまかせ");
  await flow.press("Enter");
  const box = (name: RegExp) => page.getByRole("menuitemcheckbox", { name });
  const factory = box(/^ファクトリーに任せる/);
  const requirements = box(/^要件を決める/);
  await expect(factory).toBeChecked();
  await expect(factory).toContainText("着手の前に選びます");

  // 続けて選べるよう、選んでも閉じない。
  await requirements.press("Space");
  await expect(requirements).toBeChecked();
  await expect(factory).not.toBeChecked();

  // 入れ直すと、選びは空で見え、切ると、切る前の選びに戻る。
  await factory.press("Space");
  await expect(requirements).not.toBeChecked();
  await factory.press("Space");
  await expect(requirements).toBeChecked();
  await box(/^設計を書く/).press("Space");
  await page.keyboard.press("Escape");
  await expect(flow).toHaveText("要件、設計");
});

test("an investigation has no flow to choose, and a defect takes its cause", async ({
  page,
}) => {
  const paper = await openPaper(page);
  const kind = paper.getByRole("button", { name: /^種別/ });
  const cause = paper.getByRole("button", { name: /^原因のタスク/ });
  await kind.press("Enter");
  await page.getByRole("menuitemradio", { name: "調査" }).press("Enter");
  await expect(paper.getByRole("button", { name: /^流れ/ })).toBeHidden();
  await expect(cause).toBeHidden();
  await kind.press("Enter");
  await page.getByRole("menuitemradio", { name: "不具合" }).press("Enter");

  await cause.press("Enter");
  const panel = page.getByRole("dialog", { name: "原因のタスクを選ぶ" });
  await panel.getByRole("combobox").fill("検索の結果に、在庫の有無を出す");
  await expect(panel.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");

  await expect(panel).toBeHidden();
  await expect(cause).toHaveAccessibleName(
    /^原因のタスク: AFK-\d+ 検索の結果に、在庫の有無を出す$/,
  );
  await expect(cause).toBeFocused();
});

test("a long list in a panel scrolls with the wheel", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 520 });
  const paper = await openPaper(page);
  await paper.getByRole("button", { name: /^種別/ }).press("Enter");
  await page.getByRole("menuitemradio", { name: "不具合" }).press("Enter");
  await paper.getByRole("button", { name: /^原因のタスク/ }).click();
  const list = page.getByRole("listbox", { name: "原因のタスクの候補" });
  await expect(list.getByRole("option").nth(5)).toBeAttached();

  await list.hover();
  await page.mouse.wheel(0, 200);

  await expect
    .poll(() => list.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
});

test("the window keeps its height whatever is written or attached", async ({
  page,
}) => {
  const paper = await openPaper(page);
  const height = () => paper.evaluate((element) => element.clientHeight);
  const before = await height();

  await descriptionOf(paper).fill(LONG);
  expect(await height()).toBe(before);
  await chooseFiles(page, [pngFile("a.png")]);
  await expect(paper.getByRole("img", { name: "画像1" })).toBeInViewport({
    ratio: 1,
  });
  expect(await height()).toBe(before);
});

test.describe("editing", () => {
  test("shows what is saved, and says why the product cannot be changed", async ({
    page,
  }) => {
    await openScreen(page, showcasePath("/items/:review"), /./);
    const heading = await page.getByRole("heading", { level: 1 }).textContent();
    await page.getByRole("button", { name: "編集" }).press("Enter");
    const paper = page.getByRole("dialog", { name: "タスクを編集" });
    await expect(titleOf(paper)).toHaveValue(heading ?? "");
    await expect(
      paper.getByRole("button", { name: "見出しを入れる" }),
    ).toHaveCount(0);

    await paper.getByRole("button", { name: /^プロダクト: / }).press("Enter");

    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitemradio").first()).toBeDisabled();
    await expect(menu).toHaveAccessibleDescription(/変えられません/);
  });
});
