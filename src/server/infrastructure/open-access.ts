/**
 * アクセスキーを求めない起動の指定。
 *
 * 見本の画面(`bun preview`)だけが使う。見本は、使い捨ての DB と偽の道具で動き、開いてすぐ見られる必要があるため。
 */

import { VERSION_OVERRIDE_VARIABLE } from "@/server/infrastructure/git/version-override";

/**
 * `1` にすると、API と MCP の入口がアクセスキーを求めない。本番モードと、版を固定しないサーバーでは使えない。
 *
 * `src/` の外では、`bun preview`(`tools/preview/`)だけが使う。knip は `src/` しか見ないので、`@public` で伝える。
 *
 * @public
 */
export const OPEN_ACCESS_VARIABLE = "AFK_FACTORY_OPEN_ACCESS";

type OpenAccess =
  | { readonly ok: true; readonly open: boolean }
  | { readonly ok: false; readonly message: string };

/**
 * アクセスキーを求めるかを、環境から決める。
 *
 * `1` のほかの値は、指定がないものとみなし、鍵を求める。
 * `1` は、見本のサーバーだけで受ける。見本は版を必ず固定する(`VERSION_OVERRIDE_VARIABLE`)ので、それを目印にする。
 * 目印がないと、シェルや `.env` に残った指定で、ふだんのサーバーの鍵が外れる。
 *
 * @param env 環境変数。
 * @param development 開発モードか。`serve()` の `development` と同じ判定を渡す。
 * @returns 起動してよいなら `ok: true` と、鍵を求めないか(`open`)。
 *   本番モードか、版を固定していないサーバーで `1` が指定されたら `ok: false` と、英語のメッセージ。
 */
export function resolveOpenAccess(
  env: Readonly<Record<string, string | undefined>>,
  development: boolean,
): OpenAccess {
  if (env[OPEN_ACCESS_VARIABLE] !== "1") return { ok: true, open: false };
  if (!development) {
    return {
      ok: false,
      message: `Refusing to start in production mode: ${OPEN_ACCESS_VARIABLE}=1 turns off the access key. Unset it. Only \`bun preview\` uses it.`,
    };
  }
  if ((env[VERSION_OVERRIDE_VARIABLE] ?? "") === "") {
    return {
      ok: false,
      message: `Refusing to start: ${OPEN_ACCESS_VARIABLE}=1 turns off the access key, and only \`bun preview\` may set it. Unset it.`,
    };
  }
  return { ok: true, open: true };
}
