import type { WorkspaceMeter } from "@/server/application/ports/data-location";
import { childEnv } from "@/server/infrastructure/process/child-env";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommand } from "@/server/infrastructure/process/spawn-command";

// 1行は「<1024バイト単位の数>\t<パス>」。パスに空白があっても、タブの前だけを読む。
const SIZE_LINE = /^(\d+)\t/;

/**
 * `du -sk` の出力から、合計の大きさを求める。
 *
 * `du` は、読めないものがあって 0 以外で終わっても、読めた分の行を出す。大きさの行だけを数え、ほかの行(エラーの文)は読み飛ばす。
 *
 * @param stdout `du -sk` の標準出力。
 * @returns 合計(バイト)。大きさの行がなければ null。
 */
export function parseDiskUsage(stdout: string): number | null {
  let kilobytes = 0;
  let lines = 0;
  for (const line of stdout.split("\n")) {
    const match = SIZE_LINE.exec(line);
    if (match?.[1] === undefined) continue;
    kilobytes += Number(match[1]);
    lines += 1;
  }
  return lines === 0 ? null : kilobytes * 1024;
}

/**
 * フォルダの合計の大きさを `du -sk` で測る `WorkspaceMeter` を作る。
 *
 * ファイルが多い(30万ファイルで、コールドで約5秒)ので、サーバーの event loop を止めないよう、子のプロセスに任せる。
 * フォルダが、ほかの場所へのシンボリックリンクでも、中身を測る(`-H`。macOS と GNU の `du` の両方にある)。
 * 数えるのは、使っている量(ブロック単位)である。Finder の「情報を見る」の「ディスク上のサイズ」と同じ見方になる。
 * 時間の上限を超えたら、`du` をプロセスグループごと止めて null を返す。
 * 子は、作業として数えない(`background`)。更新を待たせず、サーバーを止めるときには止まる。
 *
 * @param options `dirs` は測るフォルダの絶対パス。`env` は、`PATH` などを子に写す元のサーバーの環境。
 *   `timeoutMs` は上限(ミリ秒)。`registry` があれば、止め方を登録する。
 *   `command` は、フォルダの前に置く引数。省くと `/usr/bin/du -H -sk` で、テストだけが替える。
 * @returns 大きさを測る ports の実装。
 */
export function createWorkspaceMeter(options: {
  readonly dirs: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs: number;
  readonly registry?: ProcessRegistry | undefined;
  readonly command?: readonly string[];
}): WorkspaceMeter {
  const command = options.command ?? ["/usr/bin/du", "-H", "-sk"];
  return {
    async measure(): Promise<number | null> {
      const outcome = await runCommand([...command, ...options.dirs], {
        cwd: "/",
        env: childEnv(options.env, {}),
        timeoutMs: options.timeoutMs,
        registry: options.registry,
        background: true,
      });
      return outcome === undefined ? null : parseDiskUsage(outcome.stdout);
    },
  };
}
