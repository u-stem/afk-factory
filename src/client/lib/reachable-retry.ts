import { isServerUnreachable } from "@/client/lib/request-failure";

/** サーバーにつながらない間、読み直すまでに置く間(ミリ秒)。戻ってから開くまでが、待たされたと感じない長さにする。 */
export const UNREACHABLE_RETRY_MS = 500;

/**
 * 画面を開くときに、サーバーにつながるのを、前の画面のまま待つ長さ(ミリ秒)。
 *
 * 更新でサーバーが止まるのは、ふつう数秒である。その間は、何も替えずに待てば、そのまま開ける。
 * これより長いと、押したのに動かないように見えるので、待っていることを伝える画面に替える。
 */
export const UNREACHABLE_WAIT_MS = 10 * 1000;

/**
 * サーバーにつながらなかった読み出しを、つながるまで、間を置いてやり直す関数を作る。
 *
 * サーバーが答えた失敗(500 など)では、やり直さない。待っても直らないため。
 *
 * @param deps.now 今の時刻(ミリ秒)を返す関数。
 * @param deps.sleep 渡した長さ(ミリ秒)だけ待つ関数。
 * @returns 読む関数と、移動が取り消されたことを伝える合図を受け取り、読めた値を返す関数。
 *   `UNREACHABLE_WAIT_MS` を過ぎるか、移動が取り消されたら、最後の失敗を投げる。
 */
export function createReachableRetry(deps: {
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
}) {
  return async <T>(read: () => Promise<T>, signal: AbortSignal): Promise<T> => {
    const deadline = deps.now() + UNREACHABLE_WAIT_MS;
    for (;;) {
      await deps.sleep(UNREACHABLE_RETRY_MS);
      try {
        return await read();
      } catch (error) {
        if (
          !isServerUnreachable(error) ||
          signal.aborted ||
          deps.now() >= deadline
        ) {
          throw error;
        }
      }
    }
  };
}
