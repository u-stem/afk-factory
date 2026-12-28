import { isAbortedRun } from "@/server/application/aborted-runs";
import type { StopResumes } from "@/server/application/paused-runs";
import type { PendingIssueChanges } from "@/server/application/pending-issue-changes";
import type { CiRepair } from "@/server/application/ports/ci-repair-store";
import type { InputRequestRepository } from "@/server/application/ports/input-request-repository";
import type { Phone } from "@/server/application/ports/phone-store";
import type { HeldRequest } from "@/server/application/ports/reply-post-store";
import type {
  AnsweredRevision,
  Run,
} from "@/server/application/ports/run-repository";
import type { ActiveScheduledCheck } from "@/server/application/ports/scheduled-check-round-store";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import {
  classifyIdleReason,
  type StartIdleReason,
} from "@/server/application/start-state";
import type { CiFailureCause, CiRepairReason } from "@/server/domain/ci-repair";
import type { InputRequest } from "@/server/domain/input-request";
import type { InternalErrorSurge } from "@/server/domain/internal-error-surge";
import type { PostMergeProblem } from "@/server/domain/post-merge";
import {
  type DecisionPauseReason,
  type FailureKind,
  isDecisionPauseReason,
} from "@/server/domain/run";
import type { ScheduledCheckBlock } from "@/server/domain/scheduled-check-round";
import { flowOf } from "@/server/domain/work-item";

/** 着手しなかった理由のうち、この Mac の前で誰かが何かをしないと解けないもの。 */
type PersonIdleReason = Extract<
  ReturnType<typeof classifyIdleReason>,
  { readonly resolution: "person" }
>["reason"];

/** 一時停止の実行が、人に待っている判断。 */
type AwaitedDecision = DecisionPauseReason | "factory_stopped";

// 一時停止の実行が待っている判断を返す。待っていなければ null。
function awaitedDecisionOf(
  run: Run,
  stopResumes: ReturnType<StopResumes>,
): AwaitedDecision | null {
  if (stopResumes.get(run.id) === "gave_up") return "factory_stopped";
  return isDecisionPauseReason(run.pauseReason) &&
    run.resumeRequestedAt === null
    ? run.pauseReason
    : null;
}

