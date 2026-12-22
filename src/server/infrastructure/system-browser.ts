import type {
  BrowserOpener,
  OpenOutcome,
} from "@/server/application/ports/browser-opener";

// 開くコマンドを待つ時間の上限(ミリ秒)。`open` は、ブラウザに頼んだら、すぐ終わる。
const OPEN_TIMEOUT_MS = 5000;

/**
 * この Mac の既定のブラウザを開く口を作る。
 *
 * URL は、シェルを通さず、1つの引数として渡す。
 *
 * @param command `resolveOpenerCommand` が決めたコマンド。undefined なら、開けない。
 * @param options `timeoutMs` は、コマンドの終わりを待つ時間の上限(ミリ秒)。テストが縮める。
 */
export function createSystemBrowser(
  command: string | undefined,
  options: { readonly timeoutMs?: number } = {},
): BrowserOpener {
  return {
    async open(url): Promise<OpenOutcome> {
      if (command === undefined) return "unsupported";
      try {
        const child = Bun.spawn([command, url], {
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
          timeout: options.timeoutMs ?? OPEN_TIMEOUT_MS,
          killSignal: "SIGKILL",
        });
        return (await child.exited) === 0 ? "opened" : "failed";
      } catch {
        // コマンドがないときは、起動の時点で投げられる。
        return "failed";
      }
    },
  };
}
