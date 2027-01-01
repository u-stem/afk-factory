import type { Clock } from "@/server/application/ports/clock";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { InputRequestRepository } from "@/server/application/ports/input-request-repository";
import type { RunCleanupRepository } from "@/server/application/ports/run-cleanup-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { WorkItemSplitRepository } from "@/server/application/ports/work-item-split-repository";
import type { RunControl } from "@/server/application/run-control";
import { workTreePath } from "@/server/application/run-paths";
import { workTreeOwnerId } from "@/server/domain/run";
import type { WorkItem } from "@/server/domain/work-item";
import { canTransition } from "@/server/domain/work-item-status";

/**
 * やり直しの結果。
 *
 * - `not_found`: タスクがないか、消してある
 * - `not_retryable`: 今の状態ではやり直せない
 * - `split_not_retryable`: 設計でサブタスクに分けた親である。中止にした親も含む
 */
type RetryWorkItemResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "not_found" | "not_retryable" | "split_not_retryable";
    };

/**
 * やり直しを求めた入口。
 *
 * 結果の確認と回答を任せていない間は、MCP の入口は、確認待ちの調査とレビューと、入力待ちのタスクをやり直せない。承認を任せていない間は、再発防止の保留もやり直せない。
 * 調査と入力待ちは、まだ読まれていない結果や止まりを、呼んだ Claude が消し、
 * 確認待ちの調査の上限と、入力待ちを数える PR の確認待ちの上限を、人が読まないまま空けられないようにするため。
 * 任せる間は、結果や止まりを読んで、最初からやり直すと決めることも、任せた判断に含まれるので、やり直せる。
 * 再発防止のタスクの保留は、やり直すと着手待ちへ移り、保留を解くことと同じ承認になるため。
 * 新しいモデルに足す、指示の見直しのタスクの保留も、追加元が同じなので、同じに扱う。
 */
type RetryEntry = "human" | "mcp";

export type RetryWorkItem = (
  id: string,
  entry: RetryEntry,
) => Promise<RetryWorkItemResult>;

// MCP の入口が、やり直せないタスクか。理由は `RetryEntry` にある。
function keptFromMcp(
  item: Pick<WorkItem, "status" | "source">,
  delegated: {
    readonly documentApprovalDelegated: () => boolean;
    readonly resultAnswersDelegated: () => boolean;
  },
): boolean {
  if (item.status === "reported" || item.status === "awaiting_input") {
    return !delegated.resultAnswersDelegated();
  }
  return (
    item.status === "on_hold" &&
    item.source === "improvement" &&
    !delegated.documentApprovalDelegated()
  );
}

/**
 * 失敗か中止のタスクを、着手待ちに戻すユースケースを作る。
 *
 * 並び順は変えない。次の着手は、最初から流し直す。
 * 着手待ちへ戻すときは、ファクトリーがパターンを選び直せるようにする(`resetPatternJudgement`)。ただし、MCP の入口がやり直したときは、選び直させない。戻したら `onRetried` を呼び、判断を急がせる。
 * 先に、タスクのすべての実行の worktree を、残っていれば消す。消せなければ例外を投げ、状態は変えない。
 * 消す実行の片付けの予定は、worktree を消す前に取り出す。消せなければ、予定を戻す。
 * 止めた流れがまだ動いていれば、`not_retryable` を返す。
 * 確認待ちの調査とレビューと、入力待ちのタスクは、結果の確認と回答を任せていない間(`resultAnswersDelegated`)は、人の入口(画面、CLI、API)だけがやり直せる。MCP の入口には `not_retryable` を返す。
 * 再発防止(追加元が `improvement`)の保留は、承認を任せていない間(`documentApprovalDelegated`)は、人の入口だけがやり直せる。保留からのやり直しは、着手待ちへ移すので、保留を解くことと同じ承認になるため。
 * 新しいモデルに足す、指示の見直しのタスクも、追加元が同じなので、同じに扱う。
 * 設計でサブタスクに分けた親(分割の行を持つ親)は、どの入口にも、状態を見る前に `split_not_retryable` を返す。中止にした親も同じである。
 * やり直した親がもう一度分ける案を出すと、前の分割と食い違い、承認がいつも食い違いで断られるため。
 * 人は、サブタスクをやり直すか、新しいタスクを足す。
 * 入力待ちのタスクと、入力待ちから中止したタスクをやり直すときは、開いた止まりを閉じる。作業のフォルダは、連なりの全実行の分を消す。
 * 止まりは、最初の await の前に、同期で閉じる。消している間に、続きの実行が始まらず、遅れた「続ける」も答えられない。消せなければ、開き直す。
 * 片付けの予定は、作業のフォルダを持つ実行の ID で取り出す(続きの実行は、連なりの最初の実行)。
 *
 * @param deps タスクと実行と入力待ちの止まりの保存先、設計で分けたサブタスクの保存先、git の ports、片付けの予定の保存先、実行の流れ、実行の場所の置き場、時刻の ports、承認を任せるかと、確認と回答を任せるかを読む関数。
 * @returns 戻したら成功を、タスクがないか消してあれば `not_found` を、サブタスクに分けた親なら `split_not_retryable` を、失敗でも中止でもないか止めた流れがまだ動いていれば `not_retryable` を返す関数。
 */
