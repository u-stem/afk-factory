import type { RateLimitInfo } from "@/server/application/ports/agent-runner";

/** ファクトリー専用のフォルダにある、エージェントのログインの状態。 */
export type LoginStatus = {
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
   * 例外は投げない。
   *
   * @param timeoutMs 読むのを諦めるミリ秒。省くと、実装の既定の長さ。画面の応答のように、待てる長さが決まっているときに渡す。
   * @returns ログインしているかと、その期限。claude を起動できなかったか、時間内に答えなかったときは `undefined`。
   *   答えが読めても形が合わなければ、ログインしていないとみなす。
   */
  login(timeoutMs?: number): Promise<LoginStatus | undefined>;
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
   * 利用の上限の状態を、メモリに記録する。
   *
   * 状態と解除の時刻は、前の記録を捨てて新しいものにする。
   * 枠は、名前ごとに重ねる。新しい知らせが載せなかった枠は、解除の前なら、前の記録のまま残す。
   * 1つの知らせが、持つ枠をすべて載せるとは限らないため。
   * 受け取った時刻(`RateLimitInfo.observedAt`)が、記録より古い知らせは、無視する。
   * 同じ時刻なら、後から書いた知らせが勝つ。
   * 複数の実行の知らせが、受け取った順と違う順で届いても、新しい状態を古い状態で消さないため。
   *
   * @param info エージェントが知らせた状態。
   */
  recordRateLimit(info: RateLimitInfo): void;
}
