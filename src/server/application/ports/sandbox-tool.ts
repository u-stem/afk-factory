/** 道具が使っているディスクの量(バイト)。 */
export type SandboxDisk = {
  /** ひな形、VM の中身、控えを合わせた量。 */
  readonly totalBytes: number;
  /** VM の名前ごとの、VM の中のファイルと、中の Docker の置き場を合わせた量。止めた VM も入る。 */
  readonly bytesByName: ReadonlyMap<string, number>;
};

/** VM を動かす道具(`sbx`)そのものの様子を読む。 */
export interface SandboxTool {
  /**
   * 道具の版を読む。
   *
   * @returns 版(`0.57.0`)。道具がないか、読めなければ undefined。例外は投げない。
   */
  version(): Promise<string | undefined>;
  /**
   * 道具が使っているディスクの量を読む。
   *
   * @returns 量。読めなければ undefined。例外は投げない。
   */
  disk(): Promise<SandboxDisk | undefined>;
}