export function createRetryWorkItem(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "setStatus">;
  readonly runs: Pick<RunRepository, "listByWorkItem">;
  /** タスクが、設計でサブタスクに分けた親かを見る。 */
  readonly splits: Pick<WorkItemSplitRepository, "findByParent">;
  readonly git: Pick<GitWorkspace, "removeWorktree">;
  /** 入力待ちの止まりを、作業のフォルダを消す前に閉じ、消せなかったときに開き直す。 */
  readonly inputRequests: Pick<
    InputRequestRepository,
    "findOpen" | "close" | "reopen"
  >;
  readonly cleanups: Pick<RunCleanupRepository, "take" | "schedule">;
  /** 止めた流れが、まだ動いていないかを見る。 */
  readonly control: Pick<RunControl, "isActive">;
  /** `runs` は、実行の場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  readonly clock: Clock;
  /** 要件と設計の承認を、MCP の入口に任せているか。再発防止の保留を、その入口がやり直せるかを決める。 */
  readonly documentApprovalDelegated: () => boolean;
  /** 結果の確認と回答を、MCP の入口に任せているか。確認待ちと入力待ちのタスクを、その入口がやり直せるかを決める。 */
  readonly resultAnswersDelegated: () => boolean;
  /** 着手待ちに戻したときに呼ぶ。判断を待つタスクの、パターンの判断を急がせる。省くと、呼ばない。 */
  readonly onRetried?: () => void;
}): RetryWorkItem {
  return async (id, entry) => {
    const item = deps.workItems.findById(id);
    if (item === undefined) return { ok: false, reason: "not_found" };
    if (deps.splits.findByParent(id) !== undefined) {
      return { ok: false, reason: "split_not_retryable" };
    }
    if (
      !canTransition(item.status, "todo") ||
      (entry === "mcp" && keptFromMcp(item, deps))
    ) {
      return { ok: false, reason: "not_retryable" };
    }
    const runs = deps.runs.listByWorkItem(id);
    // 中止で止めた流れが、まだ git の手順の途中なら、やり直さない。消した後に、流れが worktree を作り直して残すため。
    if (runs.some((run) => deps.control.isActive(run.id))) {
      return { ok: false, reason: "not_retryable" };
    }
    // 入力待ちの止まりは、最初の await の前に、同期で閉じる。作業のフォルダを消している間に、
    // 答えた止まりの続きの実行が始まったり、遅れて届いた「続ける」が答えたりして、消している途中の作業のフォルダの上で動かないため。
    // 入力待ちから中止したタスクの、開いたままの止まりも同じ。中止を元に戻されても、答えられる止まりがない。
    // 答えた時刻と補足は残す。作業のフォルダを消せなかったときは、開き直して、元の状態に戻す。
    const open =
      item.status === "awaiting_input" || item.status === "canceled"
        ? deps.inputRequests.findOpen(id)
        : undefined;
    const closed =
      open !== undefined && deps.inputRequests.close(open.id, deps.clock.now())
        ? open
        : undefined;
    // 途中で切れた実行や、patch を書けなかった実行の worktree は、失敗にしても残してある。
    // 既に片付けた worktree は、`removeWorktree` が何もしない。
    for (const run of runs) {
      // 消す前に予定を取り出す。消している間に中止を元に戻されても、予定がないので、worktree のない一時停止や入力待ちを作らないため。
      // 予定は、中止と元に戻す操作と同じく、作業のフォルダを持つ実行の ID で書いてある(続きの実行は、連なりの最初の実行)。
      const cleanup = deps.cleanups.take(workTreeOwnerId(run));
      try {
        await deps.git.removeWorktree(
          run.repository,
          workTreePath(deps.dirs, workTreeOwnerId(run)),
          run.branch,
        );
      } catch (error) {
        // 消せなかった worktree は、後の片付けで消せるよう、予定を戻す。
        if (cleanup !== undefined) deps.cleanups.schedule(cleanup);
        if (closed !== undefined) deps.inputRequests.reopen(closed.id);
        throw error;
      }
    }
    // 消している間に状態が変わっていれば、戻さない。
    const retried = deps.workItems.setStatus(id, item.status, "todo", {
      at: deps.clock.now(),
      actor: "human",
      reason: "retry",
      runId: null,
      // やり直すと新しい PR になる。古い PR への依頼は始められないので、取り下げる。
      withdrawRequests: true,
      // ファクトリーが、パターンを選び直せるようにする。ファクトリーが選んだ既定のパターンと判断の印を消す。
      // 選んだ要件から始めるパターンと、人の選びは残す(保存先が決める)。
      // MCP の入口は、消さない。やり直しで判断を何度も起こさせて、金額を使わせないため(docs/development/entries.md)。
      ...(entry === "mcp" ? {} : { resetPatternJudgement: true }),
      // 入力待ちの止まりは、続けないと決まったので閉じる。入力待ちから中止したタスクの、開いたままの止まりも同じ。
      // 次に止まったときの止まりと、区別するため。
      ...(item.status === "awaiting_input" || item.status === "canceled"
        ? { inputRequests: "close" as const }
        : {}),
    });
    if (!retried) return { ok: false, reason: "not_retryable" };
    deps.onRetried?.();
    return { ok: true };
  };
}
