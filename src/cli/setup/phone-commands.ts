import { shellWord } from "@/cli/lib/shell";

/** この手順が動かすコマンドを持つ、Tailscale の様子。 */
export type CommandKind =
  "missing" | "not_running" | "signed_out" | "not_served";

const APP = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";

/**
 * `tailscale` がよく入る場所。先のものを使う。
 *
 * `src/server/infrastructure/tailscale-command.ts` の写しで、食い違いは `phone-commands-server-parity.small.test.ts` が見つける。
 * このファイルのほかの値も、同じである。
 */
export const TAILSCALE_PLACES = [
  "/opt/homebrew/bin/tailscale",
  "/usr/local/bin/tailscale",
  APP,
] as const;

const INSTALL = ["brew", "install", "tailscale"];
const START = ["sudo", "brew", "services", "start", "tailscale"];

/**
 * デバイスの入口のソケットの場所。
 *
 * @param dataHome サーバーのデータの置き場(`dataHomeOf`)。
 * @param port サーバーのポート。
 */
export function phoneSocketOf(dataHome: string, port: number): string {
  return `${dataHome}/phone/${port}.sock`;
}

/**
 * Tailscale の様子を次へ進めるコマンド。前から順に動かす。
 *
 * @param kind 今の様子。
 * @param tailscale `tailscale` の絶対パス。`missing` では使わない。
 * @param socket デバイスの入口のソケットの絶対パス。
 * @returns コマンドごとの、道具の名前と引数。シェルは通さない。
 */
export function phoneCommands(
  kind: CommandKind,
  tailscale: string,
  socket: string,
): readonly (readonly string[])[] {
  switch (kind) {
    case "missing":
      return [INSTALL, START];
    case "not_running":
      return tailscale === APP ? [["open", "-a", "Tailscale"]] : [START];
    case "signed_out":
      return [["sudo", tailscale, "up"]];
    case "not_served":
      return [["sudo", tailscale, "serve", "--bg", `unix:${socket}`]];
  }
}

/**
 * コマンドを、利用者に見せる1行にする。シェルに貼っても、同じことが起きる。
 *
 * @param commands `phoneCommands` の答え。
 */
export function commandText(commands: readonly (readonly string[])[]): string {
  return commands
    .map((command) => command.map(shellWord).join(" "))
    .join(" && ");
}
