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

// 見る相手がいなくなった書き込みの失敗か。`EIO` は閉じた端末、`EPIPE` は先に閉じた読み手である。
function isReaderGone(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error.code === "EIO" || error.code === "EPIPE")
  );
}

/**
 * 見る相手がいなくなった書き込みの失敗で、プロセスを失敗にしない。
 *
 * 端末を閉じると、書き込みは `EIO` で失敗する。流れの `error` に聞き手がなければ、投げ直されて、終了コードが 1 になる。
 * 見る相手がいないだけで、操作の結果は変わらないので、捨てる。
 * `afktory list | head` のように、読み手が先に閉じたとき(標準出力の `EPIPE`)は、静かに終了コード 0 で終える。
 * 終わらせてはならない操作が動いている間は、どの失敗でも終えない。
 * ほかの標準出力の失敗(ディスクがいっぱいなど)は、結果を書けていないので、投げ直す。
 *
 * @param streams 標準出力と標準エラー。
 * @param process プロセスの状態。
 */
export function tolerateOutputErrors(
  streams: { readonly stdout: OutputStream; readonly stderr: OutputStream },
  process: Process,
): void {
  streams.stdout.on("error", (error) => {
    if (process.guarded() || error.code === "EIO") return;
    if (error.code !== "EPIPE") throw error;
    process.exit(0);
  });
  // 標準エラーが閉じたときは、読み手のいない結果を出し続けても、害はない。聞き手を置くだけでよい。
  streams.stderr.on("error", () => {});
}

/**
 * 見る相手がいなくなった書き込みが投げても、呼び出し側に伝えない書き込み口にする。
 *
 * 終わらせてはならない操作が動いている間は、どの失敗も伝えない。
 *
 * @param stream 書き込み先の流れ。
 * @param guarded 終わらせてはならない操作が動いているか。
 */
export function quietWriter(
  stream: { readonly write: (text: string) => unknown },
  guarded: () => boolean,
): (text: string) => void {
  return (text) => {
    try {
      stream.write(text);
    } catch (error) {
      if (!guarded() && !isReaderGone(error)) throw error;
    }
  };
}
