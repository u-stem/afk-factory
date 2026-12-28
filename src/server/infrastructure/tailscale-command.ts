import type { PhoneTunnelState } from "@/server/application/ports/phone-tunnel";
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
 * Tailscale の様子を次へ進めるために、利用者がターミナルで流すコマンド。
 *
 * - `not_served`: 入口を Tailscale につなぐ。1回だけ流す
 * - `public`: 公開をやめる。Serve と Funnel の設定は、すべて消える
 * - `shared`: 今の設定を見る。何を外すかは、利用者が決める
 *
 * ソケットへつなぐ設定と、設定を消すことには、管理者の権限が要る。サーバーは、権限を求めず、代わりに流すこともしない。
 *
 * @param kind 今の様子。
 * @param command `resolveTailscaleCommand` が見つけたコマンド。
 * @param socketPath スマホの入口のソケットの絶対パス。
 * @returns コマンドで進められない様子なら null。
 */
export function phoneTunnelCommand(
  kind: PhoneTunnelState["kind"],
  command: string,
  socketPath: string,
): string | null {
  const tailscale = quoted(command);
  switch (kind) {
    case "not_served":
      return `sudo ${tailscale} serve --bg ${quoted(`unix:${socketPath}`)}`;
    case "public":
      return `sudo ${tailscale} funnel reset`;
    case "shared":
      return `${tailscale} serve status`;
    case "missing":
    case "signed_out":
    case "no_owner":
    case "no_https":
    case "ready":
      return null;
  }
}
