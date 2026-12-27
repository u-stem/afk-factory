import { VERSION_OVERRIDE_VARIABLE } from "@/server/infrastructure/git/version-override";

/**
 * `tailscale` を差し替える環境変数。`bun preview` と e2e が、偽のコマンドを渡すために使う。
 *
 * 値は、実行ファイルの絶対パスである。本物のファクトリーは、この変数を使わない。
 *
 * `src/` の外では、偽物の環境(`tools/fakes/`)だけが使う。knip は `src/` しか見ないので、`@public` で伝える。
 *
 * @public
 */
export const TAILSCALE_PATH_VARIABLE = "AFK_FACTORY_TAILSCALE_PATH";

// サービスの PATH は、入れたときのシェルのものなので、後から入れた Tailscale が見えない。よく入る場所を、絶対パスで見る。
// Homebrew(Apple シリコンと Intel)と、Mac のアプリの順である。
const CANDIDATES = [
  "/opt/homebrew/bin/tailscale",
  "/usr/local/bin/tailscale",
  "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
] as const;

/**
 * この Mac の `tailscale` を探す。
 *
 * 版を固定したサーバー(`bun preview` と e2e)は、偽のコマンドを渡されなければ、入っていないものとする。
 * 利用者の Tailscale の名前とログイン名を、見本の画面に出さないためである。
 *
 * @param env 環境変数。空文字は、ないものとみなす。
 * @param exists ファイルがあるかを答える関数。
 * @returns コマンドの絶対パス。入っていなければ undefined。
 */
export function resolveTailscaleCommand(
  env: Readonly<Record<string, string | undefined>>,
  exists: (path: string) => boolean,
): string | undefined {
  const given = env[TAILSCALE_PATH_VARIABLE];
  if (given !== undefined && given !== "") return given;
  const fixedVersion = env[VERSION_OVERRIDE_VARIABLE];
  if (fixedVersion !== undefined && fixedVersion !== "") return undefined;
  return CANDIDATES.find(exists);
}

const quoted = (value: string) =>
  /^[\w./:-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;

/**
 * 入口を Tailscale につなぐために、利用者がターミナルで1回だけ流すコマンド。
 *
 * ソケットへつなぐ設定には、管理者の権限が要る。サーバーは、権限を求めず、代わりに流すこともしない。
 *
 * @param command `resolveTailscaleCommand` が見つけたコマンド。
 * @param socketPath スマホの入口のソケットの絶対パス。
 */
export function phoneServeCommand(command: string, socketPath: string): string {
  return `sudo ${quoted(command)} serve --bg ${quoted(`unix:${socketPath}`)}`;
}
