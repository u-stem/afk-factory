import { isAbortedRun } from "@/server/application/aborted-runs";
import type { Run } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import {
  classifyIdleReason,
  type StartIdleReason,
} from "@/server/application/start-state";
import {
  type DecisionPauseReason,
  type FailureKind,
  isDecisionPause,
} from "@/server/domain/run";

/** 着手しなかった理由のうち、この Mac の前で誰かが何かをしないと解けないもの。 */
type PersonIdleReason = Extract<
  ReturnType<typeof classifyIdleReason>,
  { readonly resolution: "person" }
>["reason"];

/**
 * リポジトリの準備が、人の出番になっている項目。人が動くまで、そのリポジトリの作業項目が着手できない。
 *
 * `repository` は、リポジトリの正式な表記。`productId` は、移る先のプロダクトの ID。
 * 同じリポジトリを複数のプロダクトに登録していれば、いちばん早く作ったプロダクトにする(`listPreparationSignals`)。
 */
export type PreparationAttention =
  | {
      /** 承認待ちに入るたびに変わる。確かめから戻った案も、新しい条件として知らせ直す。 */
      readonly key: string;
      /** 設定の案が、人の承認を待っている。確かめから承認待ちに戻った案も含む。 */
      readonly kind: "draft_awaiting_approval";
      readonly repository: string;
      readonly productId: string;
    }
  | {
      readonly key: string;
      /** 設定の案を作れなかった。人が作り直すか、設定のファイルを足すまで進まない。 */
      readonly kind: "draft_failed";
      readonly repository: string;
      readonly productId: string;
    };

/**
 * 人の出番を知らせる項目。画面が、通知を出す元にする。
 *
 * `key` は、同じ条件に同じ値が付く、安定した名前。条件が続く間は変わらず、条件が消えて戻れば、同じ値で現れる。
 */
export type Attention =
  | {
      readonly key: string;
      /** 着手の確かめが、この Mac の前で誰かが何かをしないと解けない理由で止まっている。 */
      readonly kind: "start_blocked";
      readonly reason: PersonIdleReason;
    }
  | {
      readonly key: string;
      /** 確認待ちが上限に達し、着手を控えている。 */
      readonly kind: "review_backlog";
      /** そのときの確認待ちの項目の数。文に書く。 */
      readonly inReviewCount: number;
    }
  | PreparationAttention
  | {
      readonly key: string;
      /** 一時停止の項目が、人の判断を待っている。CI の確かめで止めたものと、初期設定の、設定の案の承認待ち。 */
      readonly kind: "decision_needed";
      readonly reason: DecisionPauseReason;
      readonly workItemId: string;
      readonly title: string;
      /** 項目が属する、効いているプロダクトの ID。属さなければ null。 */
      readonly productId: string | null;
    }
  | {
      readonly key: string;
      /** 直近に終わった2回の実行が、同じ理由で続けて失敗した。 */
      readonly kind: "repeated_failure";
      readonly failureKind: FailureKind;
      /** 新しい方の実行の作業項目。 */
      readonly workItemId: string;
      readonly title: string;
    };

// 着手しなかった理由から、人の出番の項目を作る。人の出番でない理由は、何も作らない。
function idleAttention(
  reason: StartIdleReason | null,
  inReviewCount: number,
): readonly Attention[] {
  if (reason === null) return [];
  if (reason === "review_backlog") {
    // 件数は文に書くだけで、`key` には入れない。件数が変わるたびに、通知し直さないため。
    return [{ key: `idle:${reason}`, kind: "review_backlog", inReviewCount }];
  }
  const classified = classifyIdleReason(reason);
  return classified.resolution === "person"
    ? [
        {
          key: `idle:${reason}`,
          kind: "start_blocked",
          reason: classified.reason,
        },
      ]
    : [];
}

