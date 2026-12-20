/** ファクトリーが使っているデータの場所と、DB の大きさと、ディスクの空き。 */
export type DataLocation = {
  readonly database: {
    /** DB のファイルの絶対パス。メモリの DB(`:memory:`)なら null。 */
    readonly path: string | null;
    /** 本体と `-wal` と `-shm` の合計(バイト)。読めなければ null。 */
    readonly bytes: number | null;
  };
  readonly workspace: {
    /** `repos/`、`runs/`、`scratch/` などを置くフォルダの絶対パス。 */
    readonly path: string;
  };
  /** データのフォルダのあるディスクの、使える空き(バイト)。読めなければ null。 */
  readonly freeBytes: number | null;
};

/** データの場所を読む。重い処理はしない。 */
export interface DataLocationSource {
  /**
   * 場所と、DB の大きさと、ディスクの空きを読む。
   *
   * @returns 読めない値は null にする。例外は投げない。
   */
  read(): Promise<DataLocation>;
}

/** データのフォルダの中の、大きくなるものの合計を測る。 */
export interface WorkspaceMeter {
  /**
   * `repos/`、`runs/`、`scratch/` の合計の大きさを測る。時間がかかる。
   *
   * @returns 合計(バイト)。測れなかったときと、時間の上限を超えたときは null。例外は投げない。
   */
  measure(): Promise<number | null>;
}
