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
const APP = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
const CANDIDATES = [
  "/opt/homebrew/bin/tailscale",
  "/usr/local/bin/tailscale",
  APP,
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

const START_SERVICE = "sudo brew services start tailscale";

/**
 * Tailscale の様子を次へ進めるために、利用者がターミナルで流すコマンド。
 *
 * - `missing`: Homebrew で入れて、動かす
 * - `not_running`: 動かす。Homebrew の Tailscale は、Mac を起動し直しても動くよう、サービスとして動かす
 * - `signed_out`: ログインする。ログインの URL は、ターミナルに出る
 * - `no_owner`: ログアウトする。タグは、ログインし直すまで外れない。次は `signed_out` になり、ログインのコマンドを出す
 * - `not_served`: 入口を Tailscale につなぐ。1回だけ流す
 * - `public`: 公開をやめる。Serve と Funnel の設定は、すべて消える
 * - `shared`: 今の設定を見る。何を外すかは、利用者が決める
 *
 * 設定を変えることには、管理者の権限が要る。サーバーは、権限を求めず、代わりに流すこともしない。
 * `afktory setup` は、`missing`、`not_running`、`signed_out`、`not_served` の写し(`src/cli/setup/phone-commands.ts`)を、利用者の端末で動かす。
 *
 * @param kind 今の様子。
 * @param command `resolveTailscaleCommand` が見つけたコマンド。見つからなければ undefined。
 * @param socketPath デバイスの入口のソケットの絶対パス。
 * @returns コマンドで進められない様子なら null。
 */
export function phoneTunnelCommand(
  kind: PhoneTunnelState["kind"],
  command: string | undefined,
  socketPath: string,
): string | null {
  if (kind === "missing") return `brew install tailscale && ${START_SERVICE}`;
  if (command === undefined) return null;
  const tailscale = quoted(command);
  switch (kind) {
    case "not_running":
      return command === APP ? "open -a Tailscale" : START_SERVICE;
    case "signed_out":
      return `sudo ${tailscale} up`;
    case "no_owner":
      return `sudo ${tailscale} logout`;
    case "not_served":
      return `sudo ${tailscale} serve --bg ${quoted(`unix:${socketPath}`)}`;
    case "public":
      return `sudo ${tailscale} funnel reset`;
    case "shared":
      return `${tailscale} serve status`;
    case "no_https":
    case "ready":
      return null;
  }
}
