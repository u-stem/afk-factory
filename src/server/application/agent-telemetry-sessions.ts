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
  const sessions = new Map<string, AgentTelemetryLaunch>();
  return {
    open(launch) {
      const token = deps.nextToken();
      sessions.set(token, launch);
      return token;
    },
    close(token) {
      sessions.delete(token);
    },
    use(token) {
      return sessions.get(token) ?? null;
    },
  };
}
