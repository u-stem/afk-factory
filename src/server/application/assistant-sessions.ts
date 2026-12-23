/** 1つの質問に答えるエージェントだけが道具を引ける、接続の値の集まり。 */
export type AssistantSessions = {
  /**
   * 質問のために、接続の値を作る。
   *
   * @returns 推測できない値。エージェントへ渡す。
   */
  open(): string;
  /**
   * 接続の値を、使えなくする。答え終えたか、止めたときに呼ぶ。もうなければ何もしない。
   *
   * @param token `open` が返した値。
   */
  close(token: string): void;
  /**
   * 接続の値が、開いている質問のものかを答える。回数には数えない。
   *
   * @param token 要求が持ってきた値。
   */
  isOpen(token: string): boolean;
  /**
   * 1回の呼び出しを数える。
   *
   * @param token 要求が持ってきた値。
   * @returns 引いてよければ `ok`。断るときは理由。
   */
  use(
    token: string,
  ):
    | { readonly ok: true }
    | { readonly ok: false; readonly reason: "unknown_session" | "call_limit" };
};

/**
 * 空の `AssistantSessions` を作る。メモリにだけ持ち、サーバーを起こし直すと消える。
 *
 * @param deps `nextToken` は、呼ぶたびに推測できない値を返す関数。`callLimit` は、1つの質問で引ける回数の上限。
 * @returns サーバーに1つだけ作り、質問に答える側と、道具の入口で共有する。
 */
export function createAssistantSessions(deps: {
  readonly nextToken: () => string;
  readonly callLimit: number;
}): AssistantSessions {
  // 値ごとの、引いた回数。
  const calls = new Map<string, number>();
  return {
    open() {
      const token = deps.nextToken();
      calls.set(token, 0);
      return token;
    },
    close(token) {
      calls.delete(token);
    },
    isOpen: (token) => calls.has(token),
    use(token) {
      const used = calls.get(token);
      if (used === undefined) return { ok: false, reason: "unknown_session" };
      if (used >= deps.callLimit) return { ok: false, reason: "call_limit" };
      calls.set(token, used + 1);
      return { ok: true };
    },
  };
}
