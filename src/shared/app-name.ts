/**
 * アプリの名前。画面と CLI の文に使う。
 *
 * 名前を変えるときは、サーバーの `APP_NAME`(`src/server/domain/app-name.ts`)、`index.html` の `<title>`、
 * `manifest.webmanifest` も揃える。違いは、`app-name.medium.test.ts` が見つける。
 */
export const APP_NAME = "afktory";
