/**
 * アクセスキーを求めない起動の指定。
 *
 * 見本の画面(`bun preview`)だけが使う。見本は、使い捨ての DB と偽の道具で動き、開いてすぐ見られる必要があるため。
 */

/**
 * `1` にすると、API と MCP の入口がアクセスキーを求めない。本番モードでは使えない。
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
 *
 * @param env 環境変数。
 * @param development 開発モードか。`serve()` の `development` と同じ判定を渡す。
 * @returns 起動してよいなら `ok: true` と、鍵を求めないか(`open`)。
 *   本番モードで `1` が指定されたら `ok: false` と、英語のメッセージ。
 */
export function resolveOpenAccess(
  env: Readonly<Record<string, string | undefined>>,
  development: boolean,
): OpenAccess {
  if (env[OPEN_ACCESS_VARIABLE] !== "1") return { ok: true, open: false };
  if (development) return { ok: true, open: true };
  return {
    ok: false,
    message: `Refusing to start in production mode: ${OPEN_ACCESS_VARIABLE}=1 turns off the access key. Unset it. Only \`bun preview\` uses it.`,
  };
}
