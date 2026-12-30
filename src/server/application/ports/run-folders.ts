/** 実行の場所(`<置き場>/<実行の ID>/`)を扱う。 */
export interface RunFolders {
  /**
   * 実行の場所を作る。あれば、何もしない。
   *
   * @param runId 実行の ID。
   * @returns 実行の場所の絶対パス。
   */
  create(runId: string): Promise<string>;
  /**
   * 実行の場所の絶対パスを返す。フォルダは作らない。
   *
   * @param runId 実行の ID。
   * @returns `<置き場>/<実行の ID>` の絶対パス。
   */
  path(runId: string): string;
  /**
   * 実行の場所を、中身ごと消す。なければ何もしない。
   *
   * @param runId 実行の ID。
   */
  remove(runId: string): Promise<void>;
}
