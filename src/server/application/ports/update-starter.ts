/** 更新を始めようとした結果。`message` は、始められなかった理由の1行。 */
export type UpdateStart =
  { readonly ok: true } | { readonly ok: false; readonly message: string };

/**
 * 更新を始める口。
 *
 * 更新そのものは、サーバーとは別のプロセスが行う。ここは、それを登録して、すぐ返る。
 * 方法は、実装が決める。ユースケースは、始められたかだけを知る。
 */
export type UpdateStarter = {
  /**
   * 更新を始める。入れる版は、始めた時点の最新のリリースで、呼ぶ側は決めない。
   *
   * @returns 始められたか。投げない。
   */
  readonly start: () => Promise<UpdateStart>;
};
