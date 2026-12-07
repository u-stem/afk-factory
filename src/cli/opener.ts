import { parseBaseUrl } from "@/cli/client";

/** ブラウザを開いた結果。 */
export type OpenResult =
  | { readonly kind: "ok" }
  | { readonly kind: "unsupported"; readonly platform: string }
  | { readonly kind: "missing"; readonly command: string }
  | { readonly kind: "failed"; readonly command: string };

// OS ごとの、URL を既定のブラウザで開くコマンド。
const OPENERS: Readonly<Record<string, string>> = {
  darwin: "open",
  linux: "xdg-open",
};

// 開くコマンドの応答を待つ時間の上限(ミリ秒)。ブラウザそのものの終わりは待たない。
const OPEN_TIMEOUT_MS = 10_000;

/**
 * URL を、既定のブラウザで開く。
 *
 * 開くのは、ループバックの `http` の URL だけである。呼び出し側の誤りで、別の宛先を開かないための、最後の歯止めにする。
 * URL は、シェルを通さず、1つの引数として渡す。
 *
 * @param url 開く URL。
 * @param options OS の名前(`process.platform`)と、コマンドを探す環境変数。
 * @returns 開いた結果。
 * @throws {CliError} ループバックの `http` の URL でないとき(使い方の誤り)。
 */
export async function openUrl(
  url: string,
  options: {
    readonly platform: string;
    readonly env: Readonly<Record<string, string | undefined>>;
  },
): Promise<OpenResult> {
  parseBaseUrl(url);
  const command = OPENERS[options.platform];
  if (command === undefined) {
    return { kind: "unsupported", platform: options.platform };
  }
  try {
    const child = Bun.spawn([command, url], {
      env: options.env,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      timeout: OPEN_TIMEOUT_MS,
    });
    return (await child.exited) === 0
      ? { kind: "ok" }
      : { kind: "failed", command };
  } catch {
    // コマンドがない(PATH にない)ときは、起動の時点で投げられる。
    return { kind: "missing", command };
  }
}
