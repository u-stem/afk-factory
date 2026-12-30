/**
 * Markdown の図の囲みが、画面で図になることを確かめる。
 *
 * 決まりの SSOT は docs/ui/principles.md の「Markdown の表示」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";

import { openScreen } from "./screen";

const WORKER_PATH = "/diagram-worker.js";

test("the design shows its diagram in the colours of the theme", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:design-gate/runs"),
    "注文の件数を、期間ごとに数えて見られるようにする",
  );
  const diagram = page.getByRole("img", { name: "図", exact: true });
  await expect(diagram).toHaveCount(1);
  const before = await diagram.getAttribute("src");

  // テーマは、はじめ「自動」なので、OS の設定に合わせて替わる。
  await page.emulateMedia({ colorScheme: "dark" });

  await expect(diagram).toHaveCount(1);
  await expect(diagram).not.toHaveAttribute("src", before ?? "");
  // 描けた図が、中身のある画像として読み込まれている。
  expect(
    await diagram.evaluate(
      (image) => image instanceof HTMLImageElement && image.naturalWidth > 0,
    ),
  ).toBe(true);
});

test("a screen without a diagram does not load the tool that draws it", async ({
  page,
}) => {
  const loaded: string[] = [];
  page.on("request", (request) => loaded.push(new URL(request.url()).pathname));

  await openScreen(page, "/docs/work-items", "タスクの流れ");

  expect(loaded).not.toContain(WORKER_PATH);
});

test("a page of the documents shows its diagram", async ({ page }) => {
  await openScreen(page, "/docs/stages", "工程の全体");

  await expect(
    page.getByRole("img", { name: "図", exact: true }),
  ).toBeVisible();
});
