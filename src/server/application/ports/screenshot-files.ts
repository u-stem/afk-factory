/**
 * 撮影のコマンドが、画像を書くフォルダ。
 *
 * 中身は、リポジトリのコマンドが書いた、信頼しないデータである。フォルダごと、シンボリックリンクに差し替えられることもある。
 */
export interface ScreenshotFiles {
  /**
   * フォルダを、空にして作り直す。できなければ、例外を投げる。
   *
   * @param folder フォルダの絶対パス。
   */
  prepare(folder: string): Promise<void>;
  /**
   * フォルダを、中身ごと消す。なければ、何もしない。消せなければ、例外を投げる。
   *
   * @param folder フォルダの絶対パス。
   */
  clear(folder: string): Promise<void>;
  /**
   * フォルダの中の、挙げた名前のほかを消す。フォルダがリンクに替わっていれば、リンクだけを消す。
   *
   * 途中でリンクに差し替えられても、リンクの先のファイルは消さない。消せないか、元の場所に戻せなければ、例外を投げる。
   * 消せないものがあっても、挙げたファイルは残す。元の場所に戻せないときは、挙げたファイルも残らない。
   *
   * @param folder フォルダの絶対パス。
   * @param names 残すファイルの名前。
   */
  keepOnly(folder: string, names: readonly string[]): Promise<void>;
  /**
   * 画面の一覧(`screens.json`)から、名前を読む。例外は投げない。
   *
   * @param folder フォルダの絶対パス。
   * @returns 書かれたままの名前。普通のファイルがないか、大きすぎるか、形が合わなければ undefined。
   */
  readNames(folder: string): Promise<readonly string[] | undefined>;
  /**
   * 画像を読む。例外は投げない。
   *
   * 種類、大きさ、中身、置き場は、開いたファイルそのもので確かめる。シンボリックリンクはたどらず、名前付きパイプでは待たない。
   *
   * @param folder フォルダの絶対パス。
   * @param name ファイルの名前(`screenshotFileName`)。
   * @returns 画像の中身。使える画像がなければ undefined。
   */
  readImage(
    folder: string,
    name: string,
  ): Promise<Uint8Array<ArrayBuffer> | undefined>;
}
