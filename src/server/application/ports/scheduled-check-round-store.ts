import type { ScheduledCheckSetting } from "@/server/domain/scheduled-check";
import type {
  ScheduledCheckBlock,
  ScheduledCheckOutcome,
  ScheduledCheckProgress,
} from "@/server/domain/scheduled-check-round";

/** 入になっている、生きているプロダクトの定期の確認。 */
export type ActiveScheduledCheck = Omit<ScheduledCheckSetting, "enabled"> & {
  readonly productId: string;
  /** 登録を持つリポジトリの、保存してある表記(owner/name)。 */
  readonly repository: string;
  readonly nextDueAt: Date | null;
  readonly requestedAt: Date | null;
  readonly retryAt: Date | null;
  /** 流している回か、フォルダを消し終えていない回の ID。なければ null。 */
  readonly attemptId: string | null;
  /** 続けて途切れた回数。 */
  readonly interruptions: number;
  /** 人が動くまで流せない理由と、そうなった時刻。流せるなら null。 */
  readonly block: {
    readonly reason: ScheduledCheckBlock;
    readonly since: Date;
  } | null;
};

/** 流している回か、フォルダを消し終えていない回。 */
export type ScheduledCheckAttempt = {
  readonly id: string;
  /** リポジトリの、保存してある表記(owner/name)。 */
  readonly repository: string;
  /** 結果をまだ書いていないか。偽なら、残っているのはフォルダの片付けだけである。 */
  readonly running: boolean;
  readonly interruptions: number;
};

/** 終えた回の結果。 */
export type ScheduledCheckResult = {
  readonly outcome: ScheduledCheckOutcome;
  readonly finishedAt: Date;
  /** 流し直す時刻。流し直さなければ null。 */
  readonly retryAt: Date | null;
  readonly interruptions: number;
};

/**
 * 定期の確認を流した様子の保存先。人が決めた流し方(`ScheduledCheckStore`)と、同じ行に書く。
 *
 * 書き込みは、設定の履歴に足さない。人が決めたことではないため。
 * 回の ID を受け取る書き込みは、その回がもう行になければ(設定を消したなど)、何もしない。`release` だけは、引き継いだ片付けも終える。
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。
 */
export interface ScheduledCheckRoundStore {
  /** プロダクトの流した様子を、流し方の ID ごとに返す。 */
  listProgress(productId: string): ReadonlyMap<string, ScheduledCheckProgress>;

  /** 入になっている、生きているプロダクトの定期の確認を、決めた順に返す。 */
  listActive(): readonly ActiveScheduledCheck[];

  /**
   * 流している回と、フォルダを消し終えていない回を返す。切にした行と、消したプロダクトの行も含む。
   *
   * 設定を消したか、リポジトリを外して、行が消えた回も含む。結果を書く先がないので、`running` は偽になる。
   */
  listAttempts(): readonly ScheduledCheckAttempt[];

  /** すぐに流すよう頼まれたことを書く。切の行と、流している最中の行には書かない。 */
  request(checkId: string, at: Date): void;

  /**
   * 回を始める。次の予定を先へ進め、頼みと流し直しの時刻を消す。
   *
   * 行が切か、前の回が残っていれば、何もしない。
   */
  begin(
    checkId: string,
    attempt: {
      readonly id: string;
      readonly at: Date;
      readonly nextDueAt: Date;
    },
  ): void;

  /** 回の流し方を、今の行から読み直す。流す間に、設定を消したか切にしたかプロダクトを消していれば undefined。 */
  findAttemptSetting(attemptId: string): ScheduledCheckSetting | undefined;

  /**
   * 回を終える。フォルダを消し終えるまで、回の ID は残す(`release`)。
   *
   * 切になっていれば、流し直す時刻は書かない。
   *
   * @param result 結果。null なら、何も流さずに終えたので、最後の結果を変えず、続けて途切れた回数を 0 に戻す。
   */
  settle(attemptId: string, result: ScheduledCheckResult | null): void;

  /** フォルダを消し終えたので、回の ID を消す。 */
  release(attemptId: string): void;

  /** 人が動くまで流せない理由を書く。null なら消す。同じ理由が続く間は、そうなった時刻を変えない。 */
  setBlock(checkId: string, reason: ScheduledCheckBlock | null, at: Date): void;
}
