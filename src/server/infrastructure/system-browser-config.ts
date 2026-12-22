import { isAbsolute } from "node:path";

import { VERSION_OVERRIDE_VARIABLE } from "@/server/infrastructure/git/version-override";

/**
 * ブラウザを開くコマンドを、差し替える環境変数。`bun preview` と e2e が、偽のコマンドを渡すために使う。
 *
 * 値は、実行ファイルの絶対パスである。本物のファクトリーは、この変数を使わない。
 *
 * `src/` の外では、偽物の環境(`tools/fakes/`)だけが使う。knip は `src/` しか見ないので、`@public` で伝える。
 *
 * @public
 */
export const OPENER_PATH_VARIABLE = "AFK_FACTORY_OPENER_PATH";

/** `AFK_FACTORY_OPENER_PATH` が、絶対パスでないときに投げる。 */
export class InvalidOpenerPathError extends Error {
  constructor(value: string) {
    super(
      `Invalid ${OPENER_PATH_VARIABLE} "${value}": expected an absolute path.`,
    );
    this.name = "InvalidOpenerPathError";
  }
}

// PATH の先に置かれた同じ名前のコマンドを動かさないよう、絶対パスで呼ぶ。
const MACOS_OPEN = "/usr/bin/open";

/**
 * 既定のブラウザを開くコマンドを、環境と OS から決める。
 *
 * - `AFK_FACTORY_OPENER_PATH` があれば、そのコマンド
 * - 版を固定したサーバー(`bun preview` と e2e)は、利用者のブラウザを開かないので、開けない
 * - macOS は `/usr/bin/open`。ほかの OS では、開けない
 *
 * @param env 環境変数。空文字は、ないものとみなす。
 * @param platform OS の名前(`process.platform`)。
 * @returns コマンドの絶対パス。開けなければ undefined。
 * @throws {InvalidOpenerPathError} `AFK_FACTORY_OPENER_PATH` が絶対パスでないとき。
 */
export function resolveOpenerCommand(
  env: Readonly<Record<string, string | undefined>>,
  platform: string,
): string | undefined {
  const given = env[OPENER_PATH_VARIABLE];
  if (given !== undefined && given !== "") {
    if (!isAbsolute(given)) throw new InvalidOpenerPathError(given);
    return given;
  }
  const fixedVersion = env[VERSION_OVERRIDE_VARIABLE];
  if (fixedVersion !== undefined && fixedVersion !== "") return undefined;
  return platform === "darwin" ? MACOS_OPEN : undefined;
}
