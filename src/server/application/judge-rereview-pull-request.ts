import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { FixRereviewCandidate } from "@/server/application/ports/fix-rereview-store";
import type {
  GithubReviewPullRequests,
  PullRequestSnapshot,
} from "@/server/application/ports/github-review-pull-requests";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type {
  PullRequestHost,
  PullRequestStatus,
} from "@/server/application/ports/pull-request-host";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import {
  judgeReviewLabel,
  labelStanding,
} from "@/server/application/review-label";
import { judgeFixRereviewFromPullRequest } from "@/server/domain/finding-fix-rereview";

type ReadFailure = Extract<
  Awaited<ReturnType<GithubReviewPullRequests["readPullRequest"]>>,
  { readonly ok: false }
>["failure"];

/**
 * GitHub で PR を読み直して、修正の後の再レビューを始めてよいかを決めた結果。
 *
 * - `judged`: 読めた。`answer` は `judgeFixRereviewFromPullRequest` の答え
 * - `review_off`: 読む間に、「PR のレビュー」が切れた
 * - `unread`: PR を読めなかった
 * - `state_unread`: PR は読めたが、PR の承認と自動マージを読めなかった
 */
export type RereviewPullRequestJudgement =
  | {
      readonly kind: "judged";
      readonly answer: ReturnType<typeof judgeFixRereviewFromPullRequest>;
    }
  | { readonly kind: "review_off" }
  | { readonly kind: "unread"; readonly failure: ReadFailure }
  | { readonly kind: "state_unread" };

// 読み直した PR の姿と、PR の状態から、判断の入力にする。開いている PR の状態を読めなかったときは `unread`。
function pullRequestFacts(
  snapshot: PullRequestSnapshot | null,
  status: PullRequestStatus | undefined,
):
  | Parameters<typeof judgeFixRereviewFromPullRequest>[0]["pullRequest"]
  | "unread" {
  if (snapshot === null) return null;
  if (snapshot.state !== "open") return { state: snapshot.state };
  if (status === undefined) return "unread";
  if (status.state !== "open") return { state: status.state };
  return {
    state: "open",
    // 先頭は、読み直した PR の姿から取る。承認と自動マージだけを、PR の状態から取る。
    headSha: snapshot.headSha,
    approved: status.approved,
    autoMerge: status.autoMerge,
  };
}

/**
 * GitHub で PR を読み直して、修正の後の再レビューを始めてよいかを決める。何も書かない。
 *
 * 自動の再レビュー(`createStartFixRereviews`)と、人が頼む再レビュー(`createRequestRereview`)が、同じ確かめを通るために、ここに1つだけ置く。
 * 衝突の解消の記録は、GitHub を読んだ後に読む。読む間に終わった解消も、拾うためである。
 * 答えは、読んだ時点のものである。呼ぶ側は、書く前に、記録だけの確かめをもう一度行う。
 *
 * @param deps 設定、作業項目、実行、プロダクト、GitHub から PR を読む ports、PR の状態を読む ports。
 * @param target レビューの項目と、読む PR と、修正の実行が push したコミット。
 * @returns 判断の結果。GitHub に2回まで問い合わせるので、数秒かかることがある。
 */
export async function judgeRereviewPullRequest(
  deps: {
    readonly settings: Pick<FactorySettingsRepository, "get">;
    readonly workItems: Pick<WorkItemRepository, "findById">;
    readonly runs: Pick<RunRepository, "listConflictResolutions">;
    readonly products: Pick<ProductRepository, "listIntakeProducts">;
    readonly github: Pick<GithubReviewPullRequests, "readPullRequest">;
    readonly pullRequests: Pick<PullRequestHost, "state">;
  },
  target: Pick<FixRereviewCandidate, "reviewItemId" | "pullRequest"> & {
    readonly fixRun: { readonly pushedSha: string };
  },
): Promise<RereviewPullRequestJudgement> {
  const { pullRequest } = target;
  const answer = await deps.github.readPullRequest(pullRequest.id);
  if (!answer.ok) return { kind: "unread", failure: answer.failure };
  const snapshot = answer.value;
  const status =
    snapshot === null || snapshot.state !== "open"
      ? undefined
      : await deps.pullRequests.state(
          pullRequest.repository,
          pullRequest.number,
        );
  // 待つ間に、設定が切れたかもしれない。
  const settings = deps.settings.get();
  if (!settings.pullRequestReview) return { kind: "review_off" };
  const facts = pullRequestFacts(snapshot, status);
  if (facts === "unread") return { kind: "state_unread" };
  return {
    kind: "judged",
    answer: judgeFixRereviewFromPullRequest({
      settings: {
        reviewFindingFix: settings.reviewFindingFix,
        pullRequestReview: settings.pullRequestReview,
      },
      pullRequest: facts,
      // PR が返らなかったときは、ラベルを確かめていない。判断の順が変わっても、確かめた扱いにしない。
      label:
        snapshot === null
          ? "label_unverified"
          : labelStanding(
              judgeReviewLabel(deps, {
                productId:
                  deps.workItems.findById(target.reviewItemId)
                    ?.effectiveProductId ?? null,
                snapshot,
                number: pullRequest.number,
                url: pullRequest.url,
              }),
            ),
      pushedSha: target.fixRun.pushedSha,
      resolutions: deps.runs.listConflictResolutions(
        pullRequest.repository,
        pullRequest.number,
      ),
    }),
  };
}
