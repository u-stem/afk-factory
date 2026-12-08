/**
 * 撮る前に、ページで行う決まった操作(`scenarios.ts` の `Opener`)。
 *
 * ダイアログを開く、選択欄で値を選ぶ、承認を送る。操作は名前で選ぶ閉じた一覧だけで、任意の操作は書けない。
 * 押すときは、`Bun.WebView` の押下(信頼できる入力)を使う。ページの `click()` を呼ぶと、Radix の選択欄が受け付けないため。
 * ダイアログの入力は、閉じる前の下書きとして localStorage に残りうるので、撮った後に消す(`clearDrafts`)。
 */

import { z } from "zod";

import { releaseSlot, waitUntilInReview } from "./flow";
import type { Opener, SeededIds } from "./scenarios";

// ダイアログが開き、CSS と Web Animations の動きが終わるまで待つ。時間内に開かなければ false。
const WAIT_FOR_DIALOG = `Promise.race([
  new Promise((resolve) => setTimeout(() => resolve(false), 10000)),
  new Promise((resolve) => {
    const check = () =>
      document.querySelector('[role="dialog"]') ? resolve(true) : requestAnimationFrame(check);
    check();
  }).then(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  ).then(() => true),
])`;

// motion の JS で動く動き(ダイアログの出入り、選択の地の滑り)は Web Animations に出ないので、固定の時間も待つ。
const MOTION_SETTLE_MS = 1000;

const pointSchema = z.object({ x: z.number(), y: z.number() });

// 条件に合う、見えている最初の要素の中心を JSON で返す。なければ null。
function centerOf(selector: string, text: string | undefined): string {
  return `(() => {
    const found = [...document.querySelectorAll(${JSON.stringify(selector)})].find((element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0 &&
        (${JSON.stringify(text ?? null)} === null || (element.textContent ?? "").includes(${JSON.stringify(text ?? "")}));
    });
    if (!found) return null;
    const box = found.getBoundingClientRect();
    return JSON.stringify({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  })()`;
}

// 文字を含む要素を、画面の座標で押す。
async function clickWithText(
  view: Bun.WebView,
  selector: string,
  text: string | undefined,
): Promise<void> {
  const json = await view.evaluate(centerOf(selector, text));
  if (typeof json !== "string") {
    throw new Error(`No visible ${selector} with the text ${text ?? "(any)"}`);
  }
  const { x, y } = pointSchema.parse(JSON.parse(json));
  await view.click(Math.round(x), Math.round(y));
}

async function waitForDialog(view: Bun.WebView): Promise<void> {
  if ((await view.evaluate(WAIT_FOR_DIALOG)) !== true) {
    throw new Error("The dialog did not open");
  }
  await Bun.sleep(MOTION_SETTLE_MS);
}

// 追加のダイアログを開き、リポジトリを選ぶ。プロダクトは、プロダクトのページから開くので、選んである。
async function openAddDialog(
  view: Bun.WebView,
  repository: string,
): Promise<void> {
  await clickWithText(view, "button", "項目を追加");
  await waitForDialog(view);
  // 追加のダイアログの選択欄は、上から プロダクト、リポジトリ の順。
  const json = await view.evaluate(`(() => {
    const triggers = document.querySelectorAll('[role="dialog"] [role="combobox"]');
    const box = triggers[1]?.getBoundingClientRect();
    return box ? JSON.stringify({ x: box.x + box.width / 2, y: box.y + box.height / 2 }) : null;
  })()`);
  if (typeof json !== "string") throw new Error("No repository select");
  const { x, y } = pointSchema.parse(JSON.parse(json));
  await view.click(Math.round(x), Math.round(y));
  await Bun.sleep(MOTION_SETTLE_MS / 2);
  await clickWithText(view, '[role="option"]', repository);
  await Bun.sleep(MOTION_SETTLE_MS);
}

// フォーカスが「キャンセル」にあることを確かめる。
async function assertCancelFocused(view: Bun.WebView): Promise<void> {
  const focused = await view.evaluate(
    `document.activeElement?.textContent?.trim() ?? ""`,
  );
  if (focused !== "キャンセル") {
    throw new Error(
      `The approval dialog should focus "キャンセル", but the focus is on: ${String(focused)}`,
    );
  }
}

// 承認のダイアログを開き、初めのフォーカスが「キャンセル」にあることを確かめる。
// 画像にはフォーカスの輪が出ない。ポインターで開いた後の、プログラムによるフォーカスには、輪が出ないため。位置は、ここで確かめる。
async function openApprovalDialog(view: Bun.WebView): Promise<void> {
  await view.click("[data-setup-approve]");
  await waitForDialog(view);
  await assertCancelFocused(view);
}

/**
 * 撮る前の操作を行う。
 *
 * 承認を送る操作(`approve-setup-submit`)は、承認のダイアログを送り、項目が確認待ちになるまで待つ。
 * 先に、枠を取っている進行中の項目を一時停止にする。枠が空かないと、一時停止の実行は再開できないため。
 *
 * @param view 撮るページ。
 * @param opener 行う操作。
 * @param context サーバーの URL と、見本の ID。
 * @throws 要素が見つからないとき、ダイアログが開かないとき、フォーカスが合わないとき、確認待ちにならないとき。
 */
export async function performOpener(
  view: Bun.WebView,
  opener: Opener,
  context: { readonly baseUrl: string; readonly ids: SeededIds },
): Promise<void> {
  switch (opener) {
    case "add-config-missing":
      await openAddDialog(view, "acme/store-docs");
      return;
    case "add-setup-in-progress":
      await openAddDialog(view, "acme/store-site");
      return;
    case "approve-setup":
      await openApprovalDialog(view);
      return;
    case "approve-setup-submit":
      await releaseSlot(context.baseUrl, context.ids.runningItem);
      await openApprovalDialog(view);
      await clickWithText(view, '[role="dialog"] button', "流して確かめる");
      await waitUntilInReview(context.baseUrl, context.ids.setupItem);
      return;
  }
}

/**
 * ダイアログの入力が残した下書きを、ブラウザの保存から消す。
 *
 * キーは、追加のダイアログ(`use-add-work-item-form.ts` の `DRAFT_STORAGE_KEY`)と、承認のダイアログ(`approval-form.ts` の `DRAFT_KEY`)の頭である。
 * 次の撮影に、入力が戻らないようにする。
 */
export const CLEAR_DRAFTS = `(() => {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith("work-item-draft") || key.startsWith("preparation-approval-draft")) {
      localStorage.removeItem(key);
    }
  }
  return true;
})()`;
