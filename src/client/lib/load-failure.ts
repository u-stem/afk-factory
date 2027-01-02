/** 読めなかったこと。loader が、投げる代わりに返す(`failureAsValue`)。 */
export class LoadFailure {
  readonly error: unknown;

  constructor(error: unknown) {
    this.error = error;
  }
}

/**
 * 画面の loader を、読めなくても投げずに、読めなかったことを値で返すように包む。エラーの画面を、ルーターではなく、画面の枠が描くときに使う。
 *
 * 投げると、ルーターは、読み直しを頼まれるたびに、そのルートを初めて読む状態に戻す。骨組みを持つ画面では、エラーの画面と骨組みが、読み直しのたびに入れ替わる。
 * 値で返すと、読み直しが終わるまで、前の画面(エラーの画面)のまま待つ。
 *
 * ルーターは、投げられた失敗は覚えないが、値は、読めたものとして覚える。使う側で、離れた画面の分を捨てる(`router.clearCache`)。
 * 移動の合図(`redirect` と `notFound`)を投げる loader には使わない。合図まで、読めなかったことになるためである。
 *
 * @param load 包む loader。
 * @returns 同じ引数を受け取り、読めた値か、`LoadFailure` を返す loader。
 */
export function failureAsValue<C, T>(
  load: (context: C) => Promise<T>,
): (context: C) => Promise<T | LoadFailure> {
  return async (context) => {
    try {
      return await load(context);
    } catch (error) {
      return new LoadFailure(error);
    }
  };
}

/** ルーターのマッチのうち、読み終えた結果を選ぶのに使うもの。 */
type LoadedMatch<T> = {
  readonly status: string;
  readonly loaderData?: T | undefined;
};

/**
 * マッチから、読めた値を選ぶ。`useMatch` の `select` に使う。
 *
 * ルーターは、骨組みを残す間(`pendingMinMs`)にも、届いたものを `loaderData` に入れる。そのまま使うと、骨組みより先に出るので、読み終えた状態になるまでは返さない。
 *
 * @param match ルーターのマッチ。`status` は読み込みの状態、`loaderData` は loader が返したもの。
 * @returns 読めた値。読み終えていないときと、読めなかったときは undefined。
 */
export function loadedValue<T>({
  status,
  loaderData,
}: LoadedMatch<T | LoadFailure>): T | undefined {
  return status === "success" && !(loaderData instanceof LoadFailure)
    ? loaderData
    : undefined;
}

/**
 * マッチから、読めなかったことを選ぶ。待つところは、`loadedValue` と同じである。
 *
 * @param match ルーターのマッチ。`status` は読み込みの状態、`loaderData` は loader が返したもの。
 * @returns 読めなかったこと。読み終えていないときと、読めたときは undefined。
 */
export function loadedFailure({
  status,
  loaderData,
}: LoadedMatch<unknown>): LoadFailure | undefined {
  return status === "success" && loaderData instanceof LoadFailure
    ? loaderData
    : undefined;
}
