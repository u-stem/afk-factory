/** 実行の場所(`<置き場>/<実行の ID>/`)を扱う。 */
export interface RunFolders {
  /**
   * 実行の場所と、コマンドの書く先(`outputsPath`)を作る。あれば、何もしない。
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
  /**
   * 囲いの中のコマンドのホームを外し、次に使うときに新しく作らせる。なければ何もしない。
   *
   * 外したものは、`removeUnusedHomes` が消す。
   *
   * @param ownerId 作業のフォルダを持つ実行の ID。
   */
  dropHome(ownerId: string): void;
  /** 外したホームと、作業のフォルダがなくなった実行のホームを消す。消せないものがあっても、残りを消してから例外を投げる。 */
  removeUnusedHomes(): Promise<void>;
}
