/**
 * Mac の画面を使っていることが、サーバーに届くことを確かめる。
 *
 * サーバーは、これが届いている間に起きたことを、デバイスに通知しない(docs/factory/limits.md の「デバイスへの通知」)。
 * デバイスの画面が知らせないことは、`phone-screens.e2e.ts` が、断られた要求がないことで確かめる。
 */

import { expect, test } from "@e2e/fixtures";

import { openScreen } from "./screen";

test("the screen of the Mac tells the server only when someone touches it", async ({
  page,
}) => {
  const answers: number[] = [];
  page.on("response", (response) => {
    if (new URL(response.url()).pathname === "/api/presence") {
      answers.push(response.status());
    }
  });
  await openScreen(page, "/", "タスク");
  // 席を離れた画面も、版が替わると自分で読み込み直す。開いただけでは、使っていることにならない。
  expect(answers).toEqual([]);

  await page.mouse.move(200, 200);
  await expect.poll(() => answers).toEqual([204]);
});
