import { join } from "node:path";

// サーバーに写す、ui-check を動かした環境の変数。
// ほかの変数(利用者のトークンや、afk-factory の設定)は渡さない。サーバーと偽物が、利用者のものに触れないため。
const PASSED_VARIABLES = ["PATH", "HOME", "USER", "LANG", "TMPDIR", "SHELL"];

/**
 * 使い捨ての置き場を指す、サーバーの環境変数を作る。
 *
 * サーバーは子に `PATH` などの一部しか渡さないが、子の偽物も同じ PATH の先頭から見つかる。
 *
 * @param root 使い捨ての置き場。DB、データの置き場、ログインのフォルダを、この中に置く。
 * @param fakesBin 偽の claude、gh と git の包みを置いたフォルダ。PATH の先頭に足す。
 * @param parent ui-check を動かした環境(`process.env`)。許した変数だけを写す。
 * @param port サーバーが待ち受けるポート。省くと、OS が選ぶ空きポートにする。
 * @returns サーバーに渡す環境変数のすべて。
 */
export function serverEnv(
  root: string,
  fakesBin: string,
  parent: Readonly<Record<string, string | undefined>>,
  port = 0,
): Record<string, string> {
  const passed = Object.fromEntries(
    PASSED_VARIABLES.flatMap((name) => {
      const value = parent[name];
      return value === undefined ? [] : [[name, value]];
    }),
  );
  return {
    ...passed,
    NODE_ENV: "production",
    // サーバーは PORT を読む。既定では固定のポートに当たらないよう、0（OS が選ぶ空きポート）にする。
    // サーバーは、どのポートでも 127.0.0.1 だけで待ち受ける。
    PORT: String(port),
    // 本番モードでは普段使う DB を開くので、使い捨ての DB にする。
    // メモリの DB にしないのは、PR の取り込みのために、同じ DB で起動し直すため。
    DATABASE_PATH: join(root, "afk-factory.db"),
    // 複製と実行のフォルダも、普段使うデータの置き場に作らず、使い捨ての一時フォルダに置く。
    AFK_FACTORY_DATA_DIR: join(root, "data"),
    // ログインのフォルダ(`CLAUDE_CONFIG_DIR`)を、利用者のデータの置き場から外す。設定画面のログインのコマンドにも、この場所が出る。
    XDG_DATA_HOME: join(root, "xdg"),
    // 本物の claude、gh、git より先に、偽物を見つけさせる。
    PATH: `${fakesBin}:${parent.PATH ?? ""}`,
  };
}
