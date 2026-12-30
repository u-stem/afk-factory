/**
 * アプリの名前。画面と CLI の文に使う。
 *
 * 名前を変えるときは、サーバーの `APP_NAME`(`src/server/domain/app-name.ts`)、`index.html` の `<title>`、
 * `manifest.webmanifest` も揃える。違いは、`app-name.medium.test.ts` が見つける。
 */
export const APP_NAME = "afktory";
/**
 * CLI のコマンドの名前。端末で打つ文と、`bin/` のファイルの名前に使う。CLI 全体を指す文では、「CLI」と書く。
 */
export const COMMAND_NAME = "afktory";
