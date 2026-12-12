import type { FindingFixHolds } from "@/server/application/finding-fix-holds";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GithubReviewPullRequests } from "@/server/application/ports/github-review-pull-requests";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { PullRequestIntakeStore } from "@/server/application/ports/pull-request-intake-store";
import type {
  HandoffCandidate,
  ReviewHandoffStore,
} from "@/server/application/ports/review-handoff-store";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { ReviewOriginResolver } from "@/server/application/resolve-review-origin";
import { judgeReviewLabel } from "@/server/application/review-label";
import type { ReviewTextGate } from "@/server/application/review-text-gate";
import type {
  NewChangeRequestEntry,
  NewFindingEntry,
} from "@/server/domain/change-request";
import type { FactorySettings } from "@/server/domain/factory-settings";
import { REQUEST_ENTRIES_MAX } from "@/server/domain/github-comment";
import {
  FINDING_FIX_LIMIT,
  type ReviewReport,
} from "@/server/domain/pull-request-review";
import {
  type HandoffRefusal,
  judgeHandoffFromPullRequest,
  judgeHandoffFromRecords,
  postStandingForHandoff,
} from "@/server/domain/review-handoff";

export type HandOffReviewFindings = () => Promise<void>;

/**
 * ファクトリーが作った PR のレビューの指摘を、元の項目の修正に渡すユースケースを作る。
 *
 * 見張りの回の中の、レビューの投稿の後の段で流す。サーバーを起こし直しても、同じ答えになるよう、保存した記録だけから決める。
 * 「渡すのを待っている」という印は持たない。判断の記録(`review_handoffs`)がないレビューの実行が、まだ判断していない実行である。
 * 判断は、実行ごとに1回まで書く。渡した実行も、渡さなかった実行も、同じ表に書くので、同じ指摘を2回渡さない。
 * 「PR のレビュー」が切れている間は、何もしない。GitHub にも問い合わせず、判断も書かない。
 *
 * 1つの実行は、次の順に進める。
 * 1. 記録だけで決める(`judgeHandoffFromRecords`)。渡さないなら、理由を書いて終える。投稿が片付くのを待つなら、何も書かずに次の回に回す
 * 2. 記録からは渡してよいときだけ、PR を GitHub で読み直す(`readPullRequest`)。読めなければ、次の回に回す。回数の上限に当たったときは、この回の残りも読まない
 * 3. PR が開いていて、ラベルが今も付いていて、先頭がレビューした版のままかを確かめる(`judgeHandoffFromPullRequest`)。渡さないなら、理由を書いて終える。ラベルを付けた人を確かめられないときは、何も書かずに次の回に回す
 * 3b. 投稿の関所を通っていないレビュー(「レビューの投稿」が切れていたか、投稿しなかったか、書けなかった)は、投稿と同じ関所にかける(`ReviewTextGate`)。止める理由に当たれば、その理由を書いて終える。秘密の値の走査を終えられなければ、何も書かずに次の回に回す
 * 4. 待つ間に、状況が変わったかもしれないので、記録だけの確かめを、同期でもう一度行う。待った後の確かめは、書き込みのトランザクションが、さらに行う(`ReviewHandoffStore.handOff`)
 * 5. 指摘1件を、依頼の中身1件にして、元の項目の修正依頼に渡す。判断も、同じトランザクションで書く
 * 新しい依頼を作ったときは、着手の確かめを促す。実行を始めるのは、着手の確かめである。自動進行が切れているか、使用率が高い間は、始まらない。
 * GitHub には、何も書かない。ログには、固定の文と、PR の場所と件数だけを書く。指摘の文は書かない。
 * 渡した後も、並んでいる指摘だけの依頼のラベルを、回ごとに確かめ直す(`recheckQueuedFindings`)。
 * 並んでいる間に、ラベルが外されたか、PR が閉じられたかを、着手の確かめが知るため。確かめた結果は、メモリに書く(`FindingFixHolds`)。
 * 1つの実行の例外は、`onError` に渡し、次の実行に進む。値が正しくない行も、その行だけを `onError` に渡す。
 * 待つ場合(投稿が片付かない、元の項目が実行中など、並んでいる依頼に空きがない、ラベルを付けた人を確かめられない、走査を終えられない)は、何も書かない。期間(`REVIEW_POST_WINDOW_MS`)を過ぎれば、理由(`window_expired`)を書いて終える。
 *
 * @param deps 設定、判断の保存先、作業項目、PR の記録、元の項目を引く関数、実行、GitHub から PR を読む ports、プロダクト、時刻と ID の ports、着手の確かめを促す関数、記録の出し先。
 * @returns 1回分を流す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createHandOffReviewFindings(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly store: ReviewHandoffStore;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly pullRequests: Pick<PullRequestIntakeStore, "findByWorkItem">;
  readonly origins: Pick<ReviewOriginResolver, "originForHandoff">;
  readonly runs: Pick<RunRepository, "lastPushedSha">;
  readonly github: Pick<GithubReviewPullRequests, "readPullRequest">;
  /** 「レビューの投稿」と同じ、本文の関所。 */
  readonly textGate: ReviewTextGate;
  /** 並んでいる指摘だけの依頼の、ラベルの確かめの結果の書き先。着手の確かめが読む。 */
  readonly holds: Pick<FindingFixHolds, "record" | "retain">;
  /**
   * 新しい依頼を作るときに、先頭へ持ち越す中身を返す。失敗か中止の修正の実行の依頼の、GitHub のコメントと指摘(`carriedEntries`)。
   * 受け取りは、依頼にしたコメントを二度と受け取らないので、新しい依頼を作る前に持ち越さないと、失敗した依頼のコメントが消える。
   */
  readonly carried: (
    workItemId: string,
    originRunId: string,
  ) => NewChangeRequestEntry[];
  readonly products: Pick<ProductRepository, "listIntakeProducts">;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** 新しい依頼を作った後に呼ぶ。着手の確かめを、次の間隔を待たずに始めるため。 */
  readonly onMayStart: () => void;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): HandOffReviewFindings {
  // 記録だけで決める。読むたびに、保存先と設定から、材料を読み直す。
  function judgeRecords(
    candidate: HandoffCandidate,
    settings: FactorySettings,
  ) {
    const item = deps.workItems.findById(candidate.reviewItemId);
    // 項目が消えていれば、判断しない。次の回は、候補に挙がらない。
    if (item === undefined) return undefined;
    const target = deps.pullRequests.findByWorkItem(candidate.reviewItemId);
    const origin = deps.origins.originForHandoff(
      target,
      candidate.reviewItemId,
    );
    return {
      item,
      origin,
      verdict: judgeHandoffFromRecords({
        report: candidate.report,
        settings: { reviewFindingFix: settings.reviewFindingFix },
        reviewStatus: item.status,
        origin:
          origin === null
            ? null
            : {
                verified: origin.verified,
                current: origin.current,
                status: origin.item.status,
                kind: origin.item.kind,
              },
        trusted: candidate.trusted,
        ageMs: deps.clock.now().getTime() - candidate.finishedAt.getTime(),
        post: postStandingForHandoff(
          candidate.post,
          settings.pullRequestReviewPosting,
        ),
        rounds: candidate.rounds,
        lastPushedSha:
          origin === null ? null : deps.runs.lastPushedSha(origin.originRunId),
      }),
    };
  }

  function refuse(candidate: HandoffCandidate, reason: HandoffRefusal): void {
    const where = `${candidate.pullRequest.repository}#${candidate.pullRequest.number}`;
    if (
      deps.store.refuse(
        candidate.runId,
        reason,
        candidate.findingCount,
        deps.clock.now(),
      )
    ) {
      deps.log(
        `Did not hand off the findings of the review of ${where}: ${reason}`,
      );
    }
  }

  // 1つの実行を扱う。回数の上限に当たったら `stop` を返し、残りの実行も、この回は読まない。
  async function handle(
    candidate: HandoffCandidate,
  ): Promise<{ readonly stop: boolean }> {
    const where = `${candidate.pullRequest.repository}#${candidate.pullRequest.number}`;
    const first = judgeRecords(candidate, deps.settings.get());
    if (first === undefined) return { stop: false };
    if (first.verdict.kind === "refuse") {
      refuse(candidate, first.verdict.reason);
      return { stop: false };
    }
    if (first.verdict.kind === "wait") return { stop: false };
    const { report } = first.verdict;

    const answer = await deps.github.readPullRequest(candidate.pullRequest.id);
    if (!answer.ok) {
      deps.log(
        `Could not read the pull request ${where} to hand off the findings (${answer.failure})`,
      );
      return { stop: answer.failure === "gh_rate_limited" };
    }
    // 待つ間に、設定が切れたかもしれない。切れたときは、何も書かない。
    if (!deps.settings.get().pullRequestReview) return { stop: true };
    const snapshot = answer.value;
    const label =
      snapshot === null
        ? "trusted"
        : labelOf(
            judgeReviewLabel(deps, {
              productId: first.item.effectiveProductId,
              snapshot,
              number: candidate.pullRequest.number,
              url: candidate.pullRequest.url,
            }),
          );
    const refusal = judgeHandoffFromPullRequest({
      pullRequest:
        snapshot === null
          ? null
          : { state: snapshot.state, headSha: snapshot.headSha },
      label,
      reviewedHeadSha: report.headSha,
    });
    if (refusal === "wait") return { stop: false };
    if (refusal !== null) {
      refuse(candidate, refusal);
      return { stop: false };
    }
    // 投稿の関所を通っていないレビューは、渡す前に同じ関所にかける。
    if (first.verdict.textGate) {
      // 元の項目へ渡すのは、書き換える前の題と本文である。書き換えた文だけでなく、渡す文も確かめる。
      const held = await deps.textGate.gate(
        deps.textGate.render(report),
        candidate.runId,
        report.findings.flatMap((finding) => [finding.title, finding.body]),
      );
      if (held === "leak_scan_failed") return { stop: false };
      if (held !== undefined) {
        refuse(candidate, held);
        return { stop: false };
      }
    }

    // ここから書き込みまで、await を挟まない。待っている間に、元の項目や依頼が動いたかもしれない。
    // 投稿の状態、連なり、渡した回数も、保存先から読み直す。
    const fresh = deps.store.findUndecided(candidate.runId);
    if (fresh === undefined) return { stop: false };
    const again = judgeRecords(fresh, deps.settings.get());
    if (again === undefined) return { stop: false };
    if (again.verdict.kind === "refuse") {
      refuse(candidate, again.verdict.reason);
      return { stop: false };
    }
    if (again.verdict.kind === "wait" || again.origin === null) {
      return { stop: false };
    }
    const result = deps.store.handOff({
      runId: candidate.runId,
      pullRequestId: candidate.pullRequest.id,
      workItemId: again.origin.item.id,
      originRunId: again.origin.originRunId,
      reviewedHeadSha: report.headSha,
      entries: findingEntries(report, candidate.runId, () =>
        deps.ids.generate(),
      ),
      carried: deps.carried(again.origin.item.id, again.origin.originRunId),
      newRequestId: deps.ids.generate(),
      maxEntries: REQUEST_ENTRIES_MAX,
      roundLimit: FINDING_FIX_LIMIT,
      at: deps.clock.now(),
    });
    switch (result.kind) {
      case "created":
        deps.log(
          `Handed off ${report.findings.length} finding(s) of the review of ${where} to a new change request`,
        );
        deps.onMayStart();
        break;
      case "appended":
        deps.log(
          `Handed off ${report.findings.length} finding(s) of the review of ${where} to the change request that was waiting`,
        );
        break;
      case "refused":
        deps.log(
          `Did not hand off the findings of the review of ${where}: ${result.reason}`,
        );
        break;
      case "already":
      case "waiting":
        break;
    }
    return { stop: false };
  }

  // 並んでいる指摘だけの依頼の PR を、GitHub で読み直し、ラベルが今も付いているかを、メモリに書く。
  // 確かめられたのは、PR が開いていて、ラベルを付けたのが利用者のときだけである。ほかは、始めない側(`gone`)に書く。
  // 読めなかったときは、前の結果のまま、次の回に回す。回数の上限に当たったら、この回の残りを読まない。
  async function recheckQueuedFindings(): Promise<void> {
    const queued = deps.store.listQueuedFindingRequests();
    deps.holds.retain(new Set(queued.map((request) => request.requestId)));
    for (const request of queued) {
      // 指摘を書いたレビューの実行が消えていれば、PR を引けない。ラベルを確かめられないので、始めない側に書く。
      if (request.pullRequest === null || request.reviewItemId === null) {
        deps.holds.record(request.requestId, "gone");
        continue;
      }
      try {
        const answer = await deps.github.readPullRequest(
          request.pullRequest.id,
        );
        if (!answer.ok) {
          if (answer.failure === "gh_rate_limited") return;
          continue;
        }
        if (!deps.settings.get().pullRequestReview) return;
        const snapshot = answer.value;
        const trusted =
          snapshot !== null &&
          snapshot.state === "open" &&
          judgeReviewLabel(deps, {
            productId:
              deps.workItems.findById(request.reviewItemId)
                ?.effectiveProductId ?? null,
            snapshot,
            number: request.pullRequest.number,
            url: request.pullRequest.url,
          }).kind === "trusted";
        deps.holds.record(request.requestId, trusted ? "present" : "gone");
      } catch (error) {
        deps.onError(error);
      }
    }
  }

  // 記録した、値が正しくない行の、実行の ID。
  const reportedInvalid = new Set<string>();

  return async () => {
    if (!deps.settings.get().pullRequestReview) return;
    let reads: ReturnType<ReviewHandoffStore["listUndecided"]>;
    try {
      reads = deps.store.listUndecided();
    } catch (error) {
      deps.onError(error);
      return;
    }
    for (const read of reads) {
      if (read.kind === "invalid") {
        // 値が正しくない行は、直るまで毎回読める。記録は、プロセスごとに、行ごとに1回にする。
        if (!reportedInvalid.has(read.runId)) {
          reportedInvalid.add(read.runId);
          deps.onError(read.error);
        }
        continue;
      }
      try {
        // 回数の上限に当たったか、設定が切れたときは、この回の残りを読まない。
        if ((await handle(read.candidate)).stop) return;
      } catch (error) {
        deps.onError(error);
      }
    }
    try {
      await recheckQueuedFindings();
    } catch (error) {
      deps.onError(error);
    }
  };
}

// ラベルの確かめの結果を、判断の入力にする。
function labelOf(
  verdict: ReturnType<typeof judgeReviewLabel>,
): "trusted" | "label_missing" | "label_not_yours" | "label_unverified" {
  switch (verdict.kind) {
    case "trusted":
      return "trusted";
    case "product_missing":
      return "label_missing";
    case "untrusted":
      // 利用者以外と確かめられたときだけ、渡さない。確かめられないだけなら、待つ。
      if (verdict.reason === "label_missing") return "label_missing";
      return verdict.reason === "labeled_by_other"
        ? "label_not_yours"
        : "label_unverified";
  }
}

// 報告の指摘を、依頼の中身にする。指摘1件が、中身1件になる。並びは、報告のまま。
function findingEntries(
  report: ReviewReport,
  runId: string,
  nextId: () => string,
): NewFindingEntry[] {
  return report.findings.map((finding, index) => ({
    id: nextId(),
    kind: "review_finding",
    body: finding.body,
    github: null,
    finding: {
      reviewRunId: runId,
      index,
      reviewedHeadSha: report.headSha,
      severity: finding.severity,
      path: finding.path,
      line: finding.line,
      title: finding.title,
    },
  }));
}
