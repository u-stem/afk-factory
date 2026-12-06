/** 実行ごとの場所(`<置き場>/<実行の ID>/`)を扱う。置き場は、実装の実行(`<runs>`)と読むだけの実行(`<read-only>`)で分ける。 */
export interface RunFolders {
  /**
   * 実行の場所を、中身ごと消す。なければ何もしない。
   *
   * @param runId 実行の ID。
   */
  remove(runId: string): Promise<void>;
}
