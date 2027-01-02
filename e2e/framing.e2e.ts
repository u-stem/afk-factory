/**
 * 別のサイトのページが、画面を `<iframe>` に埋め込んでも、操作画面が出ないことを確かめる。
 *
 * 埋め込まれた画面は、API から見ると同じオリジンである。重ねて押させる攻撃(クリックジャッキング)は、
 * 要求の検査(`src/server/presentation/request-guard.ts`)では断れない。
 */

import { expect, test } from "@e2e/fixtures";

// 入力だけの画面は、アプリの枠の外に描くので、別に確かめる。
for (const path of ["/", "/add-item"]) {
  test(`a page of another site cannot show ${path} in a frame`, async ({
    page,
    baseURL,
  }) => {
    const app = new URL(path, baseURL);
    const html = `<!doctype html><iframe src="${app.href}" width="1200" height="700"></iframe>`;
    using attacker = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        new Response(html, { headers: { "Content-Type": "text/html" } }),
    });
    // アプリは `127.0.0.1` で開く。`localhost` は、ブラウザにとって別のサイトである。
    expect(app.hostname).toBe("127.0.0.1");
    await page.goto(`http://localhost:${attacker.port}/`);

    const frame = page.frameLocator("iframe");
    await expect(
      frame.getByRole("heading", {
        level: 1,
        name: "この画面は埋め込めません",
      }),
    ).toBeVisible();
    await expect(frame.getByRole("button")).toHaveCount(0);
  });
}
