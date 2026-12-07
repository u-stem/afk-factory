import { isRequestFailure } from "@/client/lib/request-failure";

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

/** loader が呼ばれた理由。ルーターの `cause` と同じ。 */
export type LoadCause = "enter" | "stay" | "preload";

/**
 * 画面の loader を、読み直しの失敗で画面を替えないように包む。
 *
 * 読み直しが、要求そのものの失敗(`RequestFailure`)で終わったら、投げずに、最後に読めた値を返す。
 * 投げると、読み直すたびに、画面が一度エラーの画面に替わり、次に読めたときに戻る。ちらつきになるため(docs/ui/principles.md の「ちらつかせない」)。
 * 本文の読み取りの失敗や、コードの例外は、隠さずに投げる。サーバーの更新で形が合わなくなったことを、前の値で隠さないため。
 *
 * 前の値を返すのは、ルーターが `stay` で呼び、前の値が同じ入力(`keyOf` が同じ)のものだけ。
 * `stay` は、画面を開いたままの読み直しだけでなく、同じルートの別のパラメーターへの移動(項目 a から b へ)でも付く。そのため、`enter` かどうかには頼らない。
 * 投げる道では、いつも覚えた値を捨てる。b の失敗(エラーの画面)の後に a へ戻って失敗したとき、a の古い値でエラーの画面を隠さないため。
 *
 * 呼び出しは重なる。遅れて返った古い呼び出しが、新しい呼び出しの覚えた値と報告を上書きしないよう、書けるのは、いちばん新しい呼び出しだけにする。
 * 先読み(`preload`)は、画面を出している読み込みと関係がないので、覚えず、報告もせず、新しさにも数えない。
 *
 * 項目やプロダクトがない答え(`isMissing`)は、読めた答えなので、覚えた値を捨てる。次の失敗で、消えた項目の古い値を返さないため。
 *
 * @param options.read 値を読む関数。読めなければ投げる。
 * @param options.keyOf 入力から、同じ画面かを見分ける文字列を作る。
 * @param options.isMissing 読めた値が、ない項目の答えか。省くと、ない答えはない。
 * @param options.report 画面のルート(`route.id`)ごとに、覚えた値で答えているかを知らせる。読めたときと投げるときは false、覚えた値で答えたときは true。
 * @returns 入力と、ルーターの loader の引数(`cause` と `route`)を受け取り、値を返す関数。
 */
export function createReloadSafeLoader<I, T>(options: {
  read: (input: I) => Promise<T>;
  keyOf: (input: I) => string;
  isMissing?: (value: T) => boolean;
  report: (routeId: string, stale: boolean) => void;
}): (
  input: I,
  context: {
    readonly cause: LoadCause;
    readonly route: { readonly id: string };
  },
) => Promise<T> {
  let last: { readonly key: string; readonly value: T } | null = null;
  let generation = 0;
  return async (input, { cause, route }) => {
    if (cause === "preload") return options.read(input);
    generation += 1;
    const mine = generation;
    const isLatest = () => mine === generation;
    const key = options.keyOf(input);
    try {
      const value = await options.read(input);
      if (isLatest()) {
        last = options.isMissing?.(value) === true ? null : { key, value };
        options.report(route.id, false);
      }
      return value;
    } catch (error) {
      if (
        isRequestFailure(error) &&
        cause === "stay" &&
        last !== null &&
        last.key === key
      ) {
        if (isLatest()) options.report(route.id, true);
        return last.value;
      }
      if (isLatest()) {
        last = null;
        options.report(route.id, false);
      }
      throw error;
    }
  };
}
