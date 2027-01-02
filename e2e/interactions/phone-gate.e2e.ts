/**
 * スマホの幅の「要件の確認」「設計の確認」で、読む高さを残しながら、どこからでも決められることを確かめる。
 *
 * 読んでいる間は、下に浮かぶ「承認・やり直し」だけを置く。押すと、決める前に読む文と操作が、下から出る面に開く。
 * 最後まで読むと、節の終わりにある文と操作に替わる。
 * サーバーの状態は変えないので、承認の要求は、届く前に答える。
 * 決まりの SSOT は docs/ui/detail.md の「スマホの幅で決める操作」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Locator, Page } from "@playwright/test";

import { ACTION_ARRIVAL_GUARD_MS } from "@/client/features/work-items/lib/item-actions";

import { flow, openScreen } from "./screen";

test.use({ viewport: { width: 390, height: 844 } });

const DESIGN_GATE = "/items/:design-gate/runs";
const APPROVAL_API = /\/design-approval$/;
const RUNS_API = /\/api\/work-items\/[^/]+\/runs(\?.*)?$/;

const actions = (page: Page) =>
  page.getByRole("region", { name: "このタスクの操作" });
const decide = (page: Page) =>
  actions(page).getByRole("button", { name: "承認・やり直し" });
const facts = (page: Page) =>
  actions(page).getByRole("button", { name: "項目を見る" });
const sheet = (page: Page) => page.getByRole("dialog", { name: "設計の確認" });
/** 節の終わりの、決める前に読む文と操作。 */
const end = (page: Page) => page.locator("[data-decision-bar]");
const approveAtEnd = (page: Page) =>
  end(page).getByRole("button", { name: "この設計で進める" });

/** ボタンを押し、面の中の操作が、押下を受け付けるようになるまで待つ。 */
async function openSheet(page: Page): Promise<void> {
  await decide(page).click();
  await expect(sheet(page)).toBeVisible();
  await page.waitForTimeout(ACTION_ARRIVAL_GUARD_MS);
}

/** 実行の応答のうち、ここで書き替えるもの。 */
type GateRun = {
  resumeRequested: boolean;
  requirementsRedoDigestAtDesign: string | null;
  readonly design: { digest: string; redoable: boolean };
};

/** 読むたびに、確認を待つ実行を書き替える。画面は、しばらくすると、ひとりでに読み直す。 */
const rewriteGate = (page: Page, rewrite: (run: GateRun) => void) =>
  page.route(RUNS_API, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    rewrite(body.items[0]);
    await route.fulfill({ response, json: body });
  });

/** 承認の要求に代わりに答え、送られた指紋を、送られた順に覚える。 */
async function countApprovals(page: Page): Promise<readonly unknown[]> {
  const sent: unknown[] = [];
  await page.route(APPROVAL_API, async (route) => {
    sent.push(route.request().postDataJSON().digest);
    await route.fulfill({ json: {} });
  });
  return sent;
}

/** 節の終わりの操作が、窓の中ほどに来る所まで流す。 */
const readToTheEnd = (page: Page) =>
  approveAtEnd(page).evaluate((button) =>
    window.scrollBy({
      top: button.getBoundingClientRect().bottom - window.innerHeight / 2,
      behavior: "instant",
    }),
  );

const boxOf = async (target: Locator) => {
  const box = await target.boundingBox();
  if (box === null) throw new Error("The element has no box");
  return box;
};

