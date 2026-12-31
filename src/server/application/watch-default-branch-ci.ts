import { createLogOnce } from "@/server/application/log-once";
import type { Clock } from "@/server/application/ports/clock";
import type { GithubMergeChecks } from "@/server/application/ports/github-merge-checks";
import type { ScheduledCheckProblemStore } from "@/server/application/ports/scheduled-check-problem-store";
import type {
  ActiveScheduledCheck,
  ScheduledCheckRoundStore,
} from "@/server/application/ports/scheduled-check-round-store";
import { failsForAllRepositories } from "@/server/domain/gh-failure";
import { isOneOf } from "@/server/domain/is-one-of";
import type { DefaultBranchCi } from "@/server/domain/post-merge";
import { failedInCi } from "@/server/domain/scheduled-check";
import { SCHEDULED_CHECK_CONFIG_BLOCKS } from "@/server/domain/scheduled-check-round";

/**
 * 既定のブランチの CI が、点検と同じコマンドで落ちたとき、その点検を、予定を待たずに流すよう頼むユースケースを作る。
 *
 * 点検が見つける問題(依存の脆弱性など)は、コードを変えなくても起きる。CI が同じコマンドを流していれば、点検の時刻より先に落ちるためである。
 * ほかの手順で落ちたときは、頼まない。CI と関わりのない点検(調べものなど)を、CI が落ちるたびに流さないため。
 * 同じコマンドかは、落ちた手順の名前で決める(`failedInCi`)。
 * 頼むのは、1つの点検につき、落ちたコミット1つに1回である。落ちたままの間に、同じ点検を繰り返さないため(`requestForCiFailure`)。
 * 頼んだ後の進み方は、人が「今すぐ点検」を押したときと同じである。次の予定は変わらない。
 *
 * 流せないと分かっている点検には、頼まない。
 * - 前に足したタスクが終わっていない。流しても、結果は「前回のタスクが未完了」になるだけであるため
 * - 流しているか、もう頼まれている
 * - 設定のファイルのために流せない
 *
 * 頼む点検のあるリポジトリだけを、1つにつき1回、GitHub に問い合わせる。なければ、保存先を読むだけで終わる。
 * 読めなかったときは、次の回にまた読む。どのリポジトリでも起きる失敗(`failsForAllRepositories`)は、その回を止める。
 * 例外は `onError` に渡し、その回を終える。GitHub には、何も書かない。
 *
 * @param deps 点検の行と見つけた問題の保存先、既定のブランチの CI を読む ports、時刻、サーバーを止めたか、点検の見張りをすぐ動かす口、記録の出し先。
 * @returns 1回分を流す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createWatchDefaultBranchCi(deps: {
  readonly rounds: Pick<
    ScheduledCheckRoundStore,
    "listActive" | "requestForCiFailure"
  >;
  readonly problems: Pick<ScheduledCheckProblemStore, "hasOpenItem">;
  readonly github: Pick<GithubMergeChecks, "readDefaultBranchCi">;
  readonly clock: Clock;
  readonly isStopped: () => boolean;
  readonly onRequested: () => void;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): () => Promise<void> {
  const readLogs = createLogOnce(deps.log);

  function canRun(check: ActiveScheduledCheck): boolean {
    return (
      check.attemptId === null &&
      check.requestedAt === null &&
      !isOneOf(SCHEDULED_CHECK_CONFIG_BLOCKS, check.block?.reason) &&
      !deps.problems.hasOpenItem(check)
    );
  }

  function requestFailed(
    checks: readonly ActiveScheduledCheck[],
    { headSha, failedSteps }: DefaultBranchCi,
  ): void {
    const requested = checks.filter(
      ({ id, approvedCommand }) =>
        failedInCi(approvedCommand, failedSteps) &&
        deps.rounds.requestForCiFailure(id, headSha, deps.clock.now()),
    );
    for (const { id } of requested) {
      deps.log(
        `Scheduled check ${id} runs early: the CI of the default branch failed at its command`,
      );
    }
    if (requested.length > 0) deps.onRequested();
  }

  async function watchAll(): Promise<void> {
    const byRepository = Map.groupBy(
      deps.rounds.listActive().filter(canRun),
      ({ repository }) => repository,
    );
    for (const [repository, checks] of byRepository) {
      const answer = await deps.github.readDefaultBranchCi(repository);
      if (deps.isStopped()) return;
      if (!answer.ok) {
        readLogs.log(
          `Could not read the CI of the default branch of ${repository} (${answer.failure})`,
        );
        if (failsForAllRepositories(answer.failure)) return;
        continue;
      }
      if (answer.value !== null) requestFailed(checks, answer.value);
    }
  }

  return async () => {
    if (deps.isStopped()) return;
    try {
      await watchAll();
    } catch (error) {
      deps.onError(error);
    } finally {
      readLogs.endRound();
    }
  };
}
