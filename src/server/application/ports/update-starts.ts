/**
 * 更新を始めた版の記憶。
 *
 * 更新が失敗して元の版に戻ると、サーバーは起こし直され、メモリが消える。
 * 更新の記録(`UpdateRecords`)は、読めなくなることがある(書けなかった、知らない形に変わった)。
 * 同じ版の更新を、自動で繰り返さないために、始める前にタグを1つだけ残す。
 */
export type UpdateStarts = {
  /**
   * 最後に更新を始めた版のタグ。
   *
   * @returns タグ。まだ始めたことがなければ null。読めなければ投げる。
   */
  readonly lastTag: () => string | null;
  /**
   * 更新を始める前に、更新先のタグを残す。前のタグは消える。
   *
   * @param tag 更新先のタグ。
   * @throws 書けなかったとき。
   */
  readonly remember: (tag: string) => void;
};
