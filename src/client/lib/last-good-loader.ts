/** `createLastGoodLoader` の答え。`stale` は、読めずに、最後に読めた値で答えたか。 */
export type LastGood<T> = {
  readonly value: T | null;
  readonly stale: boolean;
};

/**
 * 読めなくても投げず、最後に読めた値を返す loader を作る。
 *
 * ルートの loader が投げると、アプリ全体がエラーの画面になる。
 * ルートの loader は、作業項目の保存などで読み直すたびに動くので、読めなかった値と関係ない操作を巻き込まないようにする。
 *
 * @param read 値を読む関数。読めなければ投げる。
 * @returns 値を読む関数。読めた値を覚え、次に読めなかったときに返す。一度も読めていなければ `value` が null。
 *   `stale` は、読めずに、覚えた値で答えたときだけ true。出す値がないときは false にする(古い値を出していないため)。
 */
export function createLastGoodLoader<T>(
  read: () => Promise<T>,
): () => Promise<LastGood<T>> {
  let last: T | null = null;
  return async () => {
    try {
      last = await read();
      return { value: last, stale: false };
    } catch {
      // 読めなかったときは、最後に読めた値のまま返す。
      return { value: last, stale: last !== null };
    }
  };
}

/** loader が呼ばれた理由。ルーターの `cause` と同じ。`stay` は、今の画面を出したままの読み直し(`router.invalidate()` と 5 秒ごとの読み直し)。 */
export type LoadCause = "enter" | "stay" | "preload";

/**
 * 画面の loader を、読み直しの失敗で画面を替えないように包む。
 *
 * 今の画面を出したままの読み直し(`stay`)が失敗したら、投げずに、最後に読めた値を返す。
 * 投げると、読み直すたびに、画面が一度エラーの画面に替わり、次に読めたときに戻る。ちらつきになるため(docs/ui/principles.md の「ちらつかせない」)。
 * 画面を開くときの読み込み(`enter`)の失敗は、そのまま投げる。出す値が、まだないため。
 * 開くたびに覚えた値を捨て、前に見たときの古い値で、新しく開いた画面を埋めない。
 * 覚えるのは、最後に読めた1つだけで、同じ入力(`keyOf` が同じ)の読み直しだけに返す。
 * 項目がない(undefined)という答えは、読めた答えなので、返したら覚えた値を捨てる。次の失敗で、消えた項目の古い値を返さないため。
 * 通信の失敗でない答え(404 など)は、呼ぶ側が値で表し、ここでは扱わない。
 *
 * @param options.read 値を読む関数。読めなければ投げる。
 * @param options.keyOf 入力から、同じ画面かを見分ける文字列を作る。
 * @param options.report 画面のルート(`route.id`)ごとに、覚えた値で答えているかを知らせる。読めたときは false、覚えた値で答えたときは true。
 * @returns 入力と、ルーターの loader の引数(`cause` と `route`)を受け取り、値を返す関数。
 */
export function createReloadSafeLoader<I, T>(options: {
  read: (input: I) => Promise<T>;
  keyOf: (input: I) => string;
  report: (routeId: string, stale: boolean) => void;
}): (
  input: I,
  context: {
    readonly cause: LoadCause;
    readonly route: { readonly id: string };
  },
) => Promise<T> {
  let last: { readonly key: string; readonly value: T } | null = null;
  return async (input, { cause, route }) => {
    const key = options.keyOf(input);
    if (cause === "enter") last = null;
    try {
      const value = await options.read(input);
      if (cause !== "preload") {
        last = value === undefined ? null : { key, value };
      }
      options.report(route.id, false);
      return value;
    } catch (error) {
      if (cause === "stay" && last !== null && last.key === key) {
        options.report(route.id, true);
        return last.value;
      }
      options.report(route.id, false);
      throw error;
    }
  };
}
