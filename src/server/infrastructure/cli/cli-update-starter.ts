import type {
  UpdateStart,
  UpdateStarter,
} from "@/server/application/ports/update-starter";
import { COMMAND_NAME } from "@/server/domain/app-name";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

// 出力の大きさの上限(バイト)。登録の結果を数行書くだけなので、これを超える出力は読まない。
const MAX_OUTPUT_BYTES = 16 * 1024;

// 画面に出す理由の長さの上限(文字)。
const REASON_LIMIT = 300;

// 標準エラーの1行目を、理由にする。`afktory:` で始まる行の、その先の文である。
// 制御に使える文字は、画面に渡す前に除く。
function reasonOf(stderr: string): string | undefined {
  const first = stderr.trim().split("\n", 1).join("");
  const text = first
    .replace(new RegExp(String.raw`^${COMMAND_NAME}:\s*`), "")
    // oxlint-disable-next-line no-control-regex -- 端末の制御に使える文字を除く
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
  return text === "" ? undefined : text.slice(0, REASON_LIMIT);
}

/**
 * 自分のチェックアウトの `bin/afktory` を子のプロセスで動かして、更新を始める実装を作る。
 *
 * 動かすのは `afktory update --background --server-pid <このサーバーの pid>` だけである。
 * `--background` は、更新を、サーバーとは別の launchd の job に登録して、すぐ返る。
 * 更新そのもの、入れる版の選び方、止めてよいかの確かめは、CLI にあり、ここには書かない。
 * CLI は、自分がサービスの pid と違えば、何も変えずに断る。手で動かしたサーバーは、サービスを更新できない。
 * 子は作業として数えない(`background`)。数えると、動いている作業が終わるのを待つ更新が、自分を待つ。
 * 子は、更新の登録が済めば終わる。時間切れと、`registry` の `stopAll` で、孫まで止まる。
 * 失敗(起動できない、時間切れ、終了コードが 0 でない)は、投げずに、理由の1行を返す。
 *
 * @param options CLI は実行ファイルの絶対パス。`cwd` はチェックアウトの絶対パス。
 *   `env` は子に渡す環境変数のすべて。`pid` はこのサーバーの pid。`timeoutMs` は登録を諦めるまでのミリ秒。
 *   `registry` は子の止め方を登録する先。`log` は失敗の理由の出し先。
 */
export function createCliUpdateStarter(options: {
  readonly cli: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly pid: number;
  readonly timeoutMs: number;
  readonly registry: ProcessRegistry;
  readonly log: (message: string) => void;
}): UpdateStarter {
  const fail = (log: string, message: string): UpdateStart => {
    options.log(log);
    return { ok: false, message };
  };
  return {
    start: async () => {
      const result = await runCommandResult(
        [
          options.cli,
          "update",
          "--background",
          "--server-pid",
          String(options.pid),
        ],
        {
          cwd: options.cwd,
          env: options.env,
          timeoutMs: options.timeoutMs,
          maxStdoutBytes: MAX_OUTPUT_BYTES,
          registry: options.registry,
          background: true,
        },
      );
      if (typeof result === "string") {
        return fail(
          `The update did not start: ${result}.`,
          "更新を始める CLI が動かないか、時間内に終わりませんでした。",
        );
      }
      if (result.exitCode !== 0) {
        const reason = reasonOf(result.stderr);
        return fail(
          `The update did not start: the CLI exited with ${result.exitCode}.`,
          reason ??
            `更新を始められませんでした（終了コード ${result.exitCode}）。`,
        );
      }
      return { ok: true };
    },
  };
}
