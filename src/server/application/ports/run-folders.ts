/** 実行ごとの場所(`<runs>/<実行の ID>/`)を扱う。 */
export interface RunFolders {
  /**
   * 実行の場所を、中身ごと消す。なければ何もしない。
   *
   * @param runId 実行の ID。
   */
  remove(runId: string): Promise<void>;
}
