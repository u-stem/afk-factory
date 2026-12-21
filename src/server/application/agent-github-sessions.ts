/**
 * エージェントが GitHub で読める範囲を、狭める印。コードを動かすレビューの実行だけが持つ。
 *
 * コードを動かす実行は、Bash を持つ。PR の会話は、ほかの人が書ける文なので、そのまま読ませれば、
 * ほかの人の文が、コマンドを動かせるエージェントに届く。そのため、読める PR を、レビューする1つに絞り、
 * その会話は、ログインしているユーザーが書いたものだけにする。
 */
export type AgentGithubScope = {
  /** 読める PR の番号。ほかの PR と、Issue は読めない。 */
  readonly pullRequestNumber: number;
  /** 読める PR の ID(GraphQL のノードの ID)。読む前に、本文の編集と先頭のコミットを確かめるために使う。 */
  readonly pullRequestId: string;
  /** レビューが取り出した、PR の先頭のコミット。PR の先頭が、これと変わったら、PR を読ませない。 */
  readonly headSha: string;
  /** ログインしているユーザーの GitHub のログイン名。会話のコメントとレビューは、このユーザーが書いたものだけを返す。 */
  readonly viewerLogin: string;
};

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
   * @param scope 読める範囲を狭める印。省くと、リポジトリの PR と Issue をすべて読める。
   * @param reviewedPullRequest 読むだけのレビューの実行が、レビューする PR の番号。
   *   省くと、この実行には、書き込めない人の文を外さずに読める PR がない。`scope` とは重ねない。
   *   `scope` は、この実行を1つの PR とユーザーの文に狭める印で、これは、1つの PR だけを外さずに読ませる印である。
   * @returns 推測できないトークン。エージェントへ渡す。
   */
  open(
    runId: string,
    repository: string,
    scope?: AgentGithubScope,
    reviewedPullRequest?: number,
  ): string;
  /**
   * トークンで、1回の呼び出しを数える。
   *
   * 実行が動いていなければ、そのトークンは忘れる。呼び出しの上限に達していれば、数えずに断る。
   *
   * @param token `open` が返したトークン。
   * @returns 読んでよければ、リポジトリと、範囲を狭める印(なければ null)と、レビューする PR の番号(なければ null)。
   *   断るときは、理由。
   */
  use(token: string):
    | {
        readonly ok: true;
        readonly repository: string;
        readonly scope: AgentGithubScope | null;
        readonly reviewedPullRequest: number | null;
      }
    | { readonly ok: false; readonly reason: "unknown_session" | "call_limit" };
  /**
   * トークンの実行が、範囲を狭められているかを見る。呼び出しの回数には数えない。
   *
   * ツールを並べる前に、どの道具を渡すかを決めるために使う。上限に達していても、答える。
   * 実行が動いていなくても、トークンは忘れずに残す。忘れるのは `use` と `open` だけである。
   * 渡さなかった道具の呼び出しは、`use` に届かないので、上限に数えない。何も読まないので、これでよい。
   *
   * @param token `open` が返したトークン。
   * @returns 使えるトークンなら、実行の ID、リポジトリ、範囲を狭める印(なければ null)と、レビューする PR の番号(なければ null)。
   *   使えなければ `ok: false`。
   */
  peek(token: string):
    | {
        readonly ok: true;
        readonly runId: string;
        readonly repository: string;
        readonly scope: AgentGithubScope | null;
        readonly reviewedPullRequest: number | null;
      }
    | { readonly ok: false };
};

type Session = {
  readonly runId: string;
  readonly repository: string;
  readonly scope: AgentGithubScope | null;
  readonly reviewedPullRequest: number | null;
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
    open(runId, repository, scope, reviewedPullRequest) {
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
      sessions.set(token, {
        runId,
        repository,
        scope: scope ?? null,
        reviewedPullRequest: reviewedPullRequest ?? null,
        calls,
      });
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
      return {
        ok: true,
        repository: session.repository,
        scope: session.scope,
        reviewedPullRequest: session.reviewedPullRequest,
      };
    },
    peek(token) {
      const session = sessions.get(token);
      if (session === undefined || !deps.isActive(session.runId)) {
        return { ok: false };
      }
      return {
        ok: true,
        runId: session.runId,
        repository: session.repository,
        scope: session.scope,
        reviewedPullRequest: session.reviewedPullRequest,
      };
    },
  };
}
