/** 起動1回の、テレメトリの送り先の持ち主。送られた記録を、どの実行のどの起動に結ぶかを決める。 */
export type AgentTelemetryLaunch = {
  /** 起動する実行の ID。 */
  readonly runId: string;
  /** 起動の鍵。`run_launches.telemetry_key` に書く値と同じ。 */
  readonly launchKey: string;
};

/** エージェントが、テレメトリを送るための合図(トークン)を持つ、起動ごとの集まり。 */
export type AgentTelemetrySessions = {
  /**
   * 起動のためにトークンを作る。
   *
   * エージェントを起動する直前に呼ぶ。起動が終わったら、`close` で閉じる。
   *
   * @param launch トークンを結ぶ、実行と起動の鍵。
   * @returns 推測できないトークン。エージェントへ渡す。
   */
  open(launch: AgentTelemetryLaunch): string;
  /**
   * トークンを閉じる。以降は、そのトークンで送られた記録を受けない。
   *
   * @param token `open` が返したトークン。知らないトークンなら、何もしない。
   */
  close(token: string): void;
  /**
   * トークンが結ぶ起動を返す。何度呼んでもよい。
   *
   * @param token 要求の `Authorization` ヘッダーから取った値。
   * @returns 閉じていないトークンなら、実行と起動の鍵。それ以外は null。
   */
  use(token: string): AgentTelemetryLaunch | null;
  /**
   * トークンの起動が受けたイベントの数を、足して数える。
   *
   * 重なったイベントも数える。数えるのは、受けて調べる手間を縛るためである。
   * 上限を超えたら、トークンを閉じる。以降の送信は、`use` が断る。
   *
   * @param token `open` が返したトークン。
   * @param events 今回受けたイベントの数。
   * @param limit 1つの起動が受けてよい数の上限。
   * @returns 上限の中なら true。トークンを知らないか、上限を超えて閉じたら false。
   */
  receive(token: string, events: number, limit: number): boolean;
  /**
   * トークンの起動が受けた要求を、1回として数える。
   *
   * 本文を読む前に呼ぶ。残す候補でない記録だけを送り続ける要求も、この数で止めるため。
   * 上限を超えたら、トークンを閉じる。超えた要求も、断る。
   *
   * @param token `open` が返したトークン。
   * @param limit 1つの起動が受けてよい要求の上限。
   * @returns 上限の中なら true。トークンを知らないか、上限を超えて閉じたら false。
   */
  admit(token: string, limit: number): boolean;
};

/**
 * 空の `AgentTelemetrySessions` を作る。メモリにだけ持ち、サーバーを起こし直すと消える。
 *
 * 起動の間だけ生きる。起動が終われば閉じるので、長く残らない。
 *
 * @param deps.nextToken 呼ぶたびに、推測できない値を返す関数。
 * @returns サーバーに1つだけ作り、トークンを渡す側と、受ける側で共有する。
 */
export function createAgentTelemetrySessions(deps: {
  readonly nextToken: () => string;
}): AgentTelemetrySessions {
  const sessions = new Map<
    string,
    {
      readonly launch: AgentTelemetryLaunch;
      received: number;
      requests: number;
    }
  >();
  return {
    open(launch) {
      const token = deps.nextToken();
      sessions.set(token, { launch, received: 0, requests: 0 });
      return token;
    },
    close(token) {
      sessions.delete(token);
    },
    use(token) {
      return sessions.get(token)?.launch ?? null;
    },
    admit(token, limit) {
      const session = sessions.get(token);
      if (session === undefined) return false;
      session.requests += 1;
      if (session.requests > limit) {
        sessions.delete(token);
        return false;
      }
      return true;
    },
    receive(token, events, limit) {
      const session = sessions.get(token);
      if (session === undefined) return false;
      session.received += events;
      if (session.received > limit) {
        sessions.delete(token);
        return false;
      }
      return true;
    },
  };
}
