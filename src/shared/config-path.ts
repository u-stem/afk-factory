import { APP_NAME } from "@/shared/app-name";

/**
 * リポジトリの設定のファイルの、リポジトリ直下からのパス。画面と CLI の文に使う。
 *
 * サーバーの `CONFIG_PATH`(`src/server/domain/config-rules.ts`)の写しで、食い違いは `config-path.small.test.ts` が見つける。
 */
export const CONFIG_PATH = `.${APP_NAME}/config.json`;
