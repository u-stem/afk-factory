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

/** 最後に測れたデータのフォルダの大きさの置き場。サーバーを起動し直しても残る。 */
export interface WorkspaceUsageStore {
  /**
   * 最後に測れた大きさを読む。
   *
   * @returns 合計(バイト)。一度も測れていないときと、読めないときは null。例外は投げない。
   */
  read(): Promise<number | null>;
  /**
   * 測れた大きさを残す。残せなくても、例外は投げない。次に測れたときに、また残すためである。
   *
   * @param bytes 合計(バイト)。
   */
  write(bytes: number): Promise<void>;
}
