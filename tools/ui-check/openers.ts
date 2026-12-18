/**
 * 撮る前に、ページで行う決まった操作(`scenarios.ts` の `Opener`)。
 *
 * ダイアログを開く、選択欄で値を選ぶ。操作は名前で選ぶ閉じた一覧だけで、任意の操作は書けない。
 * 押すときは、`Bun.WebView` の押下(信頼できる入力)を使う。ページの `click()` を呼ぶと、Radix の選択欄が受け付けないため。
 * ダイアログの入力は、閉じる前の下書きとして localStorage に残りうるので、撮った後に消す(`clearDrafts`)。
 */

import { z } from "zod";

import { READINESS_FAILED_TITLE } from "./readiness-fixtures";
import type { Opener } from "./scenarios";
import { settle as settleView } from "./settle";

// ダイアログ(入力のダイアログは `dialog`、確認のダイアログは `alertdialog`)が開き、CSS と Web Animations の動きが終わるまで待つ。時間内に開かなければ false。
const WAIT_FOR_DIALOG = `Promise.race([
  new Promise((resolve) => setTimeout(() => resolve(false), 10000)),
  new Promise((resolve) => {
    const check = () =>
      document.querySelector('[role="dialog"], [role="alertdialog"]') ? resolve(true) : requestAnimationFrame(check);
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
// 動きの始まりが遅れても越えられるよう、固定の時間は残す。その後に、画面が落ち着くまで待つ(`settle`)。
const MOTION_SETTLE_MS = 1000;

// 今行っている操作の間に、画面が落ち着かなかった待ちがあったか。`performOpener` が、操作の初めに戻し、終わりに返す。
let unsettled = false;

// 固定の時間を待ってから、画面が落ち着くまで待つ。マシンが忙しいと、固定の時間だけでは動きの途中の姿を撮るため。
async function settle(view: Bun.WebView, minMs: number): Promise<void> {
  if (!(await settleView(view, minMs))) unsettled = true;
}

const pointSchema = z.object({ x: z.number(), y: z.number() });

// 条件に合う、見えている最初の要素の中心を JSON で返す。なければ null。`exact` が真なら、文字が完全に一致する要素だけを探す。
function centerOf(
  selector: string,
  text: string | undefined,
  exact = false,
): string {
  return `(() => {
    const found = [...document.querySelectorAll(${JSON.stringify(selector)})].find((element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0 &&
        (${JSON.stringify(text ?? null)} === null ||
          ${exact ? `(element.textContent ?? "").trim() === ${JSON.stringify(text ?? "")}` : `(element.textContent ?? "").includes(${JSON.stringify(text ?? "")})`});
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
  exact = false,
): Promise<void> {
  const json = await view.evaluate(centerOf(selector, text, exact));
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
  await settle(view, MOTION_SETTLE_MS);
}

// 確かめの結果が出るまで待つ。結果の領域に、確かめている間の文以外が出たら終わる。時間内に出なければ false。
const WAIT_FOR_READINESS = `Promise.race([
  new Promise((resolve) => setTimeout(() => resolve(false), 30000)),
  new Promise((resolve) => {
    const check = () => {
      const text = document.querySelector('[role="dialog"] [data-slot="readiness-result"]')?.textContent ?? "";
      if (text !== "" && !text.includes("確かめています。")) resolve(true);
      else setTimeout(check, 100);
    };
    check();
  }),
])`;

// 確かめが答えなかったときの手がかり。押せていないのか(ボタンの状態と位置)、答えが出ないのか(結果の領域の文とエラーの文)を見分けるために集める。
const DESCRIBE_READINESS = `(() => {
  const dialog = document.querySelector('[role="dialog"]');
  const button = [...(dialog?.querySelectorAll("button") ?? [])].find((element) =>
    (element.textContent ?? "").includes("不足を確かめる") || (element.textContent ?? "").includes("確かめています"));
  const box = button?.getBoundingClientRect();
  return JSON.stringify({
    result: dialog?.querySelector('[data-slot="readiness-result"]')?.textContent ?? null,
    alerts: [...(dialog?.querySelectorAll('[role="alert"], [role="status"]') ?? [])].map((element) => element.textContent),
    button: button === undefined ? null : {
      text: button.textContent,
      busy: button.getAttribute("aria-busy"),
      disabled: button.getAttribute("aria-disabled"),
      rect: box === undefined ? null : [box.x, box.y, box.width, box.height].map(Math.round),
    },
    viewport: [innerWidth, innerHeight],
  });
})()`;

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
  await settle(view, MOTION_SETTLE_MS / 2);
  await clickWithText(view, '[role="option"]', repository);
  await settle(view, MOTION_SETTLE_MS);
}

// 追加のダイアログを、プロダクトが決まらないまま開く。プロダクトを選ばない一覧の画面から開く。
async function openPlainAddDialog(view: Bun.WebView): Promise<void> {
  await clickWithText(view, "button", "項目を追加");
  await waitForDialog(view);
}

// ダイアログの入力欄を押して、文字を打つ。
async function typeInDialog(
  view: Bun.WebView,
  selector: string,
  text: string,
): Promise<void> {
  await clickWithText(view, `[role="dialog"] ${selector}`, undefined);
  await view.type(text);
  await Bun.sleep(MOTION_SETTLE_MS / 4);
}

// 追加のダイアログのタイトルを打つ。
async function typeTitle(view: Bun.WebView, text: string): Promise<void> {
  await typeInDialog(view, "input[placeholder]", text);
}

// 説明の欄に、フォーカスを置き、文字の選びを決める。キー操作の全選択は、見本のブラウザで効かないので、欄の関数で決める。
const FOCUS_DESCRIPTION = (selection: "all" | "end") => `(() => {
  const area = document.querySelector('[role="dialog"] textarea');
  if (area === null) return false;
  area.focus({ preventScroll: true });
  ${selection === "all" ? "area.select();" : "area.setSelectionRange(area.value.length, area.value.length);"}
  return true;
})()`;

async function focusDescription(
  view: Bun.WebView,
  selection: "all" | "end",
): Promise<void> {
  if ((await view.evaluate(FOCUS_DESCRIPTION(selection))) !== true) {
    throw new Error("No description field in the dialog");
  }
}

// 追加のダイアログの説明を打つ。初めに入っている雛形は、全部選んで置き換える。
async function typeDescription(view: Bun.WebView, text: string): Promise<void> {
  await focusDescription(view, "all");
  await view.type(text);
  await Bun.sleep(MOTION_SETTLE_MS / 4);
}

// 追加のダイアログの説明の終わりに、文を足す。結果の近くの欄を触るので、ダイアログのスクロールの位置が動かない。
async function appendToDescription(
  view: Bun.WebView,
  text: string,
): Promise<void> {
  await focusDescription(view, "end");
  await view.type(text);
  await Bun.sleep(MOTION_SETTLE_MS / 4);
}

// 「不足を確かめる」を押し、結果が出て、動きが終わるまで待つ。
async function pressCheck(view: Bun.WebView): Promise<void> {
  await clickWithText(view, '[role="dialog"] button', "不足を確かめる");
  if ((await view.evaluate(WAIT_FOR_READINESS)) !== true) {
    const detail = await view.evaluate(DESCRIBE_READINESS);
    throw new Error(
      `The readiness check did not answer: ${typeof detail === "string" ? detail : "(no detail)"}`,
    );
  }
  await settle(view, MOTION_SETTLE_MS);
}

// 追加のダイアログの、種別を選ぶ。選んだ地が滑って移る動きと、説明のテンプレートが替わるのが終わるまで待つ。
async function chooseKind(view: Bun.WebView, label: string): Promise<void> {
  await clickWithText(view, '[role="dialog"] [role="radio"]', label);
  await settle(view, MOTION_SETTLE_MS);
}

// 追加と編集のダイアログの「流れ」の、チェックボックスを入れ替える。名前を押して入れ、人の承認の出入りが終わるまで待つ。
async function checkFlowChoices(
  view: Bun.WebView,
  labels: readonly string[],
): Promise<void> {
  for (const label of labels) {
    await clickWithText(view, '[role="dialog"] label', label);
  }
  await settle(view, MOTION_SETTLE_MS);
}

// 候補の一覧にない項目(終わった新しい300件より古い項目)を、原因に選んだ状態の下書き。キーは `CLEAR_DRAFTS` が消す。
// 見本には、300件を超える終わった項目がないので、下書きで、一覧にない項目を選んだ形を作る。
const OLD_CAUSE_NUMBER = 3;
const OLD_CAUSE_DRAFT = JSON.stringify({
  // 原因だけを選んだ入力は、何も書いていない入力として扱われ、下書きから戻らない。タイトルを添える。
  title: "古い注文の画面で、合計の桁区切りがない",
  kind: "bug",
  description: "",
  causedBy: {
    id: "00000000-0000-7000-8000-000000000003",
    number: OLD_CAUSE_NUMBER,
    title: "古い注文の画面で、合計が桁区切りにならない",
  },
});

// 「原因の項目」の欄の引き金を押して、候補の一覧を開く。候補の行が出て、動きが終わるまで待つ。
// 引き金の文字は、選んでいないときは「なし」。選んでいるときは、選んだ項目の番号で探す。
async function openCausePicker(
  view: Bun.WebView,
  triggerText = "なし",
): Promise<void> {
  await clickWithText(view, '[role="dialog"] [role="combobox"]', triggerText);
  // 候補は、開くたびに API から読む。行が出るまで待つ。時間内に出なければ、一覧が読めていない。
  const loaded = await view.evaluate(`Promise.race([
    new Promise((resolve) => setTimeout(() => resolve(false), 10000)),
    new Promise((resolve) => {
      const check = () =>
        document.querySelectorAll("[cmdk-item]").length > 1
          ? resolve(true)
          : setTimeout(check, 100);
      check();
    }),
  ])`);
  if (loaded !== true) throw new Error("The cause candidates did not load");
  await settle(view, MOTION_SETTLE_MS);
}

// 一覧の、完了した項目の行(カートの合計の不具合)を選ぶ。一覧が閉じ、引き金の文字が替わるまで待つ。
async function chooseCause(view: Bun.WebView): Promise<void> {
  await clickWithText(view, "[cmdk-item]", "カートの合計が");
  await settle(view, MOTION_SETTLE_MS);
}

// 修正依頼のダイアログを開く。上の帯の「修正依頼・質問」を押す。
async function openRequestDialog(view: Bun.WebView): Promise<void> {
  await clickWithText(view, "button", "修正依頼・質問");
  await waitForDialog(view);
}

// 「…」(その他の操作)のメニューが開き、動きが終わるまで待つ。時間内に開かなければ false。
const WAIT_FOR_MENU = `Promise.race([
  new Promise((resolve) => setTimeout(() => resolve(false), 10000)),
  new Promise((resolve) => {
    const check = () =>
      document.querySelector('[role="menu"]') ? resolve(true) : requestAnimationFrame(check);
    check();
  }),
])`;

// 統計の棒グラフの、最後の区切りの枠を押して、その区切りを選ぶ。狭い幅では、グラフが画面の外にあるので、先に画面の中央へ運ぶ。
// 選ぶと、その区切りの横に、吹き出しが出る。
async function pickLastStatsSlot(view: Bun.WebView): Promise<void> {
  const json = await view.evaluate(`(() => {
    const slots = document.querySelectorAll("[data-slot-since]");
    const last = slots[slots.length - 1];
    if (!last) return null;
    last.scrollIntoView({ block: "center" });
    const box = last.getBoundingClientRect();
    return JSON.stringify({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  })()`);
  if (typeof json !== "string") throw new Error("No slot in the stats chart");
  const { x, y } = pointSchema.parse(JSON.parse(json));
  await view.click(Math.round(x), Math.round(y));
  await settle(view, MOTION_SETTLE_MS);
}

// 統計の大きな数字の、費用の数字を選んで、グラフを折れ線にする。「PR」のタブは「マージ1件あたりの費用」、「レビュー」のタブは「レビュー1回あたりの費用」である。
// 選ぶと、地が滑って移るので、動きが終わるまで待つ。
async function pickStatsCostTile(view: Bun.WebView): Promise<void> {
  await clickWithText(view, '[role="radio"]', "あたりの費用");
  await settle(view, MOTION_SETTLE_MS);
}

// 統計の「変更」のタブの表を、箱の中で右の端まで横にスクロールする。名前の列が、左端に留まるかを見る。
// スクロールできる箱は、あふれている間だけ、領域の役割を持つ(`watchTableOverflow`)。
async function scrollStatsTablesToEnd(view: Bun.WebView): Promise<void> {
  const scrolled = await view.evaluate(`(() => {
    const boxes = document.querySelectorAll('div[role="region"][tabindex="0"]');
    for (const box of boxes) box.scrollLeft = box.scrollWidth;
    return boxes.length;
  })()`);
  if (typeof scrolled !== "number" || scrolled === 0) {
    throw new Error("No table to scroll on the stats");
  }
  await settle(view, MOTION_SETTLE_MS);
}

// 改善案の画面で、最初の案の「根拠」を押して、案を挙げた監査と PR の一覧を開く。高さの動きが終わるまで待つ。
async function openFirstAuditEvidence(view: Bun.WebView): Promise<void> {
  await clickWithText(
    view,
    'button[aria-controls][aria-expanded="false"]',
    "根拠",
  );
  await settle(view, MOTION_SETTLE_MS);
}

// 改善案の画面で、畳んだ区画(見出しが `heading` で始まる)を押して開く。区画の行が、1枚に写る。
async function openCollapsedAudits(
  view: Bun.WebView,
  heading: string,
): Promise<void> {
  // 区画は一覧の下にあり、画面の外に出るので、押す前に、見出しが画面の上に来る位置まで運ぶ。
  await view.evaluate(`(() => {
    const button = [...document.querySelectorAll("button[aria-controls]")].find((element) =>
      (element.textContent ?? "").includes(${JSON.stringify(heading)}),
    );
    button?.scrollIntoView({ block: "start" });
  })()`);
  await Bun.sleep(MOTION_SETTLE_MS / 4);
  await clickWithText(view, "button[aria-controls]", heading);
  await settle(view, MOTION_SETTLE_MS);
}

// 改善案の画面で、対応する案の行の「作業項目を足す」を押して、案から作った下書きで足すダイアログを開く。
// 下書きは、サーバーが作るので、ダイアログが開くまで待つ。
async function openAddFromProposal(view: Bun.WebView): Promise<void> {
  await clickWithText(view, "button", "作業項目を足す");
  await waitForDialog(view);
}

// サーバーの版が、画面を開いた後に変わった状態を作る。
// ページの fetch を包み、`/api/factory` の応答の `version` だけを、別のコミットに書き換える。製品のコードには、撮影のための入口を足さない。
// 自動の読み込み直しを起こさないため、タブは見えている印にし、人が触った印(ポインターの動き)を付ける。
// これで、画面は、触らずに待つ側の規則に入り、知らせだけが出る。
// 読み直しと版の確かめは、`visibilitychange` をページから出して、周期を待たずに動かす。
// スクリプトが出したものは、隠れていたタブが戻った直後には数えない(`useScreenActivity`)。数えると、画面がすぐ読み込み直す。
const MAKE_SCREEN_OUTDATED = `(() => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const response = await original(input, init);
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (new URL(href, location.href).pathname !== "/api/factory" || !response.ok) return response;
    const body = await response.json();
    const version = { commit: "f".repeat(40), tag: "v0.3.0" };
    return Response.json({ ...body, version }, { status: response.status });
  };
  document.dispatchEvent(new Event("pointermove"));
  document.dispatchEvent(new Event("visibilitychange"));
  return true;
})()`;

// 画面の古さの知らせが出て、動きが終わるまで待つ。時間内に出なければ false。
const WAIT_FOR_OUTDATED_NOTICE = `Promise.race([
  new Promise((resolve) => setTimeout(() => resolve(false), 10000)),
  new Promise((resolve) => {
    const check = () =>
      [...document.querySelectorAll("[data-sonner-toast]")].some((toast) => (toast.textContent ?? "").includes("読み込み直す"))
        ? resolve(true)
        : requestAnimationFrame(check);
    check();
  }),
])`;

// サーバーの版が変わった状態にして、画面の古さの知らせが出るまで待つ。
async function makeScreenOutdated(view: Bun.WebView): Promise<void> {
  await view.evaluate(MAKE_SCREEN_OUTDATED);
  if ((await view.evaluate(WAIT_FOR_OUTDATED_NOTICE)) !== true) {
    throw new Error("The notice of an outdated screen did not appear");
  }
  await settle(view, MOTION_SETTLE_MS);
}

// 新しい作業の開始を止めている状態を作る。
// ページの fetch を包み、`/api/factory` の応答の `hold` だけを、5分後を期限にした印に書き換える。製品のコードには、撮影のための入口を足さない。
// 止めるのは、本物では更新する側の操作(`PUT /api/factory/hold`)で、撮影のサーバーの状態は変えない。
// 読み直しは、タブが見える状態に戻ったことにして、周期を待たずに起こす(`useLivePolling`)。
const MAKE_HOLD_VISIBLE = `(() => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const response = await original(input, init);
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (new URL(href, location.href).pathname !== "/api/factory" || !response.ok) return response;
    const body = await response.json();
    const hold = { until: new Date(Date.now() + 5 * 60 * 1000).toISOString() };
    return Response.json({ ...body, hold }, { status: response.status });
  };
  document.dispatchEvent(new Event("visibilitychange"));
  return true;
})()`;

// ファクトリーの知らせに、止めていることの文が出るまで待つ。時間内に出なければ false。
const WAIT_FOR_HOLD_NOTICE = `Promise.race([
  new Promise((resolve) => setTimeout(() => resolve(false), 10000)),
  new Promise((resolve) => {
    const check = () =>
      (document.querySelector('[role="status"]')?.textContent ?? "").includes("更新の準備のため")
        ? resolve(true)
        : requestAnimationFrame(check);
    check();
  }),
])`;

// 新しい作業の開始を止めている状態にして、ファクトリーの知らせに文が出るまで待つ。
async function showUpdateHold(view: Bun.WebView): Promise<void> {
  await view.evaluate(MAKE_HOLD_VISIBLE);
  if ((await view.evaluate(WAIT_FOR_HOLD_NOTICE)) !== true) {
    throw new Error("The notice of the hold on new work did not appear");
  }
  await settle(view, MOTION_SETTLE_MS);
}

// 上の帯の「…」を押して、メニューを開く。
async function openMoreMenu(view: Bun.WebView): Promise<void> {
  await clickWithText(view, 'button[aria-label="その他の操作"]', undefined);
  if ((await view.evaluate(WAIT_FOR_MENU)) !== true) {
    throw new Error("The menu did not open");
  }
  await settle(view, MOTION_SETTLE_MS);
}

// フォーカスが、開いた確認のダイアログの中にあるかを確かめる。メニューから開いたときに、メニューがフォーカスを奪っていないかを見る。
async function expectFocusInAlertDialog(view: Bun.WebView): Promise<void> {
  const inside = await view.evaluate(
    `document.activeElement?.closest('[role="alertdialog"]') !== null`,
  );
  if (inside !== true) {
    throw new Error("The focus is not inside the confirm dialog");
  }
}

// PR を閉じてやり直す確認のダイアログを開く。上の帯の「…」のメニューの「やり直す」を選ぶ。メニューが閉じ終えてから、ダイアログが開く。
async function openCloseAndRetryDialog(view: Bun.WebView): Promise<void> {
  await openMoreMenu(view);
  await clickWithText(view, '[role="menuitem"]', "やり直す");
  await waitForDialog(view);
  await expectFocusInAlertDialog(view);
}

// PR を閉じて中止にする確認のダイアログを開く。上の帯の確認待ちの「中止」を押す。
async function openCloseAndCancelDialog(view: Bun.WebView): Promise<void> {
  await clickWithText(view, "button", "中止");
  await waitForDialog(view);
  await expectFocusInAlertDialog(view);
}

// 拡張リポジトリを新しく作るダイアログを開く。拡張リポジトリの節の「新しく作る」を押す。作成は押さない。
async function openCreateExtensionDialog(view: Bun.WebView): Promise<void> {
  // 設定の画面は長く、節は見えている範囲の外にある。押せるよう、ボタンを見える位置へ運ぶ。
  await view.evaluate(`(() => {
    const button = [...document.querySelectorAll("button")].find((element) =>
      (element.textContent ?? "").includes("新しく作る"),
    );
    button?.scrollIntoView({ block: "center" });
    return button !== undefined;
  })()`);
  await Bun.sleep(MOTION_SETTLE_MS / 4);
  await clickWithText(view, "button", "新しく作る");
  await waitForDialog(view);
}

// 確認のダイアログの、閉じる理由を選ぶ。選んだ地が滑って移る動きが終わるまで待つ。
async function chooseCloseReason(
  view: Bun.WebView,
  label: string,
): Promise<void> {
  await clickWithText(view, '[role="alertdialog"] [role="radio"]', label);
  await settle(view, MOTION_SETTLE_MS);
}

// 目次を開く。スマホの幅で、タブの下にある閉じた目次の、「目次」のボタンを押す。高さの動きが終わるまで待つ。
async function openOutline(view: Bun.WebView): Promise<void> {
  await clickWithText(view, "button[aria-controls]", "目次");
  await settle(view, MOTION_SETTLE_MS);
}

// 状況のタブの回の「PR 前のレビュー」の行を押して、指摘の一覧を開き、最初の指摘の行を押して、本文も開く。高さの動きが終わるまで待つ。
// 行の文言は、`src/shared/pre-pr-review-text.ts` の `PRE_PR_REVIEW_LABEL` で始まる。最初の指摘の題は、`pre-review-fixtures.ts` の見本の1件目である。
async function openPrePrReview(view: Bun.WebView): Promise<void> {
  await clickWithText(view, "button[aria-controls]", "PR 前のレビュー");
  await settle(view, MOTION_SETTLE_MS);
  await clickWithText(
    view,
    "button[aria-controls]",
    "価格のない商品が、先頭に並んでしまう",
  );
  await settle(view, MOTION_SETTLE_MS);
}

// 状況のタブの、いちばん古い回(1回目)を開き、その回の「PR 前のレビュー」の行が見える位置へ運ぶ。高さの動きが終わるまで待つ。
// 設定が切れていて、危険度が高いために行ったレビューの見本(`review`)は、修正を重ねた項目の最初の回にある。最新の回は、初めから開いている。
async function openFirstRunReview(view: Bun.WebView): Promise<void> {
  await clickWithText(view, "button[aria-controls]", "1回目");
  await settle(view, MOTION_SETTLE_MS);
  await view.evaluate(`(() => {
    const row = [...document.querySelectorAll("span")].find((element) =>
      (element.textContent ?? "").startsWith("PR 前のレビュー"));
    row?.scrollIntoView({ block: "center" });
  })()`);
  await Bun.sleep(MOTION_SETTLE_MS / 4);
}

// 状況のタブの回の文書の行（「要件」か「設計」）を押して、文書を開く。高さの動きが終わるまで待つ。
// 行の文言は、`src/shared/gate-document-text.ts` の `GATE_DOCUMENT_TEXTS` の `label` で始まる。
async function openGateDocument(
  view: Bun.WebView,
  label: string,
): Promise<void> {
  await clickWithText(view, "button[aria-controls]", label);
  await settle(view, MOTION_SETTLE_MS);
}

// 門の節の「やり直す」を押して、ダイアログを開き、直してほしい点を打つ。
// 文言は、`src/shared/gate-document-text.ts` の `GATE_DOCUMENT_TEXTS` の `redoLabel` と、`REDO_FROM_REQUIREMENTS_TEXTS` の `label` である。
async function openGateRedo(
  view: Bun.WebView,
  redoLabel: string,
  note: string,
): Promise<void> {
  // 節は回の並びの上にあり、見えている範囲の外にあることがある。押す前に、画面の中央へ運ぶ。
  await view.evaluate(`(() => {
    const button = [...document.querySelectorAll("button")].find((element) =>
      (element.textContent ?? "").includes(${JSON.stringify(redoLabel)}));
    button?.scrollIntoView({ block: "center" });
  })()`);
  await Bun.sleep(MOTION_SETTLE_MS / 4);
  await clickWithText(view, "button", redoLabel);
  await waitForDialog(view);
  await typeInDialog(view, "textarea", note);
}

// 作業ログの、最初の起動の区切り(実装)の見出しを押して、開く。区切りの見出しは、`ol` の直下の項目にある、開閉のボタンである。
async function openFirstLogSection(view: Bun.WebView): Promise<void> {
  await clickWithText(
    view,
    "ol > li > div > div > button[aria-controls]",
    "実装",
  );
  await settle(view, MOTION_SETTLE_MS);
}

// 作業ログの、閉じている起動の区切りを、すべて開く。区切りは、初めは閉じている(1つだけのときと、動いている起動を除く)。
// 開くと下の区切りが動くので、1つ押すたびに、閉じている見出しを探し直す。
async function openAllLogSections(view: Bun.WebView): Promise<void> {
  const closedHeader =
    'ol > li > div > div > button[aria-controls][aria-expanded="false"]';
  // 区切りの数より多く、押さない。見つからなくなれば、そこで終わる。
  for (let pressed = 0; pressed < 20; pressed++) {
    // 画面の外の見出しは押せないので、先に見える位置へ運ぶ。長い区切りの下に、閉じた区切りが続くため。
    const moved = await view.evaluate(`(() => {
      const header = document.querySelector(${JSON.stringify(closedHeader)});
      if (!header) return false;
      header.scrollIntoView({ block: "center", behavior: "instant" });
      return true;
    })()`);
    if (moved !== true) break;
    await clickWithText(view, closedHeader, undefined);
    await Bun.sleep(MOTION_SETTLE_MS / 4);
  }
  // 見出しを運んだので、押す前の位置(先頭)へ戻す。後の操作は、先頭から探す。
  await view.evaluate("window.scrollTo(0, 0)");
  await settle(view, MOTION_SETTLE_MS);
}

// 作業ログの道具の行を開く。区切りを開いてから、最初の道具の行(Grep)の見出しのボタンを押す。高さの動きが終わるまで待つ。
async function openLogTool(view: Bun.WebView): Promise<void> {
  await openAllLogSections(view);
  await clickWithText(view, "ol button[aria-controls]", "Grep");
  await settle(view, MOTION_SETTLE_MS);
}

// 文字を含む最初の要素を、画面の縦の真ん中へ、動かさずに運ぶ。見つからなければ投げる。
async function scrollTextToCenter(
  view: Bun.WebView,
  selector: string,
  text: string,
): Promise<void> {
  const moved = await view.evaluate(`(() => {
    const found = [...document.querySelectorAll(${JSON.stringify(selector)})].find((element) =>
      (element.textContent ?? "").includes(${JSON.stringify(text)}));
    if (!found) return false;
    found.scrollIntoView({ block: "center", behavior: "instant" });
    return true;
  })()`);
  if (moved !== true) {
    throw new Error(`No ${selector} with the text ${text}`);
  }
  await Bun.sleep(MOTION_SETTLE_MS / 4);
}

// 作業ログの、起動の区切りをすべて開いて、終わりの一言(`launch-note.tsx`)の1行を、画面の真ん中に運ぶ。
// 一言は、区切りの終わりにあり、閉じた区切りの中や、長い区切りの下にあるので、見えている範囲に入るよう運ぶ。
async function openLogNote(view: Bun.WebView, text: string): Promise<void> {
  await openAllLogSections(view);
  await scrollTextToCenter(view, "ol ol li p", text);
}

// 状況のタブの止まりの回の、最後の文を作業ログで読むリンクを押す。作業ログのタブへ移り、最後の文へ画面が移るまで待つ。
// 文言は、`src/client/features/work-items/lib/run-attempts.ts` の `STOP_MESSAGE_LINK_TEXT` である。
async function pressStopMessageLink(view: Bun.WebView): Promise<void> {
  await clickWithText(
    view,
    "a",
    "エージェントが最後に書いた文を作業ログで読む",
  );
  await settle(view, MOTION_SETTLE_MS * 2);
}

// 入力待ちのカードの、閉じた「パスの一覧」のボタンを、上から順にすべて押す。
// 押すと下の並びが動くので、1つ押すたびに、閉じたボタンを探し直す。見えていないボタンは押せないので、先に見える位置へ運ぶ。
// 押し終えたら、開いた並びが見えるよう、「変えたファイル」の行を、画面の上の近くへ運ぶ。
// 文言は、`src/client/features/work-items/components/disclosed-list-view.tsx` の `DISCLOSED_LIST_LABEL` である。
async function openInputPaths(view: Bun.WebView): Promise<void> {
  const selector = 'button[aria-expanded="false"][aria-controls]';
  // ボタンの数より多く、押さない。見つからなくなれば、そこで終わる。
  for (let pressed = 0; pressed < 10; pressed++) {
    const moved = await view.evaluate(`(() => {
      const button = [...document.querySelectorAll(${JSON.stringify(selector)})].find((element) =>
        (element.textContent ?? "").includes("パスの一覧"));
      if (!button) return false;
      button.scrollIntoView({ block: "center", behavior: "instant" });
      return true;
    })()`);
    if (moved !== true) break;
    await clickWithText(view, selector, "パスの一覧");
    await Bun.sleep(MOTION_SETTLE_MS / 4);
  }
  // 開いた並びが見えるよう、「変えたファイル」の行を、画面の上の近くへ運ぶ。撮るのは見えている範囲だけである。
  await view.evaluate(`(() => {
    const label = [...document.querySelectorAll("dt")].find((element) =>
      (element.textContent ?? "").includes("変えたファイル"));
    if (!label) return false;
    label.scrollIntoView({ block: "start", behavior: "instant" });
    window.scrollBy(0, -80);
    return true;
  })()`);
  await settle(view, MOTION_SETTLE_MS);
}

// 右の欄の目次の項目を押す。見出しまで滑らかにスクロールする動きが終わるまで待つ。
async function pressOutlineEntry(
  view: Bun.WebView,
  text: string,
): Promise<void> {
  await clickWithText(view, "nav button", text);
  await settle(view, MOTION_SETTLE_MS * 2);
}

// 設定の「エージェント」のページの選択欄を見つけ、画面の中央へ運んで押し、選択肢を文字で選ぶ。
// 選択欄は、名前の `<label>` の文字(「レビューのモデル」)か、名前を持たない選択欄の行の見出し(「effort」)で探す。
// 選択肢の文字は、完全に一致するものを押す(「high」が「xhigh」に当たらないように)。
// 選んだ値が今と同じでも、選択肢を押して閉じるだけなので、何度行っても同じ形になる。
async function chooseInSelect(
  view: Bun.WebView,
  target: { readonly label: string } | { readonly row: string },
  option: string,
): Promise<void> {
  const find =
    "label" in target
      ? `(() => {
          const label = [...document.querySelectorAll("label")].find((l) => l.textContent === ${JSON.stringify(target.label)});
          return label ? document.getElementById(label.htmlFor) : null;
        })()`
      : `[...document.querySelectorAll("h3")]
          .find((h) => h.textContent === ${JSON.stringify(target.row)})
          ?.parentElement?.parentElement?.querySelector('[role="combobox"]') ?? null`;
  const found = await view.evaluate(`(() => {
    document.querySelectorAll("[data-ui-check-target]").forEach((e) => e.removeAttribute("data-ui-check-target"));
    const select = ${find};
    select?.setAttribute("data-ui-check-target", "");
    select?.scrollIntoView({ block: "center", behavior: "instant" });
    return select !== null && select !== undefined;
  })()`);
  if (found !== true) {
    throw new Error(`No select for ${JSON.stringify(target)}`);
  }
  await Bun.sleep(MOTION_SETTLE_MS / 4);
  await clickWithText(view, "[data-ui-check-target]", undefined);
  await settle(view, MOTION_SETTLE_MS / 2);
  await clickWithText(view, '[role="option"]', option, true);
  // 作業ごとの選択欄が現れる動き(不透明度と高さ)が終わるまで待つ。
  await settle(view, MOTION_SETTLE_MS);
}

// ページの高さが収まるまで、画面を伸ばす。見えている範囲だけを撮る操作の後に、ページ全体を撮るため。
async function fitPage(view: Bun.WebView): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const sizes = await view.evaluate(
      "JSON.stringify([innerWidth, innerHeight, document.documentElement.scrollHeight])",
    );
    if (typeof sizes !== "string") throw new Error("Expected the page sizes");
    const [width, height, page] = z
      .tuple([z.number(), z.number(), z.number()])
      .parse(JSON.parse(sizes));
    if (page <= height) return;
    await view.resize(width, page);
    await Bun.sleep(MOTION_SETTLE_MS / 4);
  }
}

