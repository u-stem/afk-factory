/** 実行の worktree と、複製のローカルのブランチを、後で片付ける予定。 */
export type RunCleanup = {
  readonly runId: string;
  /** worktree を作った複製の、リポジトリの正式な表記(owner/name)。 */
  readonly repository: string;
  readonly branch: string;
  /** 実行のフォルダ(ログ、差分、拡張を含む)ごと消すか。完全に消した作業項目の実行だけが true。 */
  readonly removeRunFolder: boolean;
  /** 片付けてよくなる時刻(UTC のミリ秒)。 */
  readonly dueAtMs: number;
};

/** 片付けの予定の保存先。 */
export interface RunCleanupRepository {
  /**
   * 予定を足す。同じ実行の予定があれば、1つにまとめる。
   *
   * まとめるときは、どちらかがフォルダごと消すなら消し、時刻は早いほうにする。
   */
  schedule(cleanup: RunCleanup): void;
  /** 時刻が `nowMs` 以前の予定を、時刻の古い順に返す。時刻が同じなら、実行の ID の順にする。 */
  listDue(nowMs: number): readonly RunCleanup[];
  /**
   * 予定を取り出す。取り出した予定は消える。
   *
   * 取り出しと削除は1つの文で行う。片付けと、中止を元に戻す操作が、同じ予定を両方とも使わないため。
   *
   * @returns 取り出した予定。なければ undefined。
   */
  take(runId: string): RunCleanup | undefined;
  /** 予定を消す。なければ何もしない。 */
  remove(runId: string): void;
}
