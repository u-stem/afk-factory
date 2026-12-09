import type { ChangeRequest } from "@/server/domain/change-request";

/** 依頼を出すときに決まる値。実行を始めていないので、`runId` と `withdrawnAt` は持たない。 */
export type NewChangeRequest = Pick<
  ChangeRequest,
  "id" | "workItemId" | "originRunId" | "entries" | "requestedAt"
>;

/**
 * 修正依頼の保存先。
 *
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。黙って行を飛ばさない。
 * 中身のない依頼の行も、正しくない行として扱う。
 */
export interface ChangeRequestRepository {
  /**
   * 依頼を、中身と一緒に追加する。実行を始めておらず、取り下げてもいない依頼として書く。
   *
   * 依頼と中身は、1つのトランザクションで書く。中身の並び順は、渡した順に 0 から振る。
   * 中身がない依頼は、書かずに例外を投げる。
   */
  add(request: NewChangeRequest): void;

  /**
   * 作業項目の、実行を始めていない、取り下げていない依頼を返す。なければ `undefined` を返す。
   *
   * 並んでいる依頼は、作業項目ごとに1件までである。DB の一意の制約が、2件目の追加を断る。
   */
  findQueued(workItemId: string): ChangeRequest | undefined;

  /**
   * 実行を始めた依頼を、その実行の ID で返す。
   *
   * 修正の実行が、何を頼まれたかを読むのに使う。
   *
   * @param runId 修正の実行の ID。
   * @returns 依頼。その実行を始めた依頼がなければ `undefined`。
   */
  findByRunId(runId: string): ChangeRequest | undefined;

  /**
   * すべての作業項目の、実行を始めていない、取り下げていない依頼を、依頼した時刻の古い順に返す。
   *
   * 依頼した時刻が同じなら、ID の順にする。実行を始めるかどうかは、呼ぶ側が項目の状態から決める。
   */
  listQueued(): readonly ChangeRequest[];

  /**
   * 作業項目の、実行を始めた依頼を返す。取り下げた依頼も含む。実行の画面が、実行ごとの依頼を読むのに使う。
   *
   * 順は、依頼した時刻の新しい順。時刻が同じなら、ID の大きい順にする。
   */
  listStartedByWorkItem(workItemId: string): readonly ChangeRequest[];

  /**
   * 作業項目の、実行を始めていない、取り下げていない依頼を、取り下げる。
   *
   * 確かめと書き込みは、1つの文で行う。実行を始めた依頼を、取り下げないため。
   *
   * @param workItemId 作業項目の ID。
   * @param at 取り下げた時刻。
   * @returns 取り下げたら true。取り下げる依頼がなければ false。
   */
  withdrawQueued(workItemId: string, at: Date): boolean;
}
