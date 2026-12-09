/** 実行の中のエージェントが、GitHub を読むための合図(トークン)を持つ、実行ごとの集まり。 */
export type AgentGithubSessions = {
  /**
   * 実行のためにトークンを作る。同じ実行の前のトークンは、使えなくなる。
   *
   * 前のトークンが数えた呼び出しの回数は、新しいトークンが引き継ぐ。
   * 動いていないほかの実行のトークンは、ここで忘れる。忘れた実行は、次に作るときに、回数を数え直す。
   *
   * @param runId 実行の ID。
   * @param repository 実行が作業するリポジトリの `owner/name`。エージェントは、このリポジトリしか読めない。
   * @returns 推測できないトークン。エージェントへ渡す。
   */
  open(runId: string, repository: string): string;
  /**
   * トークンで、1回の呼び出しを数える。
   *
   * 実行が動いていなければ、そのトークンは忘れる。呼び出しの上限に達していれば、数えずに断る。
   *
   * @param token `open` が返したトークン。
   * @returns 読んでよければ、リポジトリ。断るときは、理由。
   */
  use(
    token: string,
  ):
    | { readonly ok: true; readonly repository: string }
    | { readonly ok: false; readonly reason: "unknown_session" | "call_limit" };
};

type Session = {
  readonly runId: string;
  readonly repository: string;
  calls: number;
};

/**
 * 空の `AgentGithubSessions` を作る。メモリにだけ持ち、サーバーを起こし直すと消える。
 *
 * @param deps.nextToken 呼ぶたびに、推測できない値を返す関数。
 * @param deps.isActive 実行の流れが動いているか(`RunControl.isActive`)。
 * @param deps.callLimit 1つのトークンで、読める回数の上限。
 * @returns サーバーに1つだけ作り、トークンを渡す側と、読む側で共有する。
 */
export function createAgentGithubSessions(deps: {
  readonly nextToken: () => string;
  readonly isActive: (runId: string) => boolean;
  readonly callLimit: number;
}): AgentGithubSessions {
  const sessions = new Map<string, Session>();

  return {
    open(runId, repository) {
      // 同じ実行の前のトークンが残っていれば、数えた回数を引き継ぐ。
      // 止めて再開するたびに、上限まで読み直せないようにするため。
      let calls = 0;
      for (const [token, session] of sessions) {
        if (session.runId === runId) calls = session.calls;
        if (session.runId === runId || !deps.isActive(session.runId)) {
          sessions.delete(token);
        }
      }
      const token = deps.nextToken();
      sessions.set(token, { runId, repository, calls });
      return token;
    },
    use(token) {
      const session = sessions.get(token);
      if (session === undefined)
        return { ok: false, reason: "unknown_session" };
      if (!deps.isActive(session.runId)) {
        sessions.delete(token);
        return { ok: false, reason: "unknown_session" };
      }
      if (session.calls >= deps.callLimit) {
        return { ok: false, reason: "call_limit" };
      }
      session.calls += 1;
      return { ok: true, repository: session.repository };
    },
  };
}