/**
 * 人の出番を知らせるタスク。画面が、通知を出す元にする。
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
      /** PR の確認待ちが上限に達し、着手を控えている。 */
      readonly kind: "review_backlog";
      /** そのときの確認待ちのタスクの数。文に書く。 */
      readonly inReviewCount: number;
      /** そのときの、人の答えを待っている入力待ちの止まりの数。確認待ちと一緒に、上限に数える。文に書く。 */
      readonly awaitingInputCount: number;
      /** そのときの、要件か設計の門で人の承認を待っている実行の数。確認待ちと一緒に、上限に数える。文に書く。 */
      readonly gateReviewCount: number;
    }
  | {
      readonly key: string;
      /** 一時停止のタスクが、人の判断を待っている。 */
      readonly kind: "decision_needed";
      /**
       * 待っている判断。`ci_files_changed` は CI のファイルの変更の承認、`requirements_review` は要件の承認、`design_review` は設計の承認である。
       * `factory_stopped` は、ファクトリーが自分では再開しなかった実行を、再開するか中止するかである。
       */
      readonly reason: AwaitedDecision;
      readonly workItemId: string;
      readonly title: string;
      /** タスクの番号。画面と `afkctl` がタスクを指す番号で、`afkctl show` に渡せる。 */
      readonly workItemNumber: number;
    }
  | {
      readonly key: string;
      /**
       * 作業が行き詰まって、入力待ちになった。人が補足を渡して続けるか、やり直すまで、進まない。
       * 鍵は、止まりの ID である。同じタスクが、やり直した後にまた止まれば、別の止まりなので、別の鍵になる。
       * エージェントの最後の文は載せない。エージェントが書いた文を、通知に出さないため。
       */
      readonly kind: "input_needed";
      readonly workItemId: string;
      readonly title: string;
      /** タスクの番号。画面と `afkctl` がタスクを指す番号で、`afkctl show` に渡せる。 */
      readonly workItemNumber: number;
    }
  | {
      readonly key: string;
      /** 直近に終わった2回の実行が、同じ理由で続けて失敗した。 */
      readonly kind: "repeated_failure";
      readonly failureKind: FailureKind;
      /**
       * 比べた2回の実行が、どちらも入力待ちの止まりで止まった実行か。
       * 真なら、画面は「失敗」でなく「止まり」と呼ぶ(`isStopRun`)。片方だけなら偽。
       */
      readonly stopped: boolean;
      /** 新しい方の実行のタスク。 */
      readonly workItemId: string;
      readonly title: string;
      /** タスクの番号。画面と `afkctl` がタスクを指す番号で、`afkctl show` に渡せる。 */
      readonly workItemNumber: number;
    }
  | {
      readonly key: string;
      /** 確認待ちのタスクの、最新の修正依頼を、直せなかった。 */
      readonly kind: "change_request_failed";
      readonly failureKind: FailureKind;
      readonly workItemId: string;
      readonly title: string;
      /** タスクの番号。画面と `afkctl` がタスクを指す番号で、`afkctl show` に渡せる。 */
      readonly workItemNumber: number;
    }
  | {
      readonly key: string;
      /** 確認待ちのタスクの、最新の修正依頼に、コミットを足さずに答えた。答えは、ファクトリーの画面でしか読めない。 */
      readonly kind: "change_request_answered";
      readonly workItemId: string;
      readonly title: string;
      /** タスクの番号。画面と `afkctl` がタスクを指す番号で、`afkctl show` に渡せる。 */
      readonly workItemNumber: number;
    }
  | {
      readonly key: string;
      /** 確認待ちのタスクの、最新の修正依頼の、直さないと決めた中身がある。理由を読んで、頼み直すかを決める。 */
      readonly kind: "change_request_declined";
      readonly workItemId: string;
      readonly title: string;
      /** タスクの番号。画面と `afkctl` がタスクを指す番号で、`afkctl show` に渡せる。 */
      readonly workItemNumber: number;
    }
  | {
      readonly key: string;
      /**
       * 確認待ちのタスクの、コメントの受け取りと、衝突と落ちた CI の自動の修正を、止めた。人の依頼を挟まない実行が、上限まで続いた。
       * 画面と CLI からの依頼を挟まずに、コメントだけで修正の実行が上限まで続いたため。
       * 画面か CLI から修正依頼を出すと、受け取りが戻る。
       */
      readonly kind: "comment_intake_paused";
      readonly workItemId: string;
      readonly title: string;
      /** タスクの番号。画面と `afkctl` がタスクを指す番号で、`afkctl show` に渡せる。 */
      readonly workItemNumber: number;
    }
  | {
      readonly key: string;
      /**
       * 調査のタスクが、結果を出して、人の確認を待っている。
       * 結果の文は載せない。エージェントが書いた文を、通知に出さないため。
       */
      readonly kind: "investigation_reported";
      readonly workItemId: string;
      readonly title: string;
      /** タスクの番号。画面と `afkctl` がタスクを指す番号で、`afkctl show` に渡せる。 */
      readonly workItemNumber: number;
    }
  | {
      readonly key: string;
      /**
       * レビューのタスクが、結果を出して、人の確認を待っている。
       * 結果の文は載せない。エージェントが書いた文を、通知に出さないため。
       */
      readonly kind: "review_reported";
      readonly workItemId: string;
      readonly title: string;
      /** タスクの番号。画面と `afkctl` がタスクを指す番号で、`afkctl show` に渡せる。 */
      readonly workItemNumber: number;
    }
  | {
      readonly key: string;
      /**
       * 確認待ちのタスクの、最新の修正の実行が返した答えのうち、GitHub への返信を止めたものがある。
       * 本文が、投稿の決まりに当たったため。止めた返信は、ファクトリーの画面でしか読めない。
       */
      readonly kind: "reply_held";
      readonly workItemId: string;
      readonly title: string;
      /** タスクの番号。画面と `afkctl` がタスクを指す番号で、`afkctl show` に渡せる。 */
      readonly workItemNumber: number;
    }
  | {
      readonly key: string;
      /**
       * 確認待ちのタスクの PR が、既定のブランチと衝突している。このままではマージできない。
       * 解くには、衝突の解消を頼む(画面か `afkctl resolve-conflict`)か、GitHub か手元で衝突を解消して、PR のブランチに push する。
       */
      readonly kind: "pull_request_conflicting";
      readonly workItemId: string;
      readonly title: string;
      /** タスクの番号。画面と `afkctl` がタスクを指す番号で、`afkctl show` に渡せる。 */
      readonly workItemNumber: number;
    }
  | {
      readonly key: string;
      /**
       * 確認待ちのタスクの PR の CI が落ちていて、ファクトリーが、これ以上進めない。
       * 解くには、GitHub で CI の結果を確かめ、修正を頼むか、CI を流し直す。
       * 鍵は、PR と先頭のコミットと、失敗を見つけた時刻で決める。同じ先頭で落ちている間は、鍵が変わらず、通知し直さない。
       * 修正依頼か CI の流し直しの間だけ消えて戻っても、画面は、この種類の印を残すので、通知し直さない(`planNotifications`)。
       */
      readonly kind: "pull_request_ci_failed";
      readonly workItemId: string;
      readonly title: string;
      /** タスクの番号。`pull_request_conflicting` と同じ。 */
      readonly workItemNumber: number;
      /** 原因。分ける前は null。値だけで、CI のログの文も、エージェントの文も持たない。 */
      readonly cause: CiFailureCause | null;
      /** 直し始めない理由か、直さないと決めた理由。 */
      readonly reason: CiRepairReason | null;
    }
  | {
      readonly key: string;
      /**
       * 終わっていないタスクの、元の Issue が、足した後に変わった。本文が編集されたか、新しいコメントが付いた。
       * 何も止まっていないので、知らせるだけである。タスクの説明は、自動では変わらない。
       * 鍵は、タスクと、見張りの起点(確認済みにした時刻。なければ、足す文を GitHub から読んだ時刻)で決める。
       * 確認済みにするまでの間に、さらに変わっても、起点は動かないので、鍵は変わらず、通知し直さない。
       * 確認済みにして起点が進むたびに、鍵が変わる。次に変われば、新しい鍵で現れて、また知らせる。画面が、消えたことを見ていなくても、同じである。
       * 変化の中身(本文も、コメントの文も、書いた人も)は載せない。ほかの人が書いた文を、通知に出さないため。載せるのは、本文の編集があったかと、新しいコメントの数だけである。
       */
      readonly kind: "issue_changed";
      readonly workItemId: string;
      readonly title: string;
      /** タスクの番号。画面と `afkctl` がタスクを指す番号で、`afkctl show` に渡せる。 */
      readonly workItemNumber: number;
      /** 本文が編集されたか。文に書く。 */
      readonly bodyEdited: boolean;
      /** 新しいコメントの数。文に書く。100 に達したときは、それ以上ある。 */
      readonly newComments: number;
    }
  | {
      readonly key: string;
      /**
       * マージした PR のタスクが、マージのコミットの CI を待ったまま、人の決めを待っている。CI が失敗したか(`ci_failed`)、終わらないまま長さが過ぎた(`ci_pending`)。
       * ファクトリーが作った PR のマージを見張る回が見つける(`PostMergeWatchStore`)。
       * 鍵は、PR を作った実行と、起きた問題で決める。問題が同じ間は、鍵が変わらず、通知し直さない。
       * 終わらなかった CI が後で失敗すると、問題が変わるので、鍵も変わり、また知らせる。
       * CI のログは、サーバーが持たないので、載せない。載せるのは、起きた問題だけである。
       */
      readonly kind: "post_merge_problem";
      readonly workItemId: string;
      readonly title: string;
      /** タスクの番号。画面と `afkctl` がタスクを指す番号で、`afkctl show` に渡せる。 */
      readonly workItemNumber: number;
      /** 起きた問題。文に書く。 */
      readonly problem: PostMergeProblem;
    }
  | {
      readonly key: string;
      /**
       * 入にした定期の確認が、流れないか、結果を出せていない。
       * 設定のファイルのために流れないとき(`command_changed`、`config_invalid`)と、動かせなかったとき(`cannot_run`)と、流し直しても確かめられない回が続いたとき(`unverified`)である。
       * コマンドと頼みは載せない。リポジトリが書いた文のうち、出すのは、人が認めた登録の名前だけである。
       * 鍵は、流し方の ID と、理由と、そうなった時刻で決める。続く間は、鍵が変わらず、通知し直さない。
       */
      readonly kind: "scheduled_check_stopped";
      readonly reason: ScheduledCheckBlock;
      readonly productId: string;
      /** 登録を持つリポジトリ(owner/name)。 */
      readonly repository: string;
      /** 登録の名前。 */
      readonly name: string;
    }
  | {
      readonly key: string;
      /**
       * 内部エラーが急に増えて、まだ収まっていない(`decideInternalErrorSurge`)。着手は止まらない。
       * 鍵は、急増と決めた時刻で決める。続く間は変わらず、通知し直さない。収まった後の次の急増は、別の鍵になる。
       * 場所と種類は載せない。内訳は、統計の「失敗」のタブで見る。
       */
      readonly kind: "internal_error_surge";
      /** 急増と決めた時刻(ISO 8601)。文に書く。 */
      readonly startedAt: string;
    }
  | {
      readonly key: string;
      /**
       * スマホが、少し前に登録された(`PHONE_NOTICE_MS`)。何も止まっていない。
       * 登録すると、この Mac の外から操作できる端末が増えるので、知らないうちに増えたことに気づけるようにする。
       */
      readonly kind: "phone_registered";
      /** スマホの側が書いた名前。信頼しない文として扱う。 */
      readonly name: string;
    };

