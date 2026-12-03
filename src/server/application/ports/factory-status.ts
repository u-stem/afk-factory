import type { RateLimitInfo } from "@/server/application/ports/agent-runner";

/** ファクトリー専用のフォルダにある、エージェントのログインの状態。 */
type LoginStatus = {
  readonly loggedIn: boolean;
  /** ログインの期限。分からなければ null。 */
  readonly expiresAt: Date | null;
};

/** 記録した利用の上限の状態と、それを記録した時刻。 */
type RecordedRateLimit = {
  readonly info: RateLimitInfo;
  readonly recordedAt: Date;
};

/** 着手してよいかを決めるための、ファクトリーの外の状態。 */
export interface FactoryStatus {
  /**
   * エージェントのログインの状態を読む。
   *
   * 例外は投げない。読めなければ、ログインしていないとみなす。
   *
   * @param timeoutMs 読むのを諦めるミリ秒。省くと、実装の既定の長さ。画面の応答のように、待てる長さが決まっているときに渡す。
   * @returns ログインしているかと、その期限。
   */
  login(timeoutMs?: number): Promise<LoginStatus>;
  /**
   * 利用者がログインするために、端末で流すコマンドを返す。
   *
   * @returns ファクトリー専用のフォルダを指す、シェルにそのまま貼れる1行。
   */
  loginCommand(): string;
  /**
   * 最後に記録した、利用の上限の状態を返す。
   *
   * @returns 状態と、記録した時刻。サーバーを起動してから、まだ記録していなければ null。
   */
  lastRateLimit(): RecordedRateLimit | null;
  /**
   * 利用の上限の状態を、メモリに記録する。前の記録は捨てる。
   *
   * @param info エージェントが知らせた状態。
   */
  recordRateLimit(info: RateLimitInfo): void;
}
