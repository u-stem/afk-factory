/** 書き込み先の流れ。`process.stdout` と `process.stderr` が満たす。 */
type OutputStream = {
  readonly on: (
    event: "error",
    listener: (error: NodeJS.ErrnoException) => void,
  ) => unknown;
  readonly write: (text: string) => unknown;
};

/** `tolerateOutputErrors` が使う、プロセスの状態。 */
type Process = {
  /** サービスを外してから起こすまでの間のように、途中で終わらせてはならない操作が動いているか。 */
  readonly guarded: () => boolean;
  readonly exit: (code: number) => void;
};

/**
 * 標準出力と標準エラーの書き込みの失敗で、プロセスを終えない。
 *
 * 端末を閉じると、書き込みは `EIO` で失敗する。流れの `error` に聞き手がなければ、投げ直されて、終了コードが 1 になる。
 * 見せるものが失敗しても、操作の結果は変わらないので、失敗は捨てる。
 * 例外は、`afkctl list | head` のように、読み手が先に閉じたとき(標準出力の `EPIPE`)である。
 * これは、静かに終了コード 0 で終える。ただし、終わらせてはならない操作が動いている間は、終えない。
 *
 * @param streams 標準出力と標準エラー。
 * @param process プロセスの状態。
 */
export function tolerateOutputErrors(
  streams: { readonly stdout: OutputStream; readonly stderr: OutputStream },
  process: Process,
): void {
  streams.stdout.on("error", (error) => {
    if (error.code === "EPIPE" && !process.guarded()) process.exit(0);
  });
  // 標準エラーが閉じたときは、読み手のいない結果を出し続けても、害はない。聞き手を置くだけでよい。
  streams.stderr.on("error", () => {});
}

/**
 * 書き込みが投げても、呼び出し側に伝えない書き込み口にする。
 *
 * @param stream 書き込み先の流れ。
 */
export function quietWriter(stream: {
  readonly write: (text: string) => unknown;
}): (text: string) => void {
  return (text) => {
    try {
      stream.write(text);
    } catch {
      // 端末が閉じた後の書き込みは、見せる相手がいないので、捨てる。
    }
  };
}
