import {
  isRequestFailure,
  isServerUnreachable,
} from "@/client/lib/request-failure";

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
 * 読めた内容を覚えておく画面の数。loader ごとに数える。
 *
 * 更新の間に行き来するのは、直前に見ていた画面である。開いたままのタブのメモリーを増やし続けないよう、古いものから忘れる。
 */
export const RECENT_SCREENS = 50;

/**
 * 画面の loader を、サーバーが止まっている間も、読み直しの失敗でも、画面をエラーに替えないように包む。
 *
 * 読み直しが、要求そのものの失敗(`RequestFailure`)で終わったら、投げずに、最後に読めた値を返す。
 * 投げると、読み直すたびに、画面が一度エラーの画面に替わり、次に読めたときに戻る。ちらつきになるため(docs/ui/principles.md の「ちらつかせない」)。
 * 本文の読み取りの失敗や、コードの例外は、隠さずに投げる。サーバーの更新で形が合わなくなったことを、前の値で隠さないため。
 *
 * サーバーにつながらないとき(`isServerUnreachable`)は、画面を開くときも、投げない。更新でサーバーが止まるのは、ふつう数秒だけのため。
 * 前に開いた画面(`keyOf` が同じ)は、そのとき読めた値を返す。初めて開く画面は、つながるまで待つ(`retry`)。
 * サーバーが答えているときは、前の値を使わず、いつも読む。古い内容が一度出てから替わると、ちらつくため。
 *
 * サーバーが答えた失敗(500 など)で前の値を返すのは、ルーターが `stay` で呼び、今出している画面と同じ入力のものだけ。
 * `stay` は、画面を開いたままの読み直しだけでなく、同じルートの別のパラメーターへの移動(項目 a から b へ)でも付く。そのため、`enter` かどうかには頼らない。
 * b の失敗(エラーの画面)の後に a へ戻って失敗したときは、a の古い値でエラーの画面を隠さない。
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
 * @param options.retry サーバーにつながらなかった読み出しを、つながるまでやり直す関数(`createReachableRetry`)。
 * @returns 入力と、ルーターの loader の引数(`cause`、`route`、`abortController`)を受け取り、値を返す関数。
 */
export function createReloadSafeLoader<I, T>(options: {
  read: (input: I) => Promise<T>;
  keyOf: (input: I) => string;
  isMissing?: (value: T) => boolean;
  report: (routeId: string, stale: boolean) => void;
  retry: (read: () => Promise<T>, signal: AbortSignal) => Promise<T>;
}): (
  input: I,
  context: {
    readonly cause: LoadCause;
    readonly route: { readonly id: string };
    readonly abortController: { readonly signal: AbortSignal };
  },
) => Promise<T> {
  const recent = createRecent<T>(RECENT_SCREENS);
  // 今出している画面の入力。エラーの画面を出している間は null。
  let shown: string | null = null;
  // つながるのを待ったが、つながらなかった画面の入力。その読み直しでは、もう長く待たない。
  let gaveUpOn: string | null = null;
  let generation = 0;

  return async (input, { cause, route, abortController }) => {
    if (cause === "preload") return options.read(input);
    generation += 1;
    const mine = generation;
    const isLatest = () => mine === generation;
    const key = options.keyOf(input);
    const read = () => options.read(input);

    const remembered = (error: unknown) => {
      const isReload = cause === "stay" && shown === key;
      return isServerUnreachable(error) || (isReload && isRequestFailure(error))
        ? recent.get(key)
        : undefined;
    };
    const waits = (error: unknown) =>
      isServerUnreachable(error) && !(cause === "stay" && gaveUpOn === key);
    const accept = (value: T) => {
      if (!isLatest()) return value;
      const missing = options.isMissing?.(value) === true;
      if (missing) recent.forget(key);
      else recent.remember(key, value);
      shown = missing ? null : key;
      gaveUpOn = null;
      options.report(route.id, false);
      return value;
    };
    const refuse = (error: unknown) => {
      if (!isLatest()) return;
      if (!isRequestFailure(error)) recent.forget(key);
      shown = null;
      gaveUpOn = isServerUnreachable(error) ? key : null;
      options.report(route.id, false);
    };

    try {
      return accept(await read());
    } catch (error) {
      const previous = remembered(error);
      if (previous !== undefined) {
        if (isLatest()) {
          shown = key;
          options.report(route.id, true);
        }
        return previous.value;
      }
      if (!waits(error)) {
        refuse(error);
        throw error;
      }
    }
    try {
      return accept(await options.retry(read, abortController.signal));
    } catch (error) {
      refuse(error);
      throw error;
    }
  };
}

// 画面ごとの読めた値を、新しく読んだものから `limit` 個だけ覚える入れ物。値が undefined でも見分けられるよう、包んで返す。
function createRecent<T>(limit: number) {
  const values = new Map<string, { readonly value: T }>();
  return {
    get: (key: string) => values.get(key),
    forget: (key: string) => {
      values.delete(key);
    },
    remember: (key: string, value: T) => {
      // 入れ直して、並びの末尾(いちばん新しい所)へ移す。
      values.delete(key);
      values.set(key, { value });
      for (const oldest of values.keys()) {
        if (values.size <= limit) break;
        values.delete(oldest);
      }
    },
  };
}
