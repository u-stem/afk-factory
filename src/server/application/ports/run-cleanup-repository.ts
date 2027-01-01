/** 実行の worktree と、その作業ごとの複製を、後で片付ける予定。 */
export type RunCleanup = {
  readonly runId: string;
  /** worktree を作った複製の、リポジトリの正式な表記(owner/name)。 */
  readonly repository: string;
  readonly branch: string;
  /** 実行のフォルダ(ログ、差分、拡張を含む)ごと消すか。完全に消したタスクの実行だけが true。 */
  readonly removeRunFolder: boolean;
  /** 片付けてよくなる時刻(UTC のミリ秒)。`afterCancel` が真なら、中止の時刻。 */
  readonly dueAtMs: number;
  /** 利用者の中止のために残しているか。真なら、中止から設定の日数(`canceledWorkDays`)を過ぎるまで片付けない。 */
  readonly afterCancel?: true;
};

/** 片付けの予定の保存先。 */
export interface RunCleanupRepository {
  /**
   * 予定を足す。同じ実行の予定があれば、1つにまとめる。
   *
   * まとめるときは、どちらかがフォルダごと消すなら消し、時刻は早いほうにする。中止のために残すのは、どちらも中止の予定のときだけにする。
   */
  schedule(cleanup: RunCleanup): void;
  /**
   * 片付けてよい予定を、時刻の古い順に返す。時刻が同じなら、実行の ID の順にする。
   *
   * @param nowMs 今の時刻。時刻がこれ以前の予定を返す。
   * @param canceledBeforeMs 中止のために残している予定の境目。中止の時刻がこれ以前のものだけを返す。
   */
  listDue(nowMs: number, canceledBeforeMs: number): readonly RunCleanup[];
  /** 中止のために残している予定の、中止の時刻。古い順。 */
  listCanceledAt(): readonly Date[];
  /**
   * 予定を取り出す。取り出した予定は消える。
   *
   * 取り出しと削除は1つの文で行う。片付けと、中止を元に戻す操作が、同じ予定を両方とも使わないため。
   *
   * @returns 取り出した予定。なければ undefined。
   */
  take(runId: string): RunCleanup | undefined;
}
