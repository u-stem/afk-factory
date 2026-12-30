/**
 * 作った VM の控え。
 *
 * サーバーが強制終了しても、残った VM を次の起動が見つけられるようにする。
 * 控えがなければ `sbx` を呼ばずに済むので、Docker を使わない利用者の Mac で、`sbx` の常駐のプロセスを起こさない。
 */
export interface RunSandboxRecords {
  /**
   * これから作る VM を控える。既に控えていれば、時刻を替えて、準備を終えた印(`markPrepared`)を外す。
   *
   * VM を作る前に書く。作る途中でサーバーが終わっても、作りかけの VM を見つけられるようにするため。
   *
   * @param ownerId 作業のフォルダを持つ実行の ID。VM の名前は、これから決まる(`sandboxNameOf`)。
   * @param at 控える時刻。
   */
  add(ownerId: string, at: Date): void;
  /** VM の準備のコマンド(`setup`)まで終えたことを控える。控えがなければ、何もしない。 */
  markPrepared(ownerId: string): void;
  /**
   * 準備を終えた VM か。控えがなければ偽。
   *
   * 作る途中か、準備の途中で止まった VM を、使える VM と取り違えないために見る。
   */
  isPrepared(ownerId: string): boolean;
  /** 控えてある実行の ID を、控えた時刻の古い順に返す。 */
  list(): readonly string[];
  /** 控えを消す。VM を消した後に呼ぶ。 */
  remove(ownerId: string): void;
}
