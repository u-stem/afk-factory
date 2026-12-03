import type { RateLimitInfo } from "@/server/application/ports/agent-runner";

/** ファクトリー専用のフォルダにある、エージェントのログインの状態。 */
type LoginStatus = {
  readonly loggedIn: boolean;
  /** ログインの期限。分からなければ null。 */
  readonly expiresAt: Date | null;
};

/** 着手してよいかを決めるための、ファクトリーの外の状態。 */
export interface FactoryStatus {
  /**
   * エージェントのログインの状態を読む。
   *
   * 例外は投げない。読めなければ、ログインしていないとみなす。
   *
   * @returns ログインしているかと、その期限。
   */
  login(): Promise<LoginStatus>;
  /**
   * 最後に記録した、利用の上限の状態を返す。
   *
   * @returns サーバーを起動してから、まだ記録していなければ null。
   */
  lastRateLimit(): RateLimitInfo | null;
  /**
   * 利用の上限の状態を、メモリに記録する。前の記録は捨てる。
   *
   * @param info エージェントが知らせた状態。
   */
  recordRateLimit(info: RateLimitInfo): void;
}