for (const [template, title, approve] of [
  ["/items/:requirements-gate/runs", "要件の確認", "この要件で進める"],
  [DESIGN_GATE, "設計の確認", "この設計で進める"],
  ["/items/:combined-gate/runs", "要件と設計の確認", "この設計で進める"],
  ["/items/:split-gate/runs", "設計の確認", "分けて進める"],
] as const) {
  test(`${template} keeps one button over the document, and it opens everything to decide with`, async ({
    page,
  }) => {
    await openScreen(page, showcasePath(template), /./);

    await expect(actions(page).getByRole("button")).toHaveText([
      "",
      "承認・やり直し",
    ]);
    await expect(
      end(page).getByRole("button", { name: approve }),
    ).not.toBeInViewport();
    const atEnd = {
      notes: await end(page).locator("p").allInnerTexts(),
      buttons: await end(page).getByRole("button").allInnerTexts(),
    };
    expect(atEnd.notes).not.toHaveLength(0);

    await decide(page).click();

    const opened = page.getByRole("dialog", { name: title, exact: true });
    await expect(opened).toBeFocused();
    for (const note of atEnd.notes) {
      await expect(opened.getByText(note, { exact: true })).toBeVisible();
    }
    // 先頭は、面の「閉じる」である。
    await expect(opened.getByRole("button")).toHaveText(["", ...atEnd.buttons]);
  });
}

test("the button gives way to the actions at the end of the document, and comes back above it", async ({
  page,
}) => {
  await openScreen(page, showcasePath(DESIGN_GATE), /./);
  await expect(decide(page)).toBeVisible();

  await readToTheEnd(page);

  await expect(decide(page)).toHaveCount(0);
  await expect(approveAtEnd(page)).toBeInViewport({ ratio: 1 });
  await expect(facts(page)).toBeVisible();

  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await expect(decide(page)).toBeVisible();
});

test("reading to the end leaves the focus alone, unless the button that goes away has it", async ({
  page,
}) => {
  await openScreen(page, showcasePath(DESIGN_GATE), /./);
  await expect(decide(page)).toBeVisible();
  await readToTheEnd(page);
  await expect(decide(page)).toHaveCount(0);
  await page.waitForTimeout(100);
  await expect(page.locator("body")).toBeFocused();

  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await decide(page).focus();
  await readToTheEnd(page);

  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});

test("the button stays away while the attempts below the document are read", async ({
  page,
}) => {
  await openScreen(page, showcasePath(DESIGN_GATE), /./);
  await expect(decide(page)).toBeVisible();

  await page.evaluate(() =>
    window.scrollTo({
      top: document.documentElement.scrollHeight,
      behavior: "instant",
    }),
  );

  await expect(decide(page)).toHaveCount(0);
});

