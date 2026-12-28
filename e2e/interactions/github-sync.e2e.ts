/**
 * タスクの一覧の上の帯の「同期」が、「タスクを追加」の左に出て、押すと同期を頼み、ツールチップに最後の同期を出すことを確かめる。
 * 頼んでいる間は、押せない見た目にし、フォーカスを受けたまま「同期しています」を出す。読み終えると、押せる状態へ戻る。
 * ⌘K の「GitHub と同期」を選んでも、同期を頼む。
 * 2つの設定が両方とも切れていれば、「同期」も ⌘K の「GitHub と同期」も出ない。
 *
 * 設定をサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 見本も着手も要らないので、空の DB で、着手しないまま起こす。リポジトリがないので、同期は何も足さずに読み終える。
 * 決まりの SSOT は docs/ui/list.md の「同期のボタン」と、docs/reference/issues.md の「同期」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { patchSettings, readGithubIntake } from "@e2e/pipeline/support";

const test = pipelineTest({ showcase: false });

test("the sync button sits left of the add button, syncs on a press, and tells the last sync", async ({
  factory,
  page,
}) => {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  const sync = page.getByRole("button", { name: "同期", exact: true });
  const add = page.getByRole("button", { name: "タスクを追加" });

  // 両方が切れていれば、読むものがないので、帯にも ⌘K にも出さない。
  await patchSettings(factory.url, {
    issueIntake: false,
    pullRequestReview: false,
  });
  await page.goto(factory.url);
  await expect(add).toBeVisible();
  await expect(sync).toHaveCount(0);
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "検索と操作" });
  await expect(palette).toBeVisible();
  await expect(
    palette.getByRole("option", { name: "GitHub と同期" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();

  // 「Issue からの追加」を入れると、「タスクを追加」の左に出る。
  await patchSettings(factory.url, { issueIntake: true });
  await page.reload();
  await expect(sync).toBeVisible();
  const syncBox = await sync.boundingBox();
  const addBox = await add.boundingBox();
  if (syncBox === null || addBox === null) {
    throw new Error("The buttons of the band have no box");
  }
  expect(syncBox.x + syncBox.width).toBeLessThanOrEqual(addBox.x);

  // 設定を入れた合図でも読むので、その回を読み終えた時刻を覚え、押した後に進むことを確かめる。
  await expect
    .poll(async () => {
      const intake = await readGithubIntake(factory.url);
      return !intake.issues.reading && intake.issues.lastReadAt !== null;
    })
    .toBe(true);
  const before = (await readGithubIntake(factory.url)).issues.lastReadAt;
  const isRequest = (url: URL) => url.pathname === "/api/github-intake";
  const readSince = async (since: string | null) => {
    await expect
      .poll(async () => {
        const intake = await readGithubIntake(factory.url);
        return (
          !intake.issues.reading &&
          intake.issues.lastReadAt !== null &&
          intake.issues.lastReadAt !== since
        );
      })
      .toBe(true);
    return (await readGithubIntake(factory.url)).issues.lastReadAt;
  };

  // 答えを止めて、頼んでいる間の様子を見る。キーボードで押しても、フォーカスは外れない。
  let release = () => {};
  const answered = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(isRequest, async (route) => {
    await answered;
    await route.continue();
  });
  const requested = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      isRequest(new URL(response.url())),
  );
  await sync.focus();
  await page.keyboard.press("Enter");
  await expect(sync).toHaveAttribute("aria-disabled", "true");
  await expect(sync).toBeFocused();
  await expect(sync).toHaveAccessibleDescription("同期しています");
  // 押すとツールチップは閉じるので、マウスを止めて出し直す。
  await sync.hover();
  await expect(page.getByRole("tooltip")).toContainText("同期しています");
  release();
  expect((await requested).status()).toBe(200);
  await page.unroute(isRequest);

  // 読み終えると、また押せる状態へ戻り、最後の同期の時刻が進む。
  await expect(sync).not.toHaveAttribute("aria-disabled");
  const pressed = await readSince(before);
  await sync.hover();
  await expect(page.getByRole("tooltip")).toContainText("最後の同期:");

  // ⌘K の「GitHub と同期」を選んでも、同期を頼み、読み終える。
  await page.keyboard.press("Control+k");
  await expect(palette).toBeVisible();
  const fromPalette = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      isRequest(new URL(response.url())),
  );
  await palette.getByRole("option", { name: "GitHub と同期" }).click();
  expect((await fromPalette).status()).toBe(200);
  await readSince(pressed);

  expect(problems).toEqual([]);
});
