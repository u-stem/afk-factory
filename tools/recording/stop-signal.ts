/**
 * 録画のコマンドを途中で止める合図を作り、合図が来たら待つのをやめる。
 */

import { RECORDING_LIMITS } from "@/server/domain/recording";

// ファクトリーが止める時間より短くして、自分で片づけて終わる。SIGKILL で止められると、見本の一時フォルダが残る。
const CLEANUP_MS = 20_000;

/** コマンドが、自分で止まるまでの時間。 */
export const TIME_LIMIT_MS = RECORDING_LIMITS.capMs - CLEANUP_MS;

/**
 * シグナルを受けたときと、時間の上限に達したときに出る合図を作る。
 *
 * 受け口を付けると、シグナルで終わる既定の動きがなくなる。終わらないかもしれない待ちは、`unlessStopped` で包む。
 *
 * @param source シグナルを受けるもの。コマンドでは `process` を渡す。
 * @param limitMs 時間の上限。
 * @returns 止める合図。理由に、止めた原因の `Error` が入る。
 */
export function createStopSignal(
  source: Pick<NodeJS.EventEmitter, "on">,
  limitMs: number = TIME_LIMIT_MS,
): AbortSignal {
  const stop = new AbortController();
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    source.on(name, () => stop.abort(new Error(`Stopped by ${name}.`)));
  }
  setTimeout(
    () => stop.abort(new Error(`Not finished in ${limitMs / 1000} s.`)),
    limitMs,
  );
  return stop.signal;
}

/**
 * 止める合図が来たら、`work` の終わりを待たずに失敗にする。
 *
 * @param signal 止める合図。
 * @param work 待つ処理。合図が来ても、処理そのものは止めない。
 * @returns `work` の結果。
 * @throws 合図が来たときは、合図の理由。
 */
export async function unlessStopped<T>(
  signal: AbortSignal,
  work: Promise<T>,
): Promise<T> {
  const { promise, reject } = Promise.withResolvers<never>();
  const stop = () => reject(signal.reason);
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  try {
    return await Promise.race([work, promise]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}