// 320px は、対応するいちばん狭い幅。375px は、幅の狭い iPhone。
for (const width of [320, 375, 390]) {
  test(`the button comes down beside the small bar at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openScreen(page, showcasePath(DESIGN_GATE), /./);
    const bar = page.getByRole("navigation", { name: "メイン" });

    await flow(page, 300);
    await expect(bar.getByRole("link")).toHaveText(["タスク"]);

    const list = bar.getByRole("list");
    const ask = page.getByRole("button", { name: "アシスタントに聞く" });
    const middleOf = async (target: Locator) => {
      const box = await boxOf(target);
      return box.y + box.height / 2;
    };
    await expect
      .poll(async () => (await middleOf(decide(page))) - (await middleOf(list)))
      .toBeCloseTo(0, 0);
    const button = await boxOf(decide(page));
    const barBox = await boxOf(list);
    expect(button.x).toBeGreaterThanOrEqual(barBox.x + barBox.width);
    expect(button.x + button.width).toBeLessThanOrEqual((await boxOf(ask)).x);
    // 24rem(384px)に満たない幅では、「i」は並ばないので、隠れる。
    await expect(facts(page)).toBeVisible({ visible: width >= 384 });
  });
}

for (const [template, redo, title] of [
  [DESIGN_GATE, "設計をやり直す", "設計をやり直す"],
  [DESIGN_GATE, "要件からやり直す", "要件をやり直す"],
  ["/items/:design-redone/runs", "モックアップを直す", "モックアップを直す"],
] as const) {
  test(`"${redo}" closes the sheet first, and its dialog gives the focus back to the button`, async ({
    page,
  }) => {
    await openScreen(page, showcasePath(template), /./);
    await openSheet(page);

    await sheet(page).getByRole("button", { name: redo }).click();

    const dialog = page.getByRole("dialog", { name: title });
    await expect(dialog).toBeVisible();
    await expect(sheet(page)).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(decide(page)).toBeFocused();
  });
}

test("a tap on the approval that comes up under a hurried finger approves nothing", async ({
  page,
}) => {
  const sent = await countApprovals(page);
  await openScreen(page, showcasePath(DESIGN_GATE), /./);

  // 2度目の押下は、面が現れた最初のコマに、ページの中で起こす。外から押すと、間に合わないことがある。
  await decide(page).evaluate(async (button) => {
    if (button instanceof HTMLElement) button.click();
    for (;;) {
      await new Promise(requestAnimationFrame);
      const approval = [
        ...document.querySelectorAll("[data-sheet] button"),
      ].find((candidate) => candidate.textContent === "この設計で進める");
      if (approval === undefined) continue;
      approval.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
      );
      return;
    }
  });

  await page.waitForTimeout(ACTION_ARRIVAL_GUARD_MS);
  expect(sent).toHaveLength(0);
  await expect(sheet(page)).toBeVisible();
});

test("the sheet closes when the document it asks about is replaced", async ({
  page,
}) => {
  let digest: string | undefined;
  await rewriteGate(page, ({ design }) => {
    design.digest = digest ?? design.digest;
  });
  await openScreen(page, showcasePath(DESIGN_GATE), /./);
  await openSheet(page);

  digest = "e".repeat(64);

  await expect(sheet(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(decide(page)).toBeVisible();
});

test("the button promises no redo when there is none to ask for", async ({
  page,
}) => {
  await rewriteGate(page, (run) => {
    run.design.redoable = false;
    run.requirementsRedoDigestAtDesign = null;
  });
  await openScreen(page, showcasePath(DESIGN_GATE), /./);

  await expect(actions(page).getByRole("button")).toHaveText(["", "承認"]);
});

test("closing the sheet decides nothing and gives the focus back", async ({
  page,
}) => {
  await openScreen(page, showcasePath(DESIGN_GATE), /./);
  await decide(page).click();
  await expect(sheet(page)).toBeFocused();

  await page.keyboard.press("Escape");

  await expect(sheet(page)).toHaveCount(0);
  await expect(decide(page)).toBeFocused();
});

test("the sheet goes on working after the phone is turned sideways", async ({
  page,
}) => {
  await openScreen(page, showcasePath(DESIGN_GATE), /./);
  await openSheet(page);

  await page.setViewportSize({ width: 844, height: 390 });
  await sheet(page).getByRole("button", { name: "設計をやり直す" }).click();

  await expect(
    page.getByRole("dialog", { name: "設計をやり直す" }),
  ).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);
});

test("approving from the sheet is sent once, and the section and the button leave", async ({
  page,
}) => {
  const sent = await countApprovals(page);
  await rewriteGate(page, (run) => {
    run.resumeRequested = sent.length > 0;
  });
  await openScreen(page, showcasePath(DESIGN_GATE), /./);
  await openSheet(page);

  await sheet(page)
    .getByRole("button", { name: "この設計で進める" })
    .dblclick();

  await expect(sheet(page)).toHaveCount(0);
  await expect(end(page)).toHaveCount(0);
  await expect(decide(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  expect(sent).toHaveLength(1);
});

test.describe("when the approval does not reach the server", () => {
  test.use({
    allowedErrors: { patterns: [{ text: /ERR_FAILED/, url: APPROVAL_API }] },
  });

  test("the reason is told, and the button is there to try again", async ({
    page,
  }) => {
    await page.route(APPROVAL_API, (route) => route.abort());
    await openScreen(page, showcasePath(DESIGN_GATE), /./);
    await openSheet(page);

    await sheet(page).getByRole("button", { name: "この設計で進める" }).click();

    await expect(page.getByText(/接続できませんでした/)).toBeVisible();
    await expect(sheet(page)).toHaveCount(0);
    await expect(decide(page)).toBeFocused();
  });
});

test("a wide window keeps the actions at its bottom edge, without the button", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await openScreen(page, showcasePath(DESIGN_GATE), /./);

  await expect(approveAtEnd(page)).toBeInViewport({ ratio: 1 });
  await expect(
    page.getByRole("button", { name: "承認・やり直し" }),
  ).toHaveCount(0);
});