// 設定の「エージェント」のページで、基本のモデルを Opus にする。作業ごとの選択欄が現れたら、「PR の本文と回答」のモデルを Haiku にする。最後に、effort を high にする。
async function chooseLaunchChoices(view: Bun.WebView): Promise<void> {
  await chooseInSelect(view, { label: "基本のモデル" }, "Opus");
  await chooseInSelect(view, { label: "PR の本文と回答のモデル" }, "Haiku");
  await chooseInSelect(view, { row: "effort" }, "high");
  await view.evaluate("window.scrollTo(0, 0)");
  await fitPage(view);
  // 最後の選択肢を押した位置に、ポインターが残る。選択肢の一覧が閉じると、その下の部品が、押された形(hover)になるかどうかが、撮るたびに変わる。
  // 何も起きない見出しの上へ、ポインターを移しておく。
  await clickWithText(view, "h1", undefined);
}

/**
 * 撮る前の操作を行う。
 *
 * @param view 撮るページ。
 * @param opener 行う操作。
 * @returns 操作の間の待ちが、すべて時間内に落ち着いたか。
 * @throws 要素が見つからないとき、ダイアログが開かないとき。
 */
export async function performOpener(
  view: Bun.WebView,
  opener: Opener,
): Promise<boolean> {
  unsettled = false;
  await runOpener(view, opener);
  return !unsettled;
}

