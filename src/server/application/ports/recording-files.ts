/** 録画の台本と、録画のファイル。中身は読まず、判断に使わない。 */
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
