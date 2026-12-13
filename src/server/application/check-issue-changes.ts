import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GithubIssues } from "@/server/application/ports/github-issues";
import type { IssueIntakeStore } from "@/server/application/ports/issue-intake-store";
import { judgeIssueChanges } from "@/server/domain/issue-change";

export type CheckIssueChanges = () => Promise<void>;

/**
 * Issue から足した作業項目の元の Issue に、足した後の本文の編集とコメントの追加がないかを確かめるユースケースを作る。
 *
 * 終わっていない、Issue から足した項目(`IssueIntakeStore.listChangeWatchItems`)の Issue を、起点を添えて、まとめて読む。
 * 項目ごとに、見張りの起点より後の変化を決め(`judgeIssueChanges`)、保存先に書く。
 * 回ごとに、GitHub が今返す値で書き換える。何度流しても同じで、消えたコメントは数から外れる。
 * 書くのは、時刻と数だけである。Issue の本文とコメントの文は、読まない(ports が返さない)。
 * 本文の編集も、コメントも、作業項目には取り込まない。利用者が知って、自分で取り込むか決める(`docs/factory/pipeline.md` の「足した後の変化」)。
 * 次の場合は、何も変えない。
 * - Issue からの追加が切れている。GitHub にも問い合わせない
 * - 読めなかった。ログに残し、次の回に試す。同じ文のログは、続けては出さない
 * - GitHub が、その Issue を返さなかった(消えた、権限がない、形が読めなかった)。前に書いた変化を、そのままにする
 *   形が読めなかった数は、読む側(`GithubIssues.readIssueChanges`)が、ログに残す
 * 読んでいる間に、項目が終わったり、確認済みにされたりしたかもしれない。書く前に見張る項目を読み直し、その起点で決める。
 * 読み直しから書くまでの間に、await を挟まない。保存先は同期で、サーバーは1つのプロセスなので、その間に確認済みは入らない。
 * 1つの項目の例外は、`onError` に渡し、次の項目に進む。
 * ログには、固定の文だけを書く。Issue の場所も、文も書かない。
 *
 * @param deps 設定、Issue の扱いの保存先、Issue の変化を読む ports、記録の出し先。
 * @returns 1回分を流す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createCheckIssueChanges(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly store: Pick<
    IssueIntakeStore,
    "listChangeWatchItems" | "recordChanges"
  >;
  readonly github: Pick<GithubIssues, "readIssueChanges">;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): CheckIssueChanges {
  const enabled = () => deps.settings.get().issueIntake;
  // 最後に出した、読めなかったことのログ。同じ文を、毎回の回で出さないため。メモリだけに持つ。
  let lastFailure: string | undefined;

  return async () => {
    if (!enabled()) return;
    const candidates = deps.store.listChangeWatchItems();
    if (candidates.length === 0) return;
    // 起点を添えて頼む。ログインしているユーザーのコメントの本文は、起点より後のものだけを読むため。
    const answer = await deps.github.readIssueChanges(
      candidates.map((candidate) => ({
        id: candidate.issueId,
        since: candidate.since,
      })),
    );
    if (!answer.ok) {
      const message = `Could not read the changes of the Issues of the work items (${answer.failure})`;
      if (message !== lastFailure) deps.log(message);
      lastFailure = message;
      return;
    }
    lastFailure = undefined;
    // 待つ間に、設定が切れたかもしれない。切れていれば、何も変えない。
    if (!enabled()) return;
    // ここから先は、待たずに同期で進む。
    for (const item of deps.store.listChangeWatchItems()) {
      const observed = answer.value.get(item.issueId);
      if (observed === undefined) continue;
      try {
        deps.store.recordChanges(
          item.workItemId,
          judgeIssueChanges(item.since, observed),
        );
      } catch (error) {
        deps.onError(error);
      }
    }
  };
}
