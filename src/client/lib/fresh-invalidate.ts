import type { AnyRouter } from "@tanstack/react-router";

/**
 * 頼んだ後に読んだデータを必ず出す `invalidate` を作る。
 *
 * ルーターの `invalidate` は、読み込みの途中に呼ぶと、新しく読まずに、その読み込みの結果を使う。
 * その読み込みがデータを変える前に始まっていると、消した行などが、画面に残る。
 * そのため、途中の読み込みが終わるのを待ってから、読み直す。待つ間に何度頼まれても、読み直すのは1回である。
 *
 * @param router 元のルーター。
 * @returns 元と同じ形の `invalidate`。条件を付けた頼みは、待たずに、元の `invalidate` へそのまま渡す。
 */
export function createFreshInvalidate(
  router: Pick<AnyRouter, "invalidate" | "latestLoadPromise">,
): AnyRouter["invalidate"] {
  const reload = router.invalidate;
  // 途中の読み込みの後に始める読み直し。始めたら空に戻す。その後の頼みは、始めた読み直しの終わりを待つ。
  let waiting: Promise<void> | null = null;
  const invalidate: AnyRouter["invalidate"] = (options) => {
    const running = router.latestLoadPromise;
    if (running === undefined || options !== undefined) return reload(options);
    waiting ??= running.then(() => {
      waiting = null;
      // 待つ間に、別の画面への移動などの読み込みが始まっていれば、それも待つ。
      return invalidate();
    });
    return waiting;
  };
  return invalidate;
}
