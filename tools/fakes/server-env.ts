import { join } from "node:path";

import { CLI_PATH_VARIABLE } from "@/server/infrastructure/cli/release-watch-config";
import { VERSION_OVERRIDE_VARIABLE } from "@/server/infrastructure/git/version-override";
import { REGISTRY_URL_VARIABLE } from "@/server/infrastructure/npm/registry-url";
import { SBX_PATH_VARIABLE } from "@/server/infrastructure/sandbox/sbx-command";
import { OPENER_PATH_VARIABLE } from "@/server/infrastructure/system-browser-config";
import { TAILSCALE_PATH_VARIABLE } from "@/server/infrastructure/tailscale-command";

// サーバーに写す、呼び出し側の環境の変数。
// ほかの変数(利用者のトークンや、afktory の設定)は渡さない。サーバーと偽物が、利用者のものに触れないため。
const PASSED_VARIABLES = ["PATH", "HOME", "USER", "LANG", "TMPDIR", "SHELL"];

// サイドバーの上端に出る、サーバーの版。チェックアウトの状態に画面が左右されないよう、git を読ませず、決まった値を渡す。
const FIXED_VERSION = `v0.2.0@${"0123456789abcdef".repeat(2)}01234567`;

/**
 * 使い捨ての置き場を指す、サーバーの環境変数を作る。
 *
 * サーバーは子に `PATH` などの一部しか渡さないが、子の偽物も同じ PATH の先頭から見つかる。
 *
 * @param root 使い捨ての置き場。DB、データの置き場、ログインのフォルダを、この中に置く。
 * @param fakesBin 偽の claude、codex、gh、git の包み、CLI、ブラウザを開く `open`、`sbx` を置いたフォルダ。PATH の先頭に足す。
 *   偽の CLI、`open`、`sbx` は、ここから見つけて、サーバーに渡す。
 * @param parent 呼び出し側の環境(`process.env`)。許した変数だけを写す。
 * @param network 偽のレジストリの URL と、外への通信の見張りの URL(`fake-registry.ts`)。
 * @param port サーバーが待ち受けるポート。省くと、OS が選ぶ空きポートにする。
 * @returns サーバーに渡す環境変数のすべて。
 */
export function serverEnv(
  root: string,
  fakesBin: string,
  parent: Readonly<Record<string, string | undefined>>,
  network: { readonly registryUrl: string; readonly guardUrl: string },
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
    DATABASE_PATH: join(root, "afktory.db"),
    // 複製と実行のフォルダも、普段使うデータの置き場に作らず、使い捨ての一時フォルダに置く。
    // 偽の CLI は、更新の記録を、`XDG_DATA_HOME` の隣のこのフォルダに書く(`tools/fakes/fakes.ts`)。2つは、並べておく。
    AFKTORY_DATA_DIR: join(root, "data"),
    // ログインのフォルダ(`CLAUDE_CONFIG_DIR`)を、利用者のデータの置き場から外す。設定画面のログインのコマンドにも、この場所が出る。
    XDG_DATA_HOME: join(root, "xdg"),
    // サーバーの版は、手元のチェックアウトの状態に頼らず、決まった値にする。
    [VERSION_OVERRIDE_VARIABLE]: FIXED_VERSION,
    // 新しい版の見張りは、偽の CLI で動かす。本物の CLI は、本物の HOME の launchd と、動かしているチェックアウトを読むため、いつも偽物を渡す。
    [CLI_PATH_VARIABLE]: join(fakesBin, "afktory"),
    // サインインで画面を開くのは、偽の `open` である。利用者のブラウザは、開かない。
    [OPENER_PATH_VARIABLE]: join(fakesBin, "open"),
    // デバイスの入口は、偽の Tailscale で確かめる。利用者の Tailscale の名前とログイン名は、読まない。
    [TAILSCALE_PATH_VARIABLE]: join(fakesBin, "tailscale"),
    // 実行の VM は、偽の sbx が答える。利用者の Docker のログインと VM には、触れない。
    [SBX_PATH_VARIABLE]: join(fakesBin, "sbx"),
    // 本物の claude、gh、git より先に、偽物を見つけさせる。
    PATH: `${fakesBin}:${parent.PATH ?? ""}`,
    // npm のレジストリは、手元の偽物に向ける。追加した依存の確認が、本物のレジストリに出ないため。
    [REGISTRY_URL_VARIABLE]: network.registryUrl,
    // それでも外へ出ようとした通信は、見張りに届かせて、失敗にする。
    HTTP_PROXY: network.guardUrl,
    HTTPS_PROXY: network.guardUrl,
    ALL_PROXY: network.guardUrl,
    // 偽のレジストリは、経由先から外す。手元のアドレスは、書き方が1つではないので、IPv6 の `[::1]` と `::1` も外す。
    // Bun が、どの書き方で `NO_PROXY` を照らすかは、使う側の実装次第なので、両方を並べる。
    NO_PROXY: "127.0.0.1,localhost,[::1],::1",
  };
}
