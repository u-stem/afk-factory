import type { LoadCause } from "@/client/lib/last-good-loader";

/** 前もって読んだ内容を、読み直さずに使う長さ(ミリ秒)。開いた直後に見える内容が、これより大きくは古くならないようにする。 */
export const READ_AHEAD_MAX_AGE_MS = 60 * 1000;

/** 画面ごとに覚えておく内容の数。絞り方の違う一覧などを、行き来できるようにする。 */
const KEPT_PER_ROUTE = 5;

/** 使う側が読む、ルーターの loader の引数。 */
type LoaderContext = {
  readonly cause: LoadCause;
  /** 別の読み込みが始まると、止める合図が出る。 */
  readonly abortController: Pick<AbortController, "signal">;
};

type Kept<T> = {
  readonly value: T;
  /** 読み始めた順。遅れて返った古い答えで、新しい答えを上書きしないために持つ。 */
  readonly order: number;
  /** 読み始めたときの、変更の数。 */
  readonly changes: number;
  readonly readAt: number;
};

/** 前もって読んでいる途中のもの。 */
type ReadingAhead = {
  readonly key: string;
  /** 読み始めたときの、変更の数。 */
  readonly changes: number;
  /** 読み終わり。読めなくても、投げずに終わる。 */
  readonly done: Promise<void>;
};

/**
 * デバイスの画面を、前に読めた内容ですぐ開き、裏で読み直すための入れ物を作る。
 *
 * デバイスは、通信をまたいで Mac のサーバーから読むので、画面を移るたびに答えを待つと、待ちが見える。
 * Mac の画面では、答えが数ミリ秒で届くので、いつも読んでから開く(`enabled` を偽にする)。
 *
 * 前に読めた内容を使うのは、読み始めてから今までに、この画面が何も変えていないときだけである。変えた後に、変える前の内容を見せないため。
 * 使ったときは、`refresh` で読み直しを頼む。
 *
 * @param options.enabled デバイスの画面か。偽なら、loader をそのまま使う。
 * @param options.changes この画面が、変える要求を送り始めたか、送り終えた回数。
 * @param options.refresh 今の読み込みが終わった後に、画面を読み直す関数。
 * @param options.now 今の時刻(ミリ秒)。
 */
export function createKeptScreens(options: {
  readonly enabled: boolean;
  readonly changes: () => number;
  readonly refresh: () => void;
  readonly now: () => number;
}) {
  const aheads: (() => void)[] = [];

  return {
    /**
     * loader を、前に読めた内容で先に答えるように包む。
     *
     * 前の内容で答えるのは、次の2つのときである。
     * - 画面を開くとき。前もって読んでいる途中なら、その答えが届くのを待つ
     * - 読み直しの途中で、ほかの画面へ移り始めたとき。移る先が、読み直しの終わりを待たないようにするため
     *
     * @param load 包む loader。
     * @param screen.keyOf 同じ画面かを見分ける文字列を作る。省くと、いつも同じ画面とみなす。
     * @param screen.whenKept 前の内容で答えるときに、値に印を付ける。省くと、そのまま返す。
     * @param screen.ahead 開く前に読んでおくなら、そのときの loader の引数を作る。
     * @returns ルーターに渡す loader。
     */
    keep<C extends LoaderContext, T>(
      load: (context: C) => Promise<T>,
      screen: {
        readonly keyOf?: (context: C) => string;
        readonly whenKept?: (value: T) => T;
        readonly ahead?: () => C;
      } = {},
    ): (context: C) => Promise<T> {
      if (!options.enabled) return load;
      const { keyOf = () => "", whenKept = (value: T) => value } = screen;
      const kept = new Map<string, Kept<T>>();
      let started = 0;
      let readingAhead: ReadingAhead | undefined;

      async function read(context: C): Promise<T> {
        const key = keyOf(context);
        const changes = options.changes();
        started += 1;
        const order = started;
        const value = await load(context);
        if ((kept.get(key)?.order ?? 0) < order) {
          // 入れ直して、並びの末尾(いちばん新しい所)へ移す。
          kept.delete(key);
          kept.set(key, { value, order, changes, readAt: options.now() });
          for (const oldest of kept.keys()) {
            if (kept.size <= KEPT_PER_ROUTE) break;
            kept.delete(oldest);
          }
        }
        return value;
      }

      function unchanged(context: C): Kept<T> | undefined {
        const last = kept.get(keyOf(context));
        return last?.changes === options.changes() ? last : undefined;
      }

      function answerWith(last: Kept<T>): T {
        options.refresh();
        return whenKept(last.value);
      }

      // 前もって読んでいる途中に開いたら、その答えを待って使う。初めから読み直すと、もう届くものを、もう一度待つため。
      // 届いた後に開いたときと同じく、裏で読み直す。
      // 読めなかったときと、待つ間にこの画面が何かを変えたときは、ふつうに読む。
      async function open(context: C): Promise<T> {
        const coming = readingAhead;
        if (
          coming?.key === keyOf(context) &&
          coming.changes === options.changes()
        ) {
          await coming.done;
          const arrived = unchanged(context);
          if (arrived !== undefined) return answerWith(arrived);
        }
        return read(context);
      }

      const { ahead } = screen;
      if (ahead !== undefined) {
        aheads.push(() => {
          const context = ahead();
          const last = unchanged(context);
          const isNew =
            last !== undefined &&
            options.now() - last.readAt <= READ_AHEAD_MAX_AGE_MS;
          if (readingAhead !== undefined || isNew) return;
          const changes = options.changes();
          // 読めなければ、次の機会にまた読む。開くときに、ふつうに読む。
          const done = read(context).then(
            () => undefined,
            () => undefined,
          );
          readingAhead = { key: keyOf(context), changes, done };
          void done.then(() => {
            readingAhead = undefined;
          });
        });
      }

      return async (context) => {
        const last = unchanged(context);
        if (context.cause === "enter" && last !== undefined) {
          return answerWith(last);
        }
        const { signal } = context.abortController;
        const cutShort = Promise.withResolvers<T>();
        const onAbort = () => {
          const before = unchanged(context);
          if (before !== undefined) cutShort.resolve(answerWith(before));
        };
        signal.addEventListener("abort", onAbort, { once: true });
        try {
          return await Promise.race([
            context.cause === "enter" ? open(context) : read(context),
            cutShort.promise,
          ]);
        } finally {
          signal.removeEventListener("abort", onAbort);
        }
      };
    },

    /** 開く前に読んでおく画面のうち、内容がないか、古いものを読む。 */
    readAhead(): void {
      for (const ahead of aheads) ahead();
    },
  };
}
