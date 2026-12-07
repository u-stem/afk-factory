/**
 * 実行ごとの場所(`<置き場>/<実行の ID>/`)を扱う。置き場は、実装の実行(`<runs>`)と読むだけの実行(`<read-only>`)で分ける。
 *
 * 準備の確かめの場所は、実装の実行の置き場に、`prep-<試みの ID>` を実行の ID として渡して扱う。
 */
export interface RunFolders {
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