async function runOpener(view: Bun.WebView, opener: Opener): Promise<void> {
  switch (opener) {
    case "add-config-missing":
      await openAddDialog(view, "acme/store-docs");
      return;
    case "add-setup-in-progress":
      await openAddDialog(view, "acme/store-site");
      return;
    case "add-investigation":
      await openAddDialog(view, "acme/store-docs");
      await chooseKind(view, "調査");
      return;
    case "add-bug":
      await openAddDialog(view, "acme/store-web");
      await chooseKind(view, "不具合");
      return;
    case "add-bug-cause":
      await openAddDialog(view, "acme/store-web");
      await chooseKind(view, "不具合");
      await openCausePicker(view);
      return;
    case "add-bug-cause-chosen":
      await openAddDialog(view, "acme/store-web");
      await chooseKind(view, "不具合");
      await openCausePicker(view);
      await chooseCause(view);
      return;
    case "add-bug-cause-outside":
      await view.evaluate(
        `(() => { localStorage.setItem("work-item-draft", ${JSON.stringify(OLD_CAUSE_DRAFT)}); return true; })()`,
      );
      await openAddDialog(view, "acme/store-web");
      await openCausePicker(view, `#${OLD_CAUSE_NUMBER}`);
      return;
    case "add-preview":
      await openAddDialog(view, "acme/store-web");
      await typeTitle(view, "在庫の表示を、注文の確定の後に直す");
      await typeDescription(
        view,
        "## 起きていること\n注文を確定した後も、在庫の数が古いままになっている。\n\n## 受け入れ条件\n- 確定の直後に、在庫の数を読み直す\n- 倉庫の数と一致する",
      );
      await clickWithText(view, '[role="dialog"] [role="tab"]', "プレビュー");
      await settle(view, MOTION_SETTLE_MS);
      return;
    case "edit-defect":
    case "edit-started":
    case "edit-review":
    case "edit-flow":
      await clickWithText(view, "button", "編集");
      await waitForDialog(view);
      return;
    case "edit-flow-off":
    case "edit-flow-on":
      await clickWithText(view, "button", "編集");
      await waitForDialog(view);
      await checkFlowChoices(view, ["ファクトリーに任せる"]);
      return;
    case "edit-flow-pick":
      await clickWithText(view, "button", "編集");
      await waitForDialog(view);
      await checkFlowChoices(view, ["設計を書く"]);
      return;
    case "add-readiness-missing":
      // 説明がなく、プロダクトも未定。ファクトリーが決める足りないものと、エージェントが挙げる足りない点が並ぶ。
      await openPlainAddDialog(view);
      await typeTitle(view, "検索の結果を、速く出せるようにする");
      await pressCheck(view);
      return;
    case "add-readiness-ready":
      await openAddDialog(view, "acme/store-web");
      await typeTitle(view, "在庫の表示を、注文の確定の後に直す");
      await typeDescription(
        view,
        "注文を確定した後も、商品ページの在庫の数が古いままになっている。確定の直後に、在庫の数を読み直す。完了の条件は、確定の直後の表示が、倉庫の数と一致すること。",
      );
      await pressCheck(view);
      return;
    case "add-readiness-unjudged":
      // 題が、確かめの見本の失敗(`readiness-fixtures.ts`)。エージェントが判断を返せず、ファクトリーが決めたものだけが残る。
      await openPlainAddDialog(view);
      await typeTitle(view, READINESS_FAILED_TITLE);
      await pressCheck(view);
      return;
    case "add-readiness-stale-missing":
      // 足りないものの結果は、ふだん終わりに添える行を持たない。入力を変えると、その行が足される。
      await openPlainAddDialog(view);
      await typeTitle(view, "検索の結果を、速く出せるようにする");
      await pressCheck(view);
      await appendToDescription(view, "急ぎで直す。");
      return;
    case "add-readiness-stale":
      // 結果が出た後に、入力を変える。結果は残り、変える前のものだと添える。
      await openAddDialog(view, "acme/store-web");
      await typeTitle(view, "在庫の表示を、注文の確定の後に直す");
      await typeDescription(view, "確定の直後に、在庫の数を読み直す。");
      await pressCheck(view);
      await appendToDescription(view, "急ぎで直す。");
      return;
    case "request-changes":
      await openRequestDialog(view);
      return;
    case "stats-pick":
      await pickLastStatsSlot(view);
      return;
    case "stats-metric":
      await pickStatsCostTile(view);
      await pickLastStatsSlot(view);
      return;
    case "stats-scroll":
      await scrollStatsTablesToEnd(view);
      return;
    case "audit-evidence-open":
      await openFirstAuditEvidence(view);
      return;
    case "audit-linked-open":
      await openCollapsedAudits(view, "作業項目にした案");
      return;
    case "audit-dismissed-open":
      await openCollapsedAudits(view, "見送った案");
      return;
    case "audit-add-open":
      await openAddFromProposal(view);
      return;
    case "more-menu":
      await openMoreMenu(view);
      return;
    case "close-and-retry":
      await openCloseAndRetryDialog(view);
      return;
    case "close-and-cancel":
      await openCloseAndCancelDialog(view);
      return;
    case "close-and-retry-reason":
      await openCloseAndRetryDialog(view);
      await chooseCloseReason(view, "方針違い");
      return;
    case "create-extension":
      await openCreateExtensionDialog(view);
      return;
    case "log-open-tool":
      await openLogTool(view);
      return;
    case "log-open-section":
      await openFirstLogSection(view);
      return;
    case "log-open-notes":
      await openLogNote(view, "モデルの呼び出しが");
      return;
    case "log-open-notes-context":
      await openLogNote(view, "コンテキストが上限の");
      return;
    case "stop-message-link":
      await pressStopMessageLink(view);
      return;
    case "input-paths-open":
      await openInputPaths(view);
      return;
    case "requirements-open":
      await openGateDocument(view, "要件");
      return;
    case "requirements-redo":
      await openGateRedo(
        view,
        "要件をやり直す",
        "受け入れ条件は、予定日が決まらない注文のときの表示も含めてほしい。",
      );
      return;
    case "requirements-redo-from-design":
      await openGateRedo(
        view,
        "要件からやり直す",
        "対象外に、並べ替えは含めないと書いてほしい。",
      );
      return;
    case "design-open":
      await openGateDocument(view, "設計");
      return;
    case "design-redo":
      await openGateRedo(
        view,
        "設計をやり直す",
        "既存の API の形は変えず、画面の側だけで直してほしい。",
      );
      return;
    case "launch-choices":
      await chooseLaunchChoices(view);
      return;
    case "outdated-screen":
      await makeScreenOutdated(view);
      return;
    case "update-hold":
      await showUpdateHold(view);
      return;
    case "add-pattern":
      await openAddDialog(view, "acme/store-web");
      await checkFlowChoices(view, ["設計を書く"]);
      return;
    case "add-pattern-requirements":
      await openAddDialog(view, "acme/store-web");
      await checkFlowChoices(view, ["要件を決める"]);
      return;
    case "add-pattern-both":
      await openAddDialog(view, "acme/store-web");
      await checkFlowChoices(view, ["要件を決める", "設計を書く"]);
      return;
    case "pre-pr-review-open":
      await openPrePrReview(view);
      return;
    case "pre-pr-review-forced":
      await openFirstRunReview(view);
      return;
    case "outline-open":
      await openOutline(view);
      return;
    case "outline-jump":
      await pressOutlineEntry(view, "送料無料の判定に使う小計");
      return;
    case "outline-jump-last":
      await pressOutlineEntry(view, "CSV の書き出し");
      return;
  }
}

/**
 * ダイアログの入力が残した下書きを、ブラウザの保存から消す。
 *
 * キーは、追加のダイアログ(`use-add-work-item-form.ts` の `DRAFT_STORAGE_KEY`)と、編集のダイアログ(`edit-form.ts` の `editDraftKey`)と、修正依頼のダイアログ(`change-request-form.ts` の `changeRequestDraftKey`)の頭である。
 * 次の撮影に、入力が戻らないようにする。
 */
export const CLEAR_DRAFTS = `(() => {
  for (const key of Object.keys(localStorage)) {
    if (
      key.startsWith("work-item-draft") ||
      key.startsWith("work-item-edit-draft") ||
      key.startsWith("work-item-change-request-draft")
    ) {
      localStorage.removeItem(key);
    }
  }
  return true;
})()`;
