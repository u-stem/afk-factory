/**
 * アプリの名前。サーバーが書く文(GitHub へのコメント、エージェントへの指示、署名)に使う。
 *
 * サーバーは `shared` を import できないので、画面と CLI の `APP_NAME`(`src/shared/app-name.ts`)とは別に持つ。
 */
export const APP_NAME = "afktory";

/** CLI のコマンドの名前。画面と CLI の `COMMAND_NAME`(`src/shared/app-name.ts`)と同じにする。 */

export const COMMAND_NAME = "afktory";
