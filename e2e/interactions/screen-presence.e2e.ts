/**
 * Mac の画面を使っていることが、サーバーに届くことを確かめる。
 *
 * サーバーは、これが届いている間に起きたことを、スマホに通知しない(docs/factory/limits.md の「スマホへの通知」)。
 * スマホの画面が知らせないことは、`phone-screens.e2e.ts` が、断られた要求がないことで確かめる。
 */

import { expect, test } from "@e2e/fixtures";

test("the screen of the Mac tells the server that someone uses it", async ({
  page,
}) => {
  const told = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/presence",
  );
  await page.goto("/");

  expect((await told).status()).toBe(204);
});
