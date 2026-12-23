/** 1回の判断のための、使い捨ての作業の場所。 */
export type ScratchSpace = {
  /** 場所の絶対パス。エージェントの作業フォルダと、拡張を書く場所(`ext/`)の親になる。 */
  readonly dir: string;
  /** エージェントの出力を追記するファイルの絶対パス。フォルダはもうある。 */
  readonly logFile: string;
  /** 場所を、中身ごと消す。もうなければ何もしない。 */
  remove(): Promise<void>;
};

/**
 * 使い捨ての作業の場所を作る。
 *
 * 実行の場所(`RunFolders`)と違い、リポジトリも実行の記録も持たない。道具を渡さない判断(`judgeWithoutTools`)と、AFK アシスタント(`createAnswerQuestion`)が、エージェントを起こすために使う。
 */
export interface ScratchSpaces {
  /**
   * 空の場所を1つ作る。呼ぶたびに別の場所になる。
   *
   * @returns 作った場所。呼んだ側が、使い終えたら `remove` する。
   */
  open(): Promise<ScratchSpace>;
}
