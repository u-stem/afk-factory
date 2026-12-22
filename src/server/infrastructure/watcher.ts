import { logError as logFailure } from "@/server/infrastructure/error-log";

/**
 * 見張りの1回を、サーバー全体の決まりに合わせる口。どちらも省ける。
 *
 * どの見張りにも同じ決まりを掛けるため、見張りごとには書かず、作り口(`main.ts`)で1つに決めて渡す。
 */
export type WatcherGate = {
  /**
   * 真なら、この回を始めない。
   *
   * 間隔の回(`tick`)は、捨てる。次のタイマーの回が、そのときの状態で、もう一度決める。
   * 頼み(`request`)は、1つだけ覚える。飛ばさなくなった後の最初の機会(`flush`)に、1回だけ流す。
   * 人の操作が出した頼みを、次の間隔(長いと5分)まで失わないため。
   */
  readonly skip?: () => boolean;
  /**
   * 回が始まったことを数える。返す関数を、回が終わったときに呼ぶ。失敗した回も、終わりに呼ぶ。
   *
   * 更新の前の確かめが、見張りの回の途中を、動いているとみなすために使う。
   */
  readonly begin?: () => () => void;
};

/**
 * 定期に呼ぶ見張りと、すぐ流してほしい頼みを、受ける。
 *
 * - `tick`: 定期のタイマーから呼ぶ。前の回が終わっていなければ、その回は飛ばす
 * - `request`: 「今の状態で、もう一度流してほしい」という頼み。前の回が終わっていなければ、その回の直後に1回だけ流す
 *
 * `request` は、流している間に起きた変更を、読み落とさないために使う。
 * 流している間に何回頼まれても、直後の1回にまとめる。その1回の間に、また頼まれれば、さらに1回流す。
 * 失敗してもサーバーは止めず、`Failed to <label>:` で記録して、頼まれていれば続けて流す。
 * 口(`gate`)が飛ばすと言う間は、回を始めない。流している回は止めない。
 * 飛ばしている間に来た頼みは、1つだけ覚える。飛ばさなくなったら、呼び出し側が `flush` で流す。
 * 解ける時刻を知るタイマーは、ここには持たない。
 *
 * @param label 失敗の記録に入れる、仕事の名前。動詞から始める英語の句。
 * @param task 1回分の仕事。
 * @param logError 失敗の記録の出し先。省くと `error-log.ts` の `logError`。テストが差し替える。
 * @param gate 回を始めるかと、回を数えるかの口。省くと、いつも始め、数えない。
 * @returns タイマーから呼ぶ `tick` と、頼みを受ける `request` と、覚えた頼みを流す `flush`。どれも仕事の終わりを待たずに返る。
 *   `flush` は、覚えた頼みがあり、口が飛ばさず、流していなければ、1回だけ流す。何度呼んでも、それ以上は流さない。
 */
export function createRequestableWatcher(
  label: string,
  task: () => Promise<void>,
  logError: (message: string, error: unknown) => void = logFailure,
  gate: WatcherGate = {},
): {
  readonly tick: () => void;
  readonly request: () => void;
  readonly flush: () => void;
} {
  let running = false;
  // 流していない間に頼まれたことと、流している間に頼まれたことの、両方をここに覚える。
  let requested = false;
  const skipping = () => gate.skip?.() === true;
  const run = () => {
    running = true;
    // 回が始まれば、それより前の頼みに応えたことになる。回の間に来た頼みは、この後に立てる。
    requested = false;
    const end = gate.begin?.();
    // 仕事は、その場で始める。約束を返す前に投げても、失敗として扱い、`running` を立てたままにしない。
    new Promise<void>((resolve) => {
      resolve(task());
    })
      .catch((error: unknown) => {
        logError(`Failed to ${label}:`, error);
      })
      // 記録の出し先が投げても、見張りを止めず、拾われない失敗も残さない。
      .catch(() => undefined)
      .finally(() => {
        running = false;
        end?.();
        // 続けて流す回も、同じ口を通る。飛ばすなら、頼みは覚えたままにする。
        if (requested && !skipping()) run();
      });
  };
  return {
    tick: () => {
      if (!running && !skipping()) run();
    },
    request: () => {
      if (running || skipping()) requested = true;
      else run();
    },
    flush: () => {
      if (requested && !running && !skipping()) run();
    },
  };
}

/**
 * 定期に呼ぶ見張りの1回を流す関数を作る。
 *
 * 失敗してもサーバーは止めず、`Failed to <label>:` で記録して、次の回にまた試す。
 * 前の回が終わっていなければ、その回は飛ばす。遅い gh などで、同じ仕事を重ねて動かさないため。
 * 流している間の頼みを、直後に流し直したいときは、`createRequestableWatcher` を使う。
 *
 * @param label 失敗の記録に入れる、仕事の名前。動詞から始める英語の句。
 * @param task 1回分の仕事。
 * @param logError 失敗の記録の出し先。省くと `error-log.ts` の `logError`。テストが差し替える。
 * @param gate 回を始めるかと、回を数えるかの口(`createRequestableWatcher` と同じ)。
 * @returns タイマーから呼ぶ関数。仕事の終わりを待たずに返る。
 */
export function createWatcher(
  label: string,
  task: () => Promise<void>,
  logError: (message: string, error: unknown) => void = logFailure,
  gate: WatcherGate = {},
): () => void {
  return createRequestableWatcher(label, task, logError, gate).tick;
}
