import type { NewChangeRequest } from "@/server/application/ports/change-request-repository";
import type {
  CiFailureCause,
  CiFixOutcome,
  CiFixProgress,
  CiRepairGiveUp,
  CiRepairHold,
  CiRepairReason,
  CiRepairState,
  CiRerun,
  CiRerunRequest,
} from "@/server/domain/ci-repair";

/** 確認待ちの PR の、CI の失敗1つ。PR を作った実行と、先頭のコミットの組ごとに1つある。 */
export type CiRepair = {
  readonly id: string;
  readonly workItemId: string;
  /** PR を作った実行の ID。 */
  readonly originRunId: string;
  readonly headSha: string;
  readonly state: CiRepairState;
  /** 原因を分ける前は null。 */
  readonly cause: CiFailureCause | null;
  /** 直し始めない理由か、直さないと決めた理由。なければ null。 */
  readonly reason: CiRepairReason | null;
  /** 失敗したジョブの流し直しを頼んだ記録。断られても残る。頼んでいなければ null。同じ先頭が通った後に落ち直しても、残る。 */
  readonly rerun: CiRerun | null;
  readonly detectedAt: Date;
  readonly diagnosedAt: Date | null;
  readonly finishedAt: Date | null;
};

/** 直すために依頼を並べた失敗(`fixing`)と、その依頼の様子。 */
export type CiFix = {
  /** 失敗の ID。 */
  readonly id: string;
  readonly originRunId: string;
  readonly headSha: string;
  /** 並べた依頼が、落ちた CI の修正だけでできているか。人の依頼やコメントが足されていれば false。 */
  readonly alone: boolean;
  readonly progress: CiFixProgress;
};

/** CI の失敗を読んだ結果の1行。値が正しくない行は、ほかの行を止めないよう、`invalid` にして返す。 */
export type CiRepairRead =
  | { readonly kind: "repair"; readonly repair: CiRepair }
  | { readonly kind: "invalid"; readonly error: Error };

/** 失敗を見分ける、PR を作った実行と先頭のコミット。 */
type CiRepairKey = Pick<CiRepair, "originRunId" | "headSha">;

/**
 * 確認待ちの PR の、CI の失敗と、ファクトリーがしたことの保存先。
 *
 * ログの文は持たない。
 */
export interface CiRepairStore {
  /**
   * CI の失敗を書く。
   *
   * 同じ先頭の行がなければ足す。CI が通った行と、先頭が替わった行は、見つけた所からやり直す。
   * 人に渡した行(`gave_up`)は、渡した後にチェックが落ちたときだけ、原因を分ける前に戻す。CI が流し直されて、また落ちたためである。見つけた時刻は変えない。同じ失敗の知らせを、繰り返さないため。
   * ほかの行は、何も変えない。
   * 流し直した記録は、消さない。同じ先頭を、2回流し直さないため。
   *
   * @param failure `id` は、行を足すときの ID。`at` は見つけた時刻。`failedAt` は、いちばん新しい失敗に、GitHub が結果を付けた時刻。分からなければ省く。
   */
  recordFailed(
    failure: CiRepairKey & {
      readonly id: string;
      readonly workItemId: string;
      readonly at: Date;
      readonly failedAt?: Date | undefined;
    },
  ): void;

  /** 同じ先頭の CI が通ったことを、片づいていない行に書く。行がなければ、何もしない。 */
  recordRecovered(key: CiRepairKey & { readonly at: Date }): void;

  /**
   * PR の先頭が `headSha` に替わったことを、同じ PR のほかの先頭の、片づいていない行に書く。
   *
   * 修正の途中(`fixing`)の行は変えない。修正の結果は、修正の実行から決めるため。
   */
  supersedeOthers(key: CiRepairKey & { readonly at: Date }): void;

  /** 失敗を見つけた行(`detected`)に、直し始めない理由を書く。ほかの状態の行は変えない。 */
  hold(id: string, reason: CiRepairHold | null): void;

  /**
   * 失敗を見つけた行(`detected`)に、自動では直さないと決めたことを書く。
   *
   * @returns 書いたら true。行がほかの状態に移っていたら false。
   */
  giveUp(
    id: string,
    outcome: {
      readonly cause: CiFailureCause;
      readonly reason: CiRepairGiveUp;
      readonly at: Date;
    },
  ): boolean;

  /**
   * 失敗を見つけた行(`detected`)に、失敗したジョブを流し直すことを書く。GitHub に頼む前に呼ぶ。
   *
   * @returns 書いたら true。行がほかの状態に移っていたか、もう流し直していたら false。そのときは、頼まない。
   */
  startRerun(
    id: string,
    rerun: CiRerunRequest & { readonly cause: CiFailureCause },
  ): boolean;

  /**
   * 流し直した行(`rerun`)に、自動では直さないと決めたことを書く。ほかの状態の行は変えない。
   *
   * 流し直しが始まったと言えない理由(`CiRerunProblem`)は、流し直した記録にも残す。原因を分け直すと、`reason` が消えるため。
   */
  giveUpRerun(
    id: string,
    outcome: { readonly reason: CiRepairGiveUp; readonly at: Date },
  ): void;

  /**
   * 流し直した行(`rerun`)を、原因を分ける前(`detected`)に戻す。流し直した CI がまた落ち、原因を分け直すときに呼ぶ。ほかの状態の行は変えない。
   *
   * 流し直した記録は、消さない。同じ先頭を、2回流し直さないため。見つけた時刻も変えない。同じ失敗の知らせを、繰り返さないため。
   */
  reopenRerun(id: string): void;

  /**
   * 失敗を見つけた行(`detected`)に、直し始めることを書き、修正の依頼を並べる。2つを、1つのトランザクションで行う。
   *
   * @param id 失敗の ID。
   * @param fix `request` は並べる依頼。中身は、落ちた CI の修正だけである。
   * @returns 並べたら true。行がほかの状態に移っているか、タスクに依頼がもう並んでいれば、何も書かずに false。
   */
  startFix(
    id: string,
    fix: {
      readonly cause: CiFailureCause;
      readonly at: Date;
      readonly request: NewChangeRequest;
    },
  ): boolean;

  /** 直すために依頼を並べた失敗(`fixing`)を、見つけた時刻の古い順に、すべて返す。 */
  listFixes(): readonly CiFix[];

  /** 直すために依頼を並べた行(`fixing`)に、修正の結果を書く。ほかの状態の行は変えない。 */
  finishFix(id: string, outcome: CiFixOutcome, at: Date): void;

  /**
   * 並んだままの修正の依頼を取り下げ、失敗を、見つけた所(`detected`)に戻す。2つを、1つのトランザクションで行う。
   *
   * 原因も消す。始められるようになったときに、分け直すため。
   *
   * @param id 失敗の ID。
   * @param at 取り下げた時刻。
   * @returns 戻したら true。依頼が始まったか、取り下げられたか、ほかの中身が足されていれば、何も書かずに false。
   */
  releaseFix(id: string, at: Date): boolean;

  /** PR の失敗を、見つけた時刻の新しい順に返す。 */
  listByOrigin(originRunId: string): readonly CiRepairRead[];
}
