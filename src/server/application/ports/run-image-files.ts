/** 実行のエージェントに読ませる、作業項目の画像のファイル。 */
export interface RunImageFiles {
  /**
   * 画像を1枚書く。フォルダがなければ作る。フォルダもファイルも、本人だけが読み書きできる権限にする。
   *
   * @param path ファイルの絶対パス。同じ名前のファイルがないこと。
   * @param data 画像の中身。
   */
  write(path: string, data: Uint8Array): Promise<void>;
  /**
   * フォルダを、中のファイルごと消す。なければ、何もしない。
   *
   * @param dir フォルダの絶対パス。
   */
  clear(dir: string): Promise<void>;
}
