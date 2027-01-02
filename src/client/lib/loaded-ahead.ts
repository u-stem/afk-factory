/**
 * 隣のタブの中身を、開く前に読んで、開くときに渡すための入れ物を作る。
 *
 * 見えていた隣と、着いた後の中身を、同じにするために使う。着いてから読むと、読み終わるまで待たせるか、中身が入れ替わって見える。
 * ルーターの先読みは使わない。親のルートの loader まで動き、関係のないものまで読み直すため。
 *
 * @param options.changes この画面が、変える要求を送り始めたか、送り終えた回数。
 * @param options.refresh 今の読み込みが終わった後に、画面を読み直す関数。
 * @returns `read` は、読んで覚える。
 *   `take` は、覚えたものを1回だけ渡し、読み直しを頼む。次は、サーバーから読ませるため、渡したら忘れる。
 *   鍵が違うときと、読み始めてからこの画面が何かを変えたときは、undefined。変えた後に、変える前の内容を見せないため。
 */
export function createLoadedAhead<T>(options: {
  readonly changes: () => number;
  readonly refresh: () => void;
}) {
  let last:
    | { readonly key: string; readonly value: T; readonly changes: number }
    | undefined;
  return {
    async read(key: string, load: () => Promise<T>): Promise<T> {
      const changes = options.changes();
      const value = await load();
      last = { key, value, changes };
      return value;
    },
    take(key: string): T | undefined {
      const ahead = last;
      last = undefined;
      if (ahead?.key !== key || ahead.changes !== options.changes()) {
        return undefined;
      }
      options.refresh();
      return ahead.value;
    },
  };
}
