/**
 * 画面を移る途中か。読み直し(`router.invalidate()`)は、位置を変えないので、含めない。
 *
 * 移り先の読み込みを待つ間、ルーターは前の画面を出したまま、移り先の位置(`location`)だけを先に進める。
 * 読み込みが終わると、解決済みの位置(`resolvedLocation`)が追いつく。最初の読み込みが終わるまでは、解決済みの位置がない。
 *
 * @param location ルーターの今の位置の `href`。
 * @param resolvedLocation 描き終えた位置の `href`。最初の読み込みが終わる前は undefined。
 * @returns 移り先を待っているか、最初の読み込みを待っていれば true。
 */
export function isNavigating(
  location: string,
  resolvedLocation: string | undefined,
): boolean {
  return location !== resolvedLocation;
}

/**
 * 今描いている画面の位置。ルーターの `matchRoute` が見る位置と、同じ決め方である。
 *
 * 移り先の読み込みを待つ間は、前の画面が出ているので、解決済みの位置である。
 * 移り先の骨組みが出ると、読み込みが終わる前でも、移り先の位置になる。
 *
 * @param state ルーターの状態。
 */
export function drawnLocation<T>(state: {
  readonly isLoading: boolean;
  readonly location: T;
  readonly resolvedLocation?: T | undefined;
}): T {
  return state.isLoading
    ? (state.resolvedLocation ?? state.location)
    : state.location;
}

/**
 * 移り先を待つ間、上端の線の代わりに、移り先の骨組みが出るか。
 *
 * 骨組みが出るルートは、`pendingComponent` を持つ。骨組みは、ルートの枠が描くこともあるので、中身は問わない。
 *
 * どちらも、待ちが同じだけ続いたときに出る。両方を出さないよう、待ち始めから、移り先のルートで決める。
 * アプリの最上位のレイアウトがまだ描かれていない間(最初の読み込み)は、骨組みを出せる場所がないので、線を出す。
 *
 * @param options.shellReady 最上位のルートの読み込みが済んでいるか。
 * @param options.targets 移り先に当たるルート。最上位から順に並ぶ。
 */
export function waitsInSkeleton({
  shellReady,
  targets,
}: {
  readonly shellReady: boolean;
  readonly targets: readonly {
    readonly options: { pendingComponent?: unknown };
  }[];
}): boolean {
  return (
    shellReady &&
    targets.some(({ options }) => options.pendingComponent !== undefined)
  );
}
