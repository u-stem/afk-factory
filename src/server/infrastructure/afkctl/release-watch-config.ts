import { isAbsolute, join } from "node:path";

import { VERSION_OVERRIDE_VARIABLE } from "@/server/infrastructure/git/version-override";

/**
 * 新しい版の見張りが動かす `afkctl` を、差し替える環境変数。`bun preview` と e2e が、偽の `afkctl` を渡すために使う。
 *
 * 値は、実行ファイルの絶対パスである。本物のファクトリーは、この変数を使わない。
 */
export const AFKCTL_PATH_VARIABLE = "AFK_FACTORY_AFKCTL_PATH";

/** `AFK_FACTORY_AFKCTL_PATH` が、絶対パスでないときに投げる。 */
export class InvalidAfkctlPathError extends Error {
  constructor(value: string) {
    super(
      `Invalid ${AFKCTL_PATH_VARIABLE} "${value}": expected an absolute path.`,
    );
    this.name = "InvalidAfkctlPathError";
  }
}

/** 新しい版の見張りを動かすか、動かすならどの `afkctl` か。 */
export type ReleaseWatchConfig =
  { readonly kind: "off" } | { readonly kind: "on"; readonly afkctl: string };

/**
 * 環境から、新しい版の見張りの動かし方を決める。
 *
 * - `AFK_FACTORY_AFKCTL_PATH` があれば、その `afkctl` で動かす。偽物を渡す口である
 * - なければ、動かさない場合がある。`bun preview` と e2e のサーバーは、版を固定する(`AFK_FACTORY_VERSION_OVERRIDE`)。
 *   本物の HOME と launchd と、動かしているチェックアウトに、触れさせないためである
 * - 本番のモード(`NODE_ENV=production`)でなければ、動かさない。`bun dev` と、テストが起こすサーバーが当たる
 * - どれにも当たらなければ、チェックアウトの `bin/afkctl` で動かす。サービスと、手で起こした `bun start` が当たる。
 *   手で起こした `bun start` は、`afkctl` が、サービスの pid と違うと見て、何も確かめない
 *
 * @param env 環境変数。空文字は、ないものとみなす。
 * @param root サーバーを動かしているチェックアウトの絶対パス。
 * @throws {InvalidAfkctlPathError} `AFK_FACTORY_AFKCTL_PATH` が絶対パスでないとき。
 */
export function resolveReleaseWatch(
  env: Readonly<Record<string, string | undefined>>,
  root: string,
): ReleaseWatchConfig {
  const given = env[AFKCTL_PATH_VARIABLE];
  if (given !== undefined && given !== "") {
    if (!isAbsolute(given)) throw new InvalidAfkctlPathError(given);
    return { kind: "on", afkctl: given };
  }
  const fixedVersion = env[VERSION_OVERRIDE_VARIABLE];
  if (fixedVersion !== undefined && fixedVersion !== "") return { kind: "off" };
  if (env["NODE_ENV"] !== "production") return { kind: "off" };
  return { kind: "on", afkctl: join(root, "bin", "afkctl") };
}
