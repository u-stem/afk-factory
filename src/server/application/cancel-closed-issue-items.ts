import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GithubIssues } from "@/server/application/ports/github-issues";
import type { IssueIntakeStore } from "@/server/application/ports/issue-intake-store";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

export type CancelClosedIssueItems = () => Promise<void>;

/**
 * Issue が閉じられた、着手していないタスクを、中止にするユースケースを作る。
 *
 * Issue から足したタスクのうち、着手していないもの(`IssueIntakeStore.listUnstartedItems`)の Issue の状態を、まとめて読む。
 * 閉じられていれば、タスクを中止にする。履歴の理由は `issue_closed` で、ファクトリーが移したものとして残す。
 * 次の場合は、何も変えない。
 * - Issue からの追加が切れている。GitHub にも問い合わせない
 * - 状態を読めなかった。ログに残し、次の回に試す。同じ文のログは、続けては出さない
 * - Issue の状態が、開いているか、分からない(引けなかった)
 * - 実行を1つでも始めたタスク。保存先が、着手していないタスクだけを返す
 * 読んでいる間に、タスクが着手されたかもしれない。中止にする前に、着手していないタスクを読み直し、その中のタスクだけを中止にする。
 * 読み直しと中止の間に、await を挟まない。保存先は同期で、サーバーは1つのプロセスなので、その間に着手は入らない。
 * 中止にする移し方は、状態を `from` に決めて書く(`WorkItemRepository.finish`)。状態が変わっていれば、書かない。
 * Issue には、コメントを書かない。
 * 一度中止にしたタスクは、利用者がやり直しても、同じ理由では、もう中止にしない(保存先が、履歴で見分ける)。
 * 1つのタスクの例外は、`onError` に渡し、次のタスクに進む。
 * ログには、固定の文と、Issue の場所だけを書く。タイトルと本文は書かない。
 *
 * @param deps 設定、Issue の扱いの保存先、Issue の状態を読む ports、タスクの保存先、時刻の ports、記録の出し先。
 * @returns 1回分を流す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createCancelClosedIssueItems(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly store: Pick<IssueIntakeStore, "listUnstartedItems">;
  readonly github: Pick<GithubIssues, "readIssueStates">;
  readonly workItems: Pick<WorkItemRepository, "finish">;
  readonly clock: Clock;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): CancelClosedIssueItems {
  const enabled = () => deps.settings.get().issueIntake;
  // 最後に出した、読めなかったことのログ。同じ文を、毎回の回で出さないため。メモリだけに持つ。
  let lastFailure: string | undefined;

  return async () => {
    if (!enabled()) return;
    const candidates = deps.store.listUnstartedItems();
    if (candidates.length === 0) return;
    const answer = await deps.github.readIssueStates(
      candidates.map((candidate) => candidate.issueId),
    );
    if (!answer.ok) {
      const message = `Could not read the state of the Issues of the waiting work items (${answer.failure})`;
      if (message !== lastFailure) deps.log(message);
      lastFailure = message;
      return;
    }
    lastFailure = undefined;
    // 待つ間に、設定が切れたかもしれない。切れていれば、何も変えない。
    if (!enabled()) return;
    // ここから先は、待たずに同期で進む。
    for (const item of deps.store.listUnstartedItems()) {
      if (answer.value.get(item.issueId) !== "closed") continue;
      try {
        const canceled = deps.workItems.finish(
          item.workItemId,
          item.status,
          "canceled",
          {
            at: deps.clock.now(),
            actor: "factory",
            reason: "issue_closed",
            runId: null,
          },
        );
        if (canceled) {
          deps.log(
            `Canceled the work item of the Issue ${item.repository}#${item.number}: the Issue is closed`,
          );
        }
      } catch (error) {
        deps.onError(error);
      }
    }
  };
}
