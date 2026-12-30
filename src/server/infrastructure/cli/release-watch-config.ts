import { isAbsolute, join } from "node:path";

import { COMMAND_NAME } from "@/server/domain/app-name";
import { VERSION_OVERRIDE_VARIABLE } from "@/server/infrastructure/git/version-override";

/**
 * 新しい版の見張りが動かす CLI を、差し替える環境変数。`bun preview` と e2e が、偽の CLI を渡すために使う。
 *
 * 値は、実行ファイルの絶対パスである。本物のファクトリーは、この変数を使わない。
 */
export const CLI_PATH_VARIABLE = "AFK_FACTORY_CLI_PATH";

/** `AFK_FACTORY_CLI_PATH` が、絶対パスでないときに投げる。 */
export class InvalidCliPathError extends Error {
  constructor(value: string) {
    super(
      `Invalid ${CLI_PATH_VARIABLE} "${value}": expected an absolute path.`,
    );
    this.name = "InvalidCliPathError";
  }
}

/** 新しい版の見張りを動かすか、動かすならどの CLI か。 */
export type ReleaseWatchConfig =
  { readonly kind: "off" } | { readonly kind: "on"; readonly cli: string };

/**
 * 環境から、新しい版の見張りの動かし方を決める。
 *
 * - `AFK_FACTORY_CLI_PATH` があれば、その CLI で動かす。偽物を渡す口である
 * - なければ、動かさない場合がある。`bun preview` と e2e のサーバーは、版を固定する(`AFK_FACTORY_VERSION_OVERRIDE`)。
 *   本物の HOME と launchd と、動かしているチェックアウトに、触れさせないためである
 * - 本番のモード(`NODE_ENV=production`)でなければ、動かさない。`bun dev` と、テストが起こすサーバーが当たる
 * - どれにも当たらなければ、チェックアウトの `bin/afktory` で動かす。サービスと、手で起こした `bun start` が当たる。
 *   手で起こした `bun start` は、CLI が、サービスの pid と違うと見て、何も確かめない
 *
 * @param env 環境変数。空文字は、ないものとみなす。
 * @param root サーバーを動かしているチェックアウトの絶対パス。
 * @throws {InvalidCliPathError} `AFK_FACTORY_CLI_PATH` が絶対パスでないとき。
 */
export function resolveReleaseWatch(
  env: Readonly<Record<string, string | undefined>>,
  root: string,
): ReleaseWatchConfig {
  const given = env[CLI_PATH_VARIABLE];
  if (given !== undefined && given !== "") {
    if (!isAbsolute(given)) throw new InvalidCliPathError(given);
    return { kind: "on", cli: given };
  }
  const fixedVersion = env[VERSION_OVERRIDE_VARIABLE];
  if (fixedVersion !== undefined && fixedVersion !== "") return { kind: "off" };
  if (env["NODE_ENV"] !== "production") return { kind: "off" };
  return { kind: "on", cli: join(root, "bin", COMMAND_NAME) };
}
