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
  /**
   * この役割の費用の合計(米ドル)。終えたセッションの分(`settledCostUsd`)と、いまのセッションの合計の和である。
   * 実行の費用(`Run.costUsd`)は、主のセッションの分と、これらの合計である。
   */
  readonly costUsd: number;
  /** 終えたセッションの費用の合計(米ドル)。新しいセッションで始め直したときに、それまでの `costUsd` を写す。 */
  readonly settledCostUsd: number;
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
  /**
   * セッションと、実行の費用と動いた時間の合計を、1つのトランザクションで書く。
   *
   * 起動1回の分を、実行の合計とセッションの行の両方に入れる。片方だけが書かれると、次に読み戻すときに、同じ分を二重に数えるか、落とすため。
   * 途中で失敗したら、どちらも書かない。
   *
   * @param session 書くセッション。同じ実行の同じ役割の行があれば、置き換える。
   * @param totals 実行に書く、費用(米ドル)と動いた時間(ミリ秒)の合計。
   */
  saveWithRunTotals(
    session: RunSession,
    totals: { readonly costUsd: number; readonly activeMs: number },
  ): void;
}
