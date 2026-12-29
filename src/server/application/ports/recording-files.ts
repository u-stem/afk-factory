/**
 * 録る段が使う、録画の台本と録画のファイル。中身は読まず、判断に使わない。
 *
 * `sizeOf` は、エージェントが実行のフォルダに書いた値の表があるかを確かめるのにも使う。
 */
export interface RecordingFiles {
  /**
   * 普通のファイルの大きさを返す。シンボリックリンクはたどらず、普通のファイルと見なさない。例外は投げない。
   *
   * @param path ファイルの絶対パス。
   * @returns 大きさ(バイト)。普通のファイルがないか、確かめられなければ undefined。
   */
  sizeOf(path: string): Promise<number | undefined>;
  /**
   * 録画を消す。ファイルがなければ、何もしない。消せなければ、例外を投げる。
   *
   * @param path 録画のファイルの絶対パス。
   */
  clear(path: string): Promise<void>;
}

/** 画面に返すために、録画のファイルを読む口。 */
export interface RecordingVideos {
  /**
   * 録画のファイルを開く。シンボリックリンクはたどらず、名前付きパイプでは待たない。例外は投げない。
   *
   * 種類と大きさは、開いたファイルそのもので確かめる。確かめた後に、別のファイルと差し替えられないようにするため。
   *
   * @param path 録画のファイルの絶対パス。
   * @returns 中身の流れ。読み終えるか、`cancel` を呼ぶまで、ファイルを開いたままにする。録れた録画と見なせるファイルがなければ undefined。
   */
  open(path: string): Promise<ReadableStream<Uint8Array> | undefined>;
}
