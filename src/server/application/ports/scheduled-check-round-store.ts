import type { ScheduledCheckSetting } from "@/server/domain/scheduled-check";
import type {
  ScheduledCheckBlock,
  ScheduledCheckConfigBlock,
  ScheduledCheckProgress,
  ScheduledCheckResult,
  ScheduledCheckSettlement,
  ScheduledCheckStreaks,
} from "@/server/domain/scheduled-check-round";

/** 入になっている、生きているプロダクトの点検。 */
export type ActiveScheduledCheck = Omit<ScheduledCheckSetting, "enabled"> & {
  readonly productId: string;
  /** 登録を持つリポジトリの、保存してある表記(owner/name)。 */
  readonly repository: string;
  readonly nextDueAt: Date | null;
  /** すぐに流すよう、人か、既定のブランチの CI の見張りが頼んだ時刻。 */
  readonly requestedAt: Date | null;
  readonly retryAt: Date | null;
  /** 流している回か、フォルダを消し終えていない回の ID。なければ null。 */
  readonly attemptId: string | null;
  readonly streaks: ScheduledCheckStreaks;
  /** 人に知らせる理由と、そうなった時刻。なければ null。 */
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
  readonly streaks: ScheduledCheckStreaks;
};

/**
 * 点検を流した様子の保存先。人が決めた流し方(`ScheduledCheckStore`)と、同じ行に書く。
 *
 * 書き込みは、設定の履歴に足さない。人が決めたことではないため。
 * 回の ID を受け取る書き込みは、その回がもう行になければ(設定を消したなど)、何もしない。`release` だけは、引き継いだ片付けも終える。
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。
 */
export interface ScheduledCheckRoundStore {
  /** プロダクトの流した様子を、流し方の ID ごとに返す。 */
  listProgress(productId: string): ReadonlyMap<string, ScheduledCheckProgress>;

  /**
   * プロダクトの点検の最近の結果を、流し方の ID ごとに、新しい順に返す。
   *
   * 多くても `SCHEDULED_CHECK_RESULTS_KEPT` 件である。結果のない点検は、含まない。
   * 結果は、登録(リポジトリと名前)に結ぶので、流し方を消して決め直しても、前の結果を返す。
   */
  listResults(
    productId: string,
  ): ReadonlyMap<string, readonly ScheduledCheckResult[]>;

  /** 入になっている、生きているプロダクトの点検を、決めた順に返す。 */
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
   * 既定のブランチの CI が、点検と同じコマンドで落ちたので、すぐに流すよう頼まれたことを書く。
   *
   * 頼みは `request` と同じである。同じコミットでは、1回だけ書く。
   * 切の行と、流している最中の行には書かず、コミットも覚えない。
   * 覚えたコミットは、人が流し方を保存すると忘れる。別のコマンドを認めたときに、また流せるようにするため。
   *
   * @param headSha CI の落ちた、既定のブランチの先頭のコミットの SHA。
   * @returns 書いたか。
   */
  requestForCiFailure(checkId: string, headSha: string, at: Date): boolean;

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
   * 結果は、1つの予定につき1行にする。流し直しの回は、流し直す前の回と同じ行を書き換える。
   * 続いた回数は、人の保存と切で 0 に戻るので、流し直しの回かを決めるのには使わない。
   * 同じトランザクションで、全登録の、`SCHEDULED_CHECK_RESULTS_KEPT` 件を超えた古い結果を消す。
   * ただし、続いている離席の開始以後の結果は、離席が終わるまで残す。
   *
   * 切になっていれば、結果だけを書く。流し直す時刻、続いた回数、人に知らせる理由は、切にしたときに消してある。
   * 同じ理由を知らせ続ける間は、そうなった時刻を変えない。
   * 設定のファイルの理由(`setConfigBlock`)がある間は、消すことだけをし、流した結果の理由には替えない。
   *
   * @param at 終えた時刻。
   */
  settle(
    attemptId: string,
    settlement: ScheduledCheckSettlement,
    at: Date,
  ): void;

  /** フォルダを消し終えたので、回の ID を消す。 */
  release(attemptId: string): void;

  /** 設定のファイルのために流せない理由を書く。同じ理由が続く間は、そうなった時刻を変えない。 */
  setConfigBlock(
    checkId: string,
    reason: ScheduledCheckConfigBlock,
    at: Date,
  ): void;

  /**
   * 人に知らせる理由を消す。
   *
   * @param which `config` なら、設定のファイルの理由だけを消す。流した結果の理由は、ファイルを読んでも解けたか分からないため。
   */
  clearBlock(checkId: string, which: "config" | "all"): void;
}
