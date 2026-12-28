import type { FinishedScope } from "@/server/domain/finished-scope";

/** 終わったタスクを、仕事ごとに読む口。 */
export interface FinishedWorkSource {
  /**
   * 終わった(完了か中止の)タスクを持つ仕事の ID を、最後に終わった新しい順に `limit` 件まで返す。
   *
   * サブタスクは、親と合わせて1つの仕事にし、親の ID を返す。親がまだ終わっていなくても、中止でも、同じである。
   * 親が削除されているか、親とプロダクトが違うサブタスクは、それだけで1つの仕事にする。
   * 時刻が同じなら、番号の大きい順にする。
   *
   * @param query.productId 絞るプロダクトの ID(効いているプロダクトで比べる)。undefined なら絞らない。
   * @param query.scope 数えるタスクの範囲(`FINISHED_SCOPES`)。
   */
  listFinishedWorkIds(query: {
    readonly limit: number;
    readonly productId: string | undefined;
    readonly scope: FinishedScope;
  }): readonly string[];
}
