import type { AwayTurn } from "@/server/domain/away";
import type { ScheduledCheckCount } from "@/server/domain/scheduled-check-round";

/** 終えた離席の、終わりの記録。 */
export type AwayEnd = {
  readonly endedAt: Date;
  /** 終えたときの、状態の履歴の最大の ID。離席の間の移り変わりは、始めの ID より後で、この ID までである。 */
  readonly lastChangeId: number;
  readonly endTag: string | null;
  readonly endCommit: string | null;
  /** 終えたときに人の番だったタスク。要約の並びである。 */
  readonly turns: readonly AwayTurn[];
  /** 離席の期間に、ファクトリーが作業した時間(ミリ秒)。 */
  readonly workMs: number;
  /** 離席の期間の費用(米ドル)。 */
  readonly costUsd: number;
  /** 離席の期間に、利用の上限で実行が止まっていた時間(ミリ秒)。 */
  readonly limitedMs: number;
  /** 離席の期間に流れた定期の確認の、結果ごとの件数。数える結果がないか、読めなければ空。 */
  readonly scheduledChecks: readonly ScheduledCheckCount[];
};

/** 離席1回の、始めの記録。 */
export type AwayPeriod = {
  readonly id: string;
  readonly startedAt: Date;
  readonly startTag: string | null;
  readonly startCommit: string | null;
  /** 始めたときの、状態の履歴の最大の ID。履歴がなければ 0。 */
  readonly firstChangeId: number;
  /** 離席が自動進行を入れたときの、設定の履歴の行の ID。入れていなければ(もともと入っていた)null。 */
  readonly autoRunChangeId: number | null;
  /** 始めたときに、人の番だったタスクの ID。 */
  readonly turnsAtStart: readonly string[];
  /** 始めたときに終わっていなかった実行の、ID ごとの費用(米ドル)。 */
  readonly costsAtStart: ReadonlyMap<string, number>;
};

/** 終えた離席の記録。始めの記録に、終わりの記録を足したもの。 */
export type EndedAwayPeriod = AwayPeriod & { readonly end: AwayEnd };

/** 離席を始める入力。 */
export type StartAway = {
  readonly id: string;
  readonly at: Date;
  readonly tag: string | null;
  readonly commit: string | null;
  /** 始めるときに人の番のタスクの ID。 */
  readonly turnsAtStart: readonly string[];
};

/** 離席を始めた結果。 */
type StartedAway = {
  readonly period: AwayPeriod;
  /** 今回の呼び出しが、離席を始めたか。開いた離席があったために、何も変えなかったときは偽。 */
  readonly started: boolean;
  /** 今回の呼び出しが、切れていた自動進行を入れたか。 */
  readonly turnedOnAutoRun: boolean;
};

/** 離席を終える入力。 */
export type EndAway = AwayEnd & {
  /** 終える離席の ID。 */
  readonly id: string;
};

/** 離席を終えた結果。 */
type EndedAway = {
  readonly period: EndedAwayPeriod;
  /** 今回の呼び出しが、離席の入れた自動進行を、切に戻したか。 */
  readonly turnedOffAutoRun: boolean;
};

/**
 * 離席の記録の保存先。
 *
 * 開始と終了は、自動進行の入切と同じトランザクションで書く。片方だけ書かれた状態を残さない。
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。
 */
export interface AwayPeriodRepository {
  /** 続いている離席を返す。なければ `undefined`。開いた離席は、たかだか1つである。 */
  findOpen(): AwayPeriod | undefined;

  /** ID の、終えた離席を返す。続いている離席と、ない ID は `undefined`。 */
  findEndedById(id: string): EndedAwayPeriod | undefined;

  /**
   * 開き直せる、最後に終えた離席を返す。終えた時刻が新しいものである。なければ `undefined`。
   *
   * 状態の移りが1つ以上あるか、始めと終わりの版が違うか、定期の確認が流れた離席だけを選ぶ。
   * 何も起きなかった短い離席が、本物の要約を開き直せなくしないため。
   * 選ぶ条件は、記録の列だけで決まる。ID で引く(`findEndedById`)ときは、条件を付けない。
   */
  findLastEnded(): EndedAwayPeriod | undefined;

  /**
   * 離席を始める。
   *
   * 続いている離席があれば、何も変えずにそれを返す(`started` は偽)。
   * なければ、自動進行が切れていれば入れ、離席の行を足す。入れたことと、足した行は、1つのトランザクションで書く。
   * 始めたときの、状態の履歴の最大の ID と、終わっていない実行の費用は、同じトランザクションの中で読む。
   */
  start(input: StartAway): StartedAway;

  /**
   * 離席を終える。
   *
   * ID の離席が、続いている離席と同じときだけ終える。違えば何も書かず、`undefined` を返す。
   * 離席が自動進行を入れていて、それが最後の自動進行の変更のときだけ、切に戻す。
   * 人が切ったか、切って入れ直したあとは、触らない。
   * 終わりの記録と切に戻す書き込みは、1つのトランザクションで書く。
   * 離席の間は消さずに残した、定期の確認の古い結果も、同じトランザクションで消す。
   */
  end(input: EndAway): EndedAway | undefined;
}