// 着手しなかった理由から、人の出番のタスクを作る。人の出番でない理由は、何も作らない。
function idleAttention(
  reason: StartIdleReason | null,
  inReviewCount: number,
  awaitingInputCount: number,
  gateReviewCount: number,
): readonly Attention[] {
  if (reason === null) return [];
  if (reason === "review_backlog") {
    // 件数は文に書くだけで、`key` には入れない。件数が変わるたびに、通知し直さないため。
    return [
      {
        key: `idle:${reason}`,
        kind: "review_backlog",
        inReviewCount,
        awaitingInputCount,
        gateReviewCount,
      },
    ];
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

// 失敗で終わった実行の、失敗の種類。失敗で終わっていなければ null。
function failedKind(run: Run): FailureKind | null {
  return run.result === "failed" ? run.failureKind : null;
}

/** GitHub のコメントの受け取りを、上限のために止めている、確認待ちのタスクの PR。 */
export type PausedCommentIntake = {
  /** PR を作った実行。 */
  readonly originRunId: string;
  readonly workItemId: string;
};

/** 既定のブランチと衝突している、確認待ちのタスクの PR。 */
export type ConflictingPullRequest = {
  /** PR を作った実行。 */
  readonly originRunId: string;
  readonly workItemId: string;
};

// 実行が止まった入力待ちの止まりを、人が変更不要で完了にして終えたか。
// タスクが完了で、状態の履歴の最後の1行が、その実行を指す `no_change_needed` のときだけ、真になる。
function isAcceptedStop(
  run: Pick<Run, "id" | "workItemId">,
  workItems: Pick<WorkItemRepository, "findById" | "lastStatusChange">,
): boolean {
  if (workItems.findById(run.workItemId)?.status !== "done") return false;
  const last = workItems.lastStatusChange(run.workItemId);
  return last?.reason === "no_change_needed" && last.runId === run.id;
}

/**
 * 今、人の出番になっているものを集める。
 *
 * 「今何が本当か」だけを返す。前に知らせたかは見ない。知らせるかの判断は、画面が持つ。
 * 人の出番は、次の18種類である(`change_request_answered` と `change_request_declined` は、1つの項目にまとめて書く)。
 *
 * - 着手の確かめが、この Mac の前で誰かが何かをしないと解けない理由で止まっている(`classifyIdleReason`)
 * - PR の確認待ちと、人の答えを待っている入力待ちの止まりが、合わせて上限に達している
 * - CI のファイルの変更で一時停止したタスクが、人の承認を待っている。「再開」を求めた後は、待っていない
 * - ファクトリーが止まった一時停止を、自分で再開する上限を超えて、再開しなかったタスクがある(`stopResumes` の `gave_up`)。上と同じ `decision_needed` にする
 * - 作業が行き詰まって、入力待ちになったタスクが、人の答えを待っている(`input_needed`)。
 *   止まりごとに1件で、補足を渡して続けると、現れなくなる。やり直した後にまた止まれば、別の1件として現れる
 * - 直近に終わった2回の実行が、同じ理由で続けて失敗した。2回がどちらも入力待ちで止まった実行なら、`stopped` を真にする。ファクトリーが打ち切った実行(`isAbortedRun`)と、修正の実行は、数えない。新しい2件のどちらかが、人が変更不要で完了にした止まりの実行なら、知らせない(繰り返しを断ち切る)
 * - 確認待ちのタスクの、最新の実行が、失敗した修正の実行である。修正の実行はタスクを失敗にしないので、ほかに気づく場所がない。
 *   新しい実行が始まるか、タスクが確認待ちを離れると、現れなくなる
 * - 確認待ちのタスクの、最新の実行が、答えだけで終えた修正の実行である(コミットを足さずに成功した)。
 *   すべての中身に答えたときは `change_request_answered`、直さないと決めた中身があるときは `change_request_declined`。
 *   答えは、ファクトリーの画面でしか読めないので、知らせる。新しい実行が始まるか、タスクが確認待ちを離れると、現れなくなる
 *
 * - 確認待ちのタスクの、GitHub のコメントの受け取りを、上限のために止めている。
 *   画面か CLI から修正依頼を出して、数え直すと、現れなくなる
 * - 確認待ちのタスクの、最新の修正の実行の返信のうち、GitHub への投稿を止めたものがある(`reply_held`)。
 *   新しい実行が始まるか、タスクが確認待ちを離れると、現れなくなる。
 * - 確認待ちのタスクの PR が、既定のブランチと衝突している(`pull_request_conflicting`)。
 *   GitHub が衝突を解消し終えたと答えるか、タスクが確認待ちを離れると、現れなくなる
 * - 確認待ちのタスクの PR の CI が落ちていて、人が動かないと進まない(`pull_request_ci_failed`)。
 *   CI が通るか、PR の先頭が替わるか、タスクが確認待ちを離れると、現れなくなる。CI が動き直している間も、現れない
 *
 * - 調査のタスクが、確認待ちである(`investigation_reported`)。
 * - レビューのタスクが、確認待ちである(`review_reported`)。
 *   タスクが確認待ちを離れる(完了にするか、やり直す)と、現れなくなる
 *
 * - 終わっていないタスクの、元の Issue が、足した後に変わった(`issue_changed`)。
 *   確認済みにするか、タスクが終わると、現れなくなる
 * - マージした PR のタスクが、マージのコミットの CI を待ったまま、人の決めを待っている(`post_merge_problem`)。CI が失敗したか、終わらないまま長さが過ぎた。
 *   タスクが完了になる(CI が通る、人が完了にする)と、現れなくなる。1つの PR に1件である。
 * - 入にした定期の確認が、流れないか、結果を出せていない(`scheduled_check_stopped`)。
 *   コマンドが変わったか、設定のファイルの形が正しくないか、動かせなかったか、流し直しても確かめられない回が続いた。
 *   認め直すか、ファイルを直すか、また確かめられるか、流し方を決め直すか、切にすると、現れなくなる。1つの確認に1件である。
 * - 内部エラーが急に増えて、まだ収まっていない(`internal_error_surge`)。
 *   収まると、現れなくなる。人が消す操作はない。全体で1件までである。
 *
 * 利用者が止めた一時停止は含めない。止めた本人には、言わなくても分かるため。
 * ファクトリーが止まった一時停止は、自分で再開しなかったものだけを含める。
 * 利用の上限で止めた一時停止は、解除されれば自分で再開するので含めない。
 *
 * @param input `idleReason` は、最後の着手の確かめが着手しなかった理由。
 *   `inReviewCount` は、PR の確認待ちのタスクの数。PR の確認待ちの上限の文に書く。
 *   `awaitingInputCount` は、人の答えを待っている入力待ちの止まりの数。同じ上限の文に書く。
 *   `gateReviewCount` は、要件か設計の門で人の承認を待っている実行の数。同じ上限の文に書く。
 *   `inputRequests` は、人の答えを待っている入力待ちの止まり(`InputRequestRepository.listUnanswered`)。
 *   `pausedRuns` は、生きている一時停止の実行(`livePausedRuns`)。
 *   `stopResumes` は、ファクトリーが止まった一時停止の実行を、自分で再開するか(`createStopResumes`)。
 *   `recentlyFinished` は、直近に終わった実行。終わった時刻の新しい順。打ち切られた実行を除いて2件残る数を渡す。
 *   `failedRevisions` は、最新の実行が失敗した修正の実行である、確認待ちのタスクの、その実行(`listFailedRevisionsInReview`)。
 *   `answeredRevisions` は、最新の実行が、答えだけで終えた修正の実行である、確認待ちのタスクの、その実行と終わり方(`listAnsweredRevisionsInReview`)。
 *   `pausedIntakes` は、GitHub のコメントの受け取りを、上限のために止めている、確認待ちのタスクの PR。
 *   `heldReplies` は、返信の投稿を止めた依頼(`ReplyPostStore.listHeld`)。
 *   `conflictingPullRequests` は、既定のブランチと衝突している、確認待ちのタスクの PR。
 *   `failedCis` は、人が動かないと進まない CI の失敗を持つ、確認待ちのタスクの PR。
 *   `reportedRuns` は、確認待ちのタスクの、最新の実行(`listReported`)。
 *   `issueChanges` は、知らせる元の Issue の変化を持つ、終わっていないタスク(`listPendingChangeItems`)。
 *   `scheduledChecks` は、入になっている定期の確認。知らせる理由があるものだけを知らせる。
 *   `mergeProblems` は、マージのコミットの CI を待つタスクの、人に知らせる問題。CI の失敗か、終わらないまま長さが過ぎたこと(`postMergeProblemOf`)。
 *   `surge` は、続いている内部エラーの急増。なければ null。
 *   `newPhones` は、少し前に登録したスマホ(`recentPhones`)。
 *   `stops` は、実行が止まった入力待ちの止まりを引く保存先。直近の2回が、どちらも止まりかを決めるのに使う。
 *   `workItems` は、タスクの名前とプロダクトを引く保存先。
 * @returns 人の出番のタスク。着手、判断、入力待ち、失敗、直せなかった修正依頼、答えた修正依頼、止めた受け取り、止めた返信、衝突している PR、CI が落ちた PR、調査の結果、止まった定期の確認、内部エラーの急増、マージの後の問題、元の Issue の変化の順。
 *   内部エラーの急増とマージの後の問題と元の Issue の変化を最後に置くのは、何も止まっていない知らせだけだからである。ほかは、人が手を付けないと、タスクか着手が進まない。
 */
export function listAttention(input: {
  readonly idleReason: StartIdleReason | null;
  readonly inReviewCount: number;
  readonly awaitingInputCount: number;
  readonly gateReviewCount: number;
  readonly inputRequests: readonly InputRequest[];
  readonly pausedRuns: readonly Run[];
  readonly stopResumes: ReturnType<StopResumes>;
  readonly recentlyFinished: readonly Run[];
  readonly failedRevisions: readonly Run[];
  readonly answeredRevisions: readonly AnsweredRevision[];
  readonly pausedIntakes: readonly PausedCommentIntake[];
  readonly heldReplies: readonly HeldRequest[];
  readonly conflictingPullRequests: readonly ConflictingPullRequest[];
  readonly failedCis: readonly Pick<
    CiRepair,
    "originRunId" | "workItemId" | "headSha" | "detectedAt" | "cause" | "reason"
  >[];
  readonly reportedRuns: readonly Run[];
  readonly issueChanges: readonly {
    readonly workItemId: string;
    readonly changes: PendingIssueChanges;
    /** 見張りの起点。鍵に使う。 */
    readonly since: Date;
  }[];
  readonly scheduledChecks: readonly Pick<
    ActiveScheduledCheck,
    "id" | "productId" | "repository" | "name" | "block"
  >[];
  readonly mergeProblems: readonly {
    /** PR を作った実行。 */
    readonly runId: string;
    readonly workItemId: string;
    readonly problem: PostMergeProblem;
  }[];
  readonly surge: Pick<InternalErrorSurge, "startedAt"> | null;
  readonly stops: Pick<InputRequestRepository, "findByRunId">;
  readonly workItems: Pick<WorkItemRepository, "findById" | "lastStatusChange">;
  readonly newPhones: readonly Pick<Phone, "id" | "name">[];
}): readonly Attention[] {
  const decisions = input.pausedRuns.flatMap((run): Attention[] => {
    const item = input.workItems.findById(run.workItemId);
    const reason = awaitedDecisionOf(run, input.stopResumes);
    if (item === undefined || reason === null) return [];
    return [
      {
        key: `paused:${run.id}`,
        kind: "decision_needed",
        reason,
        workItemId: run.workItemId,
        title: item.title,
        workItemNumber: item.number,
      },
    ];
  });

  const inputs = input.inputRequests.flatMap((request): Attention[] => {
    const owner = input.workItems.findById(request.workItemId);
    if (owner === undefined) return [];
    return [
      {
        key: `input:${request.id}`,
        kind: "input_needed",
        workItemId: request.workItemId,
        title: owner.title,
        workItemNumber: owner.number,
      },
    ];
  });

  // ファクトリーが打ち切った実行は、利用者にもエージェントにも原因がないので、並びから除く。
  const [newer, older] = input.recentlyFinished.filter(
    (run) => !isAbortedRun(run),
  );
  // 人が「変更不要で完了にする」で終えた止まりの実行は、繰り返しを断ち切る。人が、この結果でよいと決めたため。
  // 並びからは除かない。除くと、窓が過去へずれ、決着をつけた直後に、前の2件を指す古い知らせが出直すため。
  const settled =
    (newer !== undefined && isAcceptedStop(newer, input.workItems)) ||
    (older !== undefined && isAcceptedStop(older, input.workItems));
  const item =
    newer === undefined
      ? undefined
      : input.workItems.findById(newer.workItemId);
  const kind = newer === undefined ? null : failedKind(newer);
  // 画面が「止まり」と呼ぶ実行(`isStopRun`)か。失敗で終えた実行が、入力待ちの止まりで止まったもの。
  const isStopped = (run: Run): boolean =>
    failedKind(run) !== null && input.stops.findByRunId(run.id) !== undefined;
  const repeated: Attention[] =
    newer !== undefined &&
    older !== undefined &&
    item !== undefined &&
    kind !== null &&
    kind === failedKind(older) &&
    !settled
      ? [
          {
            key: `failures:${newer.id}`,
            kind: "repeated_failure",
            failureKind: kind,
            stopped: isStopped(newer) && isStopped(older),
            workItemId: newer.workItemId,
            title: item.title,
            workItemNumber: item.number,
          },
        ]
      : [];

  const failedRequests = input.failedRevisions.flatMap((run): Attention[] => {
    const failureKind = failedKind(run);
    const owner = input.workItems.findById(run.workItemId);
    if (failureKind === null || owner === undefined) return [];
    return [
      {
        key: `change_request:${run.id}`,
        kind: "change_request_failed",
        failureKind,
        workItemId: run.workItemId,
        title: owner.title,
        workItemNumber: owner.number,
      },
    ];
  });

  const answeredRequests = input.answeredRevisions.flatMap(
    ({ run, reason }): Attention[] => {
      const owner = input.workItems.findById(run.workItemId);
      if (owner === undefined) return [];
      return [
        {
          key: `change_request:${run.id}`,
          kind:
            reason === "request_declined"
              ? "change_request_declined"
              : "change_request_answered",
          workItemId: run.workItemId,
          title: owner.title,
          workItemNumber: owner.number,
        },
      ];
    },
  );

  const pausedReceipts = input.pausedIntakes.flatMap(
    ({ originRunId, workItemId }): Attention[] => {
      const owner = input.workItems.findById(workItemId);
      if (owner === undefined) return [];
      return [
        {
          key: `comment_intake:${originRunId}`,
          kind: "comment_intake_paused",
          workItemId,
          title: owner.title,
          workItemNumber: owner.number,
        },
      ];
    },
  );

  const heldReplies = input.heldReplies.flatMap(
    ({ runId, workItemId }): Attention[] => {
      const owner = input.workItems.findById(workItemId);
      if (owner === undefined) return [];
      return [
        {
          key: `reply_held:${runId}`,
          kind: "reply_held",
          workItemId,
          title: owner.title,
          workItemNumber: owner.number,
        },
      ];
    },
  );

  const conflicts = input.conflictingPullRequests.flatMap(
    ({ originRunId, workItemId }): Attention[] => {
      const owner = input.workItems.findById(workItemId);
      if (owner === undefined) return [];
      return [
        {
          key: `pull_request_conflicting:${originRunId}`,
          kind: "pull_request_conflicting",
          workItemId,
          title: owner.title,
          workItemNumber: owner.number,
        },
      ];
    },
  );

  const failedCis = input.failedCis.flatMap(
    ({
      originRunId,
      workItemId,
      headSha,
      detectedAt,
      cause,
      reason,
    }): Attention[] => {
      const owner = input.workItems.findById(workItemId);
      if (owner === undefined) return [];
      return [
        {
          key: `pull_request_ci_failed:${originRunId}:${headSha}:${detectedAt.getTime()}`,
          kind: "pull_request_ci_failed",
          workItemId,
          title: owner.title,
          workItemNumber: owner.number,
          cause,
          reason,
        },
      ];
    },
  );

  // 確認待ちのタスクは、調査かレビューである。結果を読む画面も、文も違うので、種別で分ける。
  const reported = input.reportedRuns.flatMap((run): Attention[] => {
    const owner = input.workItems.findById(run.workItemId);
    if (owner === undefined) return [];
    const kind =
      flowOf(owner.kind) === "review"
        ? "review_reported"
        : "investigation_reported";
    return [
      {
        key: `${kind}:${run.id}`,
        kind,
        workItemId: run.workItemId,
        title: owner.title,
        workItemNumber: owner.number,
      },
    ];
  });

  // 鍵は、タスクと、見張りの起点(エポックからのミリ秒)で決める。
  // 起点は、確認済みにするたびに進み、確認済みにするまでの間は動かない。変化の数や時刻を入れると、確認済みにする前に変わるたび、通知し直してしまう。
  // タスクだけで決めると、画面が消えたことを見ていない間に確認済みにして、また変わったとき、通知されない。
  const issueChanged = input.issueChanges.flatMap(
    ({ workItemId, changes, since }): Attention[] => {
      const owner = input.workItems.findById(workItemId);
      if (owner === undefined) return [];
      return [
        {
          key: `issue_changed:${workItemId}:${since.getTime()}`,
          kind: "issue_changed",
          workItemId,
          title: owner.title,
          workItemNumber: owner.number,
          bodyEdited: changes.bodyEditedAt !== null,
          newComments: changes.newComments,
        },
      ];
    },
  );

  // 鍵は、PR を作った実行と、起きた問題で決める。問題が変われば(終わらないから失敗へ)、鍵が変わり、また知らせる。
  const mergeProblems = input.mergeProblems.flatMap(
    ({ runId, workItemId, problem }): Attention[] => {
      const owner = input.workItems.findById(workItemId);
      if (owner === undefined) return [];
      return [
        {
          key: `post_merge:${runId}:${problem}`,
          kind: "post_merge_problem",
          workItemId,
          title: owner.title,
          workItemNumber: owner.number,
          problem,
        },
      ];
    },
  );

  const stoppedChecks = input.scheduledChecks.flatMap(
    ({ id, productId, repository, name, block }): Attention[] =>
      block === null
        ? []
        : [
            {
              key: `scheduled_check:${id}:${block.reason}:${block.since.getTime()}`,
              kind: "scheduled_check_stopped",
              reason: block.reason,
              productId,
              repository,
              name,
            },
          ],
  );

  // 件数は載せない。増えるたびに文が変わると、同じ急増が、別の知らせに見えるため。
  const surges: readonly Attention[] =
    input.surge === null
      ? []
      : [
          {
            key: `internal_error_surge:${input.surge.startedAt.getTime()}`,
            kind: "internal_error_surge",
            startedAt: input.surge.startedAt.toISOString(),
          },
        ];

  const phones = input.newPhones.map(({ id, name }): Attention => ({
    key: `phone_registered:${id}`,
    kind: "phone_registered",
    name,
  }));

  return [
    ...idleAttention(
      input.idleReason,
      input.inReviewCount,
      input.awaitingInputCount,
      input.gateReviewCount,
    ),
    ...decisions,
    ...inputs,
    ...repeated,
    ...failedRequests,
    ...answeredRequests,
    ...pausedReceipts,
    ...heldReplies,
    ...conflicts,
    ...failedCis,
    ...reported,
    ...stoppedChecks,
    ...phones,
    ...surges,
    ...mergeProblems,
    ...issueChanged,
  ];
}
