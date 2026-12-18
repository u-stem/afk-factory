/**
 * 隔離したサーバーが、偽の claude のログインと、使い捨てのログインのフォルダを使っていることを確かめる。
 *
 * ui-check と e2e が使う。
 */

import { apiOf, expectStatus } from "./api";

/**
 * サーバーが、偽の claude のログインと、使い捨ての置き場のログインのフォルダを使っていることを確かめる。
 *
 * ログインしている間は、設定画面にログインのコマンドが出ず、画像では確かめられないため、API から読む。
 *
 * @param baseUrl サーバーの URL。
 * @param folder 使い捨ての置き場。ログインのコマンドが指すフォルダは、この中にあるはず。
 * @throws ログインしていないか、コマンドがほかの場所を指していれば `Error`。
 */
export async function assertIsolatedLogin(
  baseUrl: string,
  folder: string,
): Promise<void> {
  const response = await expectStatus(
    apiOf(baseUrl).factory.$get(),
    200,
    "GET factory",
  );
  const { login } = await response.json();
  if (!login.loggedIn) throw new Error("The fake claude is not logged in");
  if (!login.command.includes(folder)) {
    throw new Error(`The login folder is outside ${folder}: ${login.command}`);
  }
}