// 判断を待つ一時停止の `key`。
// 設定の案の承認待ちは、検証から戻るたびに版が上がるので、版を入れる。同じ実行が何度も人を待つため。
// 実行の ID だけだと、再開から次の一時停止までの間に、画面が一覧を読み直さなかったとき、知らせ済みの印が残り、2回目の通知が出ない。
function decisionKey(run: Run): string {
  return run.pauseReason === "draft_approval"
    ? `paused:${run.id}:${run.setupVersion}`
    : `paused:${run.id}`;
}

// 失敗で終わった実行の、失敗の種類。失敗で終わっていなければ null。
function failedKind(run: Run): FailureKind | null {
  return run.result === "failed" ? run.failureKind : null;
}

/**
 * 今、人の出番になっているものを集める。
 *
 * 「今何が本当か」だけを返す。前に知らせたかは見ない。知らせるかの判断は、画面が持つ。
 * 人の出番は、次の6つである。
 *
 * - 着手の確かめが、この Mac の前で誰かが何かをしないと解けない理由で止まっている(`classifyIdleReason`)
 * - 確認待ちが上限に達している
 * - 設定の案が、人の承認を待っている(確かめから戻った案も含む)
 * - 設定の案を作れなかった
 * - CI の確かめで一時停止した項目と、設定の案の承認を待つ初期設定の項目が、人の判断を待っている。「再開」を求めた後は、待っていない
 * - 直近に終わった2回の実行が、同じ理由で続けて失敗した。ファクトリーが打ち切った実行(`isAbortedRun`)は、数えない
 *
 * 利用者が止めた一時停止と、ファクトリーが止まった一時停止は含めない。止めた本人には、言わなくても分かるため。
 * 利用の上限で止めた一時停止は、解除されれば自分で再開するので含めない。
 *
 * @param input `idleReason` は、最後の着手の確かめが着手しなかった理由。
 *   `inReviewCount` は、確認待ちの項目の数。確認待ちの上限の文に書く。
 *   `preparations` は、人の出番になっているリポジトリの準備(`listPreparationSignals`)。
 *   `pausedRuns` は、生きている一時停止の実行(`livePausedRuns`)。
 *   `recentlyFinished` は、直近に終わった実行。終わった時刻の新しい順。打ち切られた実行を除いて2件残る数を渡す。
 *   `workItems` は、項目の名前とプロダクトを引く保存先。
 * @returns 人の出番の項目。着手、リポジトリの準備、判断、失敗の順。
 */
export function listAttention(input: {
  readonly idleReason: StartIdleReason | null;
  readonly inReviewCount: number;
  readonly preparations: readonly PreparationAttention[];
  readonly pausedRuns: readonly Run[];
  readonly recentlyFinished: readonly Run[];
  readonly workItems: Pick<WorkItemRepository, "findById">;
}): readonly Attention[] {
  const decisions = input.pausedRuns.flatMap((run): Attention[] => {
    const item = input.workItems.findById(run.workItemId);
    if (
      item === undefined ||
      !isDecisionPause(run.pauseReason) ||
      run.resumeRequestedAt !== null
    ) {
      return [];
    }
    return [
      {
        key: decisionKey(run),
        kind: "decision_needed",
        reason: run.pauseReason,
        workItemId: run.workItemId,
        title: item.title,
        productId: item.effectiveProductId,
      },
    ];
  });

  // ファクトリーが打ち切った実行は、利用者にもエージェントにも原因がないので、並びから除く。
  const [newer, older] = input.recentlyFinished.filter(
    (run) => !isAbortedRun(run),
  );
  const item =
    newer === undefined
      ? undefined
      : input.workItems.findById(newer.workItemId);
  const kind = newer === undefined ? null : failedKind(newer);
  const repeated: Attention[] =
    newer !== undefined &&
    older !== undefined &&
    item !== undefined &&
    kind !== null &&
    kind === failedKind(older)
      ? [
          {
            key: `failures:${newer.id}`,
            kind: "repeated_failure",
            failureKind: kind,
            workItemId: newer.workItemId,
            title: item.title,
          },
        ]
      : [];

  return [
    ...idleAttention(input.idleReason, input.inReviewCount),
    ...input.preparations,
    ...decisions,
    ...repeated,
  ];
}
