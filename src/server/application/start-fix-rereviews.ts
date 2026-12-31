import type { FixRereviewWaits } from "@/server/application/fix-rereview-waits";
import { judgeRereviewPullRequest } from "@/server/application/judge-rereview-pull-request";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type {
  FixRereviewCandidate,
  FixRereviewStore,
} from "@/server/application/ports/fix-rereview-store";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { GithubReviewPullRequests } from "@/server/application/ports/github-review-pull-requests";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { scanContents } from "@/server/application/scan-contents";
import { scanTestFiles } from "@/server/application/scan-test-files";
import {
  canSkipFixRereview,
  changesOnlyDocsAndTests,
  type FixRereviewRefusal,
  type FixRereviewWait,
  type FixRereviewWaitReason,
  judgeFixRereviewFromRecords,
} from "@/server/domain/finding-fix-rereview";

export type StartFixRereviews = () => Promise<void>;

// 1つの指摘を扱った結果。`stop` は、この回の残りを読まないこと。`waiting` は、理由を持つ待ちの理由。
type Handled = {
  readonly stop: boolean;
  readonly waiting?: FixRereviewWaitReason | undefined;
};

// 待つ答え(`FixRereviewWait`)ごとの、待っている理由。「PR のレビュー」が切れている間の待ちは、理由を持たない。
const WAIT_REASONS: Readonly<
  Record<FixRereviewWait, FixRereviewWaitReason | undefined>
> = {
  wait: undefined,
  wait_label_unverified: "label_unverified",
  wait_state_unreadable: "state_unreadable",
};

function isWait(
  answer: FixRereviewRefusal | FixRereviewWait | null,
): answer is FixRereviewWait {
  return Object.hasOwn(WAIT_REASONS, String(answer));
}

