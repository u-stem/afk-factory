/**
 * 隣のタブの中身を、開く前に読んで、開くときに渡すための入れ物を作る。
 *
 * ルーターの先読みは使わない。親のルートの loader まで動き、関係のないものまで読み直すため。
 *
 * @param options.now 今の時刻(ミリ秒)。
 * @param options.maxAgeMs 読んだものを、読み直さずに渡してよい長さ。
 * @returns `read` は、読んで覚える。読めなければ、投げずに undefined で解決する。
 *   `take` は、覚えたものを1回だけ渡す。鍵が違うか、古ければ undefined。次の読み直しでは、サーバーから読ませるため、渡したら忘れる。
 */
export function createLoadedAhead<T>(options: {
  readonly now: () => number;
  readonly maxAgeMs: number;
}) {
  let last:
    | { readonly key: string; readonly value: T; readonly readAt: number }
    | undefined;
  return {
    async read(key: string, load: () => Promise<T>): Promise<T | undefined> {
      try {
        const value = await load();
        last = { key, value, readAt: options.now() };
        return value;
      } catch {
        // 読めなくても、開くときに、ふつうに読む。
        return undefined;
      }
    },
    take(key: string): T | undefined {
      const kept = last;
      last = undefined;
      return kept?.key === key &&
        options.now() - kept.readAt <= options.maxAgeMs
        ? kept.value
        : undefined;
    },
  };
}
