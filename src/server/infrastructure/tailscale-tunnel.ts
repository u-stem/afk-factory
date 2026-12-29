import type { PhoneTunnel } from "@/server/application/ports/phone-tunnel";
import { tailscaleState } from "@/server/infrastructure/tailscale-state";

// 1つのコマンドを待つ時間の上限(ミリ秒)。Tailscale のサービスが止まっていると、答えないことがある。
const TIMEOUT_MS = 3000;

/**
 * この Mac の Tailscale の様子を読む口を作る。
 *
 * 読むだけで、設定は変えない。Serve の設定には管理者の権限が要るので、利用者がターミナルで行う。
 * ほかの端末の一覧は要らないが、省かない。省くと(`--peers=false`)、1.100 より前の Tailscale は、持ち主のログイン名も答えない。
 *
 * @param command `tailscale` の絶対パス。undefined なら、入っていない。
 * @param socketPath デバイスの入口のソケットの絶対パス。
 * @param options `timeoutMs` は、1つのコマンドを待つ時間の上限(ミリ秒)。テストが縮める。
 */
export function createTailscaleTunnel(
  command: string | undefined,
  socketPath: string,
  options: { readonly timeoutMs?: number } = {},
): PhoneTunnel {
  const outputOf = async (path: string, args: readonly string[]) => {
    const child = Bun.spawn([path, ...args], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout: options.timeoutMs ?? TIMEOUT_MS,
      killSignal: "SIGKILL",
    });
    return new Response(child.stdout).text();
  };
  return {
    async read() {
      if (command === undefined) return { kind: "missing" };
      try {
        const [status, serve] = await Promise.all([
          outputOf(command, ["status", "--json"]),
          outputOf(command, ["serve", "status", "--json"]),
        ]);
        return tailscaleState(status, serve, socketPath);
      } catch {
        // コマンドがないときは、起動の時点で投げられる。
        return { kind: "missing" };
      }
    },
  };
}