/**
 * 渡した指摘を直す修正の実行が push した後に、レビューをもう一度始めるユースケースを作る。
 *
 * 見張りの回の中の、指摘を渡す段の後で流す。サーバーを起こし直しても、同じ答えになるよう、保存した記録だけから決める。
 * 「再レビューを待っている」という印は持たない。判断の記録(`review_handoffs.fix_rereview_outcome`)がない、渡した指摘のうち、運んだ修正の実行が push したものが、まだ判断していない指摘である。
 * 判断は、渡した指摘ごとに1回まで書く。始めたときも、始めなかったときも、同じ列に書くので、同じ指摘の再レビューは、二度始まらない。
 * 修正の実行が、GitHub のコメントだけ、衝突の解消だけ、落ちた CI の修正だけ、人の依頼だけの実行は、指摘を運んでいないので、再レビューを始めない。
 * 「PR のレビュー」が切れている間は、何もしない。GitHub にも問い合わせず、判断も書かない。
 *
 * 1つの指摘は、次の順に進める。
 * 1. 記録だけで決める(`judgeFixRereviewFromRecords`)。始めないなら、理由を書いて終える。レビューのタスクが確認待ちでないなら、何も書かずに次の回に回す
 * 2. 記録からは始めてよいときだけ、PR を GitHub で読み直す(`readPullRequest`)。ラベルを確かめる。読めなければ、次の回に回す。回数の上限に当たったときは、この回の残りも読まない
 * 3. PR の承認と、自動マージを読む(`PullRequestHost.state`)。読めなければ、次の回に回す。PR の先頭は、2 で読み直した PR の姿から取る
 * 4. 設定とラベル、先頭と承認と自動マージを確かめる(`judgeFixRereviewFromPullRequest`)。修正の実行を始める確かめと、同じ関数を使う。始めないなら、理由を書いて終える。確かめられないときは、何も書かずに次の回に回す。ラベルを確かめられないときと、承認と自動マージを読めないときは、待っている理由をメモリに書く(`FixRereviewWaits`)
 * 5. 待つ間に、状況が変わったかもしれないので、記録だけの確かめを、同期でもう一度行う。待った後の確かめは、書き込みのトランザクションが、さらに行う(`FixRereviewStore.start`)
 * 6. 直しが軽ければ(`canSkipFixRereview`)、再レビューを省き、レビューのタスクを完了にして、判断(`nits_fixed`)を書く。履歴の理由は `review_nits_fixed` である。確認待ちに残すと、読む人の手間だけが増えるため
 * 7. ほかは、レビューのタスクを着手待ちに戻し、判断を書く。履歴の理由は `rereview` である。着手の確かめを促す
 * 同意した先頭のコミットは、書き換えない。再レビューの準備が、修正の実行が push したコミットと、そこからファクトリーの衝突の解消だけで進んだ先頭に、同意を延ばして、方式を決める(`fixConsentedHead`、`readOnlyReasonOf`)。
 * 待つ場合は、何も書かない。期間(`POST_WINDOW_MS`)を過ぎれば、理由(`window_expired`)を書いて終える。
 * GitHub には、何も書かない。ログには、固定の文と、PR の場所と、理由だけを書く。
 * 1つの指摘の例外は、`onError` に渡し、次の指摘に進む。値が正しくない行も、その行だけを `onError` に渡す。
 *
 * @param deps 設定、判断の保存先、タスク、実行、プロダクト、GitHub から PR を読む ports、PR の状態を読む ports、時刻の ports、着手の確かめを促す関数、記録の出し先。
 * @returns 1回分を流す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createStartFixRereviews(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly store: FixRereviewStore;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<RunRepository, "listConflictResolutions">;
  readonly products: Pick<ProductRepository, "listIntakeProducts">;
  readonly github: Pick<GithubReviewPullRequests, "readPullRequest">;
  readonly pullRequests: Pick<PullRequestHost, "state">;
  /** 直しが変えたファイルを、複製から読む。 */
  readonly git: Pick<GitWorkspace, "readBlob" | "treeDiff" | "textDiff">;
  /** 待っている理由の書き先。画面が、状況の行に理由を出すために読む。 */
  readonly waits: Pick<FixRereviewWaits, "record" | "retain">;
  readonly clock: Clock;
  /** 再レビューを始めた後に呼ぶ。着手の確かめを、次の間隔を待たずに始めるため。 */
  readonly onMayStart: () => void;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
  /** 投げられた値を、書かずに数える先。もう記録した行の失敗は、`onError` の代わりに、ここへ渡す。 */
  readonly countError: (error: unknown) => void;
}): StartFixRereviews {
  // 記録だけで決める。読むたびに、設定と時計から、材料を読み直す。
  function judgeRecords(candidate: FixRereviewCandidate) {
    return judgeFixRereviewFromRecords({
      settings: { reviewFindingFix: deps.settings.get().reviewFindingFix },
      reviewStatus: candidate.reviewStatus,
      currentReview: candidate.currentReview,
      originStatus: candidate.originStatus,
      ageMs: deps.clock.now().getTime() - candidate.fixRun.finishedAt.getTime(),
    });
  }

  function refuse(
    candidate: FixRereviewCandidate,
    reason: FixRereviewRefusal,
  ): void {
    const where = `${candidate.pullRequest.repository}#${candidate.pullRequest.number}`;
    if (
      deps.store.refuse({
        reviewRunId: candidate.reviewRunId,
        fixRunId: candidate.fixRun.id,
        reason,
        at: deps.clock.now(),
      })
    ) {
      deps.log(
        `Did not start a re-review of the pull request ${where} after the fix: ${reason}`,
      );
    }
  }

  // 直しが変えたのが、文書とテストだけか。レビューした先頭から、修正の実行が push したコミットまでを見る。
  // 読めなければ偽にして、再レビューさせる。
  async function changedOnlyDocsAndTests(
    candidate: FixRereviewCandidate,
  ): Promise<boolean> {
    const { report } = candidate.lightFix;
    // 差分のほかの条件で省けないと分かれば、差分を読まない。
    if (report === null || !canSkipFixRereview(candidate.lightFix, true)) {
      return false;
    }
    const { repository } = candidate.pullRequest;
    try {
      const changes = await deps.git.treeDiff(
        repository,
        report.headSha,
        candidate.fixRun.pushedSha,
      );
      const reading = {
        git: deps.git,
        logError: (_message: string, error: unknown) => deps.onError(error),
      };
      const scan = await scanTestFiles(reading, repository, changes);
      if (!changesOnlyDocsAndTests(changes, scan)) return false;
      // 文書とテストだけでも、読む人に見えない変更があれば、再レビューさせる。
      const contents = await scanContents(
        reading,
        repository,
        { from: report.headSha, to: candidate.fixRun.pushedSha },
        { changes, counted: changes },
      );
      return contents.hidden.length === 0 && contents.unread.length === 0;
    } catch (error) {
      deps.onError(error);
      return false;
    }
  }

  // 1つの指摘を扱う。回数の上限に当たったか、設定が切れたら `stop` を返し、残りの指摘を読まない。
  async function handle(candidate: FixRereviewCandidate): Promise<Handled> {
    const { pullRequest } = candidate;
    const where = `${pullRequest.repository}#${pullRequest.number}`;
    const first = judgeRecords(candidate);
    if (first.kind === "refuse") {
      refuse(candidate, first.reason);
      return { stop: false };
    }
    if (first.kind === "wait") return { stop: false };

    const judged = await judgeRereviewPullRequest(deps, candidate);
    if (judged.kind === "unread") {
      deps.log(
        `Could not read the pull request ${where} to start a re-review after the fix (${judged.failure})`,
      );
      return { stop: judged.failure === "gh_rate_limited" };
    }
    // 切れたときは、何も書かない。
    if (judged.kind === "review_off") return { stop: true };
    if (judged.kind === "state_unread") {
      deps.log(
        `Could not read the state of the pull request ${where} to start a re-review after the fix`,
      );
      return { stop: false, waiting: "state_unreadable" };
    }
    const refusal = judged.answer;
    // 待つ答えは、何も書かずに次の回に回す。理由を持つ待ちは、理由を返す。
    if (isWait(refusal)) return { stop: false, waiting: WAIT_REASONS[refusal] };
    if (refusal !== null) {
      refuse(candidate, refusal);
      return { stop: false };
    }

    const light = await changedOnlyDocsAndTests(candidate);
    // ここから書き込みまで、await を挟まない。待っている間に、タスクや設定が動いたかもしれない。
    const fresh = deps.store.findUndecided(candidate.reviewRunId);
    if (fresh === undefined) return { stop: false };
    const again = judgeRecords(fresh);
    if (again.kind === "refuse") {
      refuse(fresh, again.reason);
      return { stop: false };
    }
    if (again.kind === "wait") return { stop: false };
    // 差分を読んだ修正の実行と、今の候補の実行が違えば、差分は当てはまらない。
    const sameFix = fresh.fixRun.pushedSha === candidate.fixRun.pushedSha;
    if (canSkipFixRereview(fresh.lightFix, light && sameFix)) {
      const finished = deps.store.finishWithoutRereview({
        reviewRunId: fresh.reviewRunId,
        fixRunId: fresh.fixRun.id,
        reviewItemId: fresh.reviewItemId,
        at: deps.clock.now(),
      });
      if (finished === "finished") {
        deps.log(
          `Finished the review of the pull request ${where} without a re-review: the fix of ${fresh.findingCount} finding(s) changed only documents and tests`,
        );
      }
      return { stop: false };
    }
    const result = deps.store.start({
      reviewRunId: fresh.reviewRunId,
      fixRunId: fresh.fixRun.id,
      reviewItemId: fresh.reviewItemId,
      pullRequestId: fresh.pullRequest.id,
      at: deps.clock.now(),
    });
    if (result === "started") {
      deps.log(
        `Started a re-review of the pull request ${where} after the fix of ${candidate.findingCount} finding(s)`,
      );
      deps.onMayStart();
    }
    return { stop: false };
  }

  // 記録した、値が正しくない行の、レビューの実行の ID。
  const reportedInvalid = new Set<string>();

  return async () => {
    if (!deps.settings.get().pullRequestReview) return;
    let reads: ReturnType<FixRereviewStore["listUndecided"]>;
    try {
      reads = deps.store.listUndecided();
    } catch (error) {
      deps.onError(error);
      return;
    }
    deps.waits.retain(
      new Set(
        reads.flatMap((read) =>
          read.kind === "candidate" ? [read.candidate.reviewRunId] : [],
        ),
      ),
    );
    for (const read of reads) {
      if (read.kind === "invalid") {
        // 値が正しくない行は、直るまで毎回読める。記録は、プロセスごとに、行ごとに1回にし、件数には毎回入れる。
        if (reportedInvalid.has(read.reviewRunId)) {
          deps.countError(read.error);
        } else {
          reportedInvalid.add(read.reviewRunId);
          deps.onError(read.error);
        }
        continue;
      }
      try {
        const handled = await handle(read.candidate);
        deps.waits.record(read.candidate.reviewRunId, handled.waiting ?? null);
        // 回数の上限に当たったか、設定が切れたときは、この回の残りを読まない。
        if (handled.stop) return;
      } catch (error) {
        deps.onError(error);
      }
    }
  };
}
