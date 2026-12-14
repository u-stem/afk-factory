import type { SecondarySessionRole } from "@/server/domain/run-session";

/**
 * 実行が、主のセッションのほかに持つセッション1つの記録。
 *
 * 主のセッションは、実行の行(`Run.sessionId`)が持つ。ここには、役割を持つセッションだけが入る。
 */
export type RunSession = {
  readonly runId: string;
  readonly role: SecondarySessionRole;
  /** 起動時に知らされたセッションの ID。知らされる前に終わった起動だけなら null。 */
  readonly sessionId: string | null;
  /** セッションの費用の合計(米ドル)。実行の費用(`Run.costUsd`)は、主のセッションの分と、これらの合計である。 */
  readonly costUsd: number;
  /** このセッションの起動に使った時間の合計(ミリ秒)。実行の動いた時間(`Run.activeMs`)にも含まれる。 */
  readonly activeMs: number;
};

/** 実行ごとの、役割を持つセッションの保存先。 */
export interface RunSessionRepository {
  /**
   * 実行が持つ、役割を持つセッションを読む。
   *
   * @param runId 実行の ID。
   * @returns 役割の順に並べたセッション。なければ空。
   */
  list(runId: string): readonly RunSession[];
  /**
   * セッションを書く。同じ実行の同じ役割の行があれば、置き換える。
   *
   * 実行ごとに、役割ごとに1つだけ持つ。
   *
   * @param session 書く値。
   */
  save(session: RunSession): void;
}
