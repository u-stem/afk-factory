import type { RunContext } from "@/server/application/run-work-item-context";
import {
  type AutoReviewReason,
  autoReviewReasons,
} from "@/server/domain/auto-review";
import type { ChangeSummary } from "@/server/domain/change-summary";
import {
  effectiveIssueLabelPrefix,
  issueLabelName,
} from "@/server/domain/issue-label";
import type { RiskAssessment } from "@/server/domain/risk-tier";

/** PR 後のレビューを自動で頼んだ結果。 */
export type AutoReviewRequest =
  /** 頼まなかった。条件に合わないか、設定が切れているか、危険度を決めなかった。 */
  | { readonly kind: "none" }
  /** PR にラベルを付けた。`reasons` は頼んだ理由。 */
  | {
      readonly kind: "requested";
      readonly reasons: readonly AutoReviewReason[];
    }
  /** 頼むはずだったが、ラベルを付けられなかった。`note` は、成功の実行の `failureDetail` に残す英語の1行。 */
  | { readonly kind: "failed"; readonly note: string };

/**
 * ファクトリーが作った PR に、危険度が高いか、変わった行が200行以上のときだけ、PR 後のレビューを頼む。
 *
 * 頼み方は、人が頼むときと同じで、プロダクトの使うラベルを、ログインしている `gh` のユーザーとして PR に付ける。
 * ラベルを付けた後は、PR の読み出し(`createAddGithubPullRequests`)が、人が付けたラベルと同じ決まりで、レビューの項目を足す。
 * 着手の準備と、指摘の渡しと、再レビューの確かめも、そのラベルを読むので、人が付けたときと同じに進む。
 *
 * 次のときは、頼まない。
 * - 危険度か変更の要約を決めなかった(初期設定の実行と、差分を読めなかった実行)
 * - 設定の「PR のレビュー」が切れている
 * - 理由がない(`autoReviewReasons`)
 *
 * ラベルを付けられなくても、PR はあるので、実行は止めない。付けられなかったことだけを返す。
 *
 * @param context PR を作った実行。
 * @param input `number` は PR の番号。`risk` と `summary` は、この実行が決めた危険度と変更の要約。
 * @returns 頼んだか、頼まなかったか、付けられなかったか。
 */
export async function requestAutoReview(
  context: RunContext,
  input: {
    readonly number: number;
    readonly risk: RiskAssessment | undefined;
    readonly summary: ChangeSummary | undefined;
  },
): Promise<AutoReviewRequest> {
  const { deps, run, item } = context;
  if (input.risk === undefined || input.summary === undefined) {
    return { kind: "none" };
  }
  const settings = deps.settings.get();
  if (!settings.pullRequestReview) return { kind: "none" };
  const reasons = autoReviewReasons(input.risk, input.summary);
  if (reasons.length === 0) return { kind: "none" };
  if (item.effectiveProductId === null) {
    return {
      kind: "failed",
      note: "could not request the post-PR review: the item has no product",
    };
  }
  const product = deps.products
    .listIntakeProducts()
    .products.find((candidate) => candidate.id === item.effectiveProductId);
  if (product === undefined) {
    return {
      kind: "failed",
      note: "could not request the post-PR review: the product is not readable",
    };
  }
  const label = issueLabelName(
    effectiveIssueLabelPrefix(
      product.issueLabelPrefix,
      settings.issueLabelPrefix,
    ),
  );
  const added = await deps.pullRequests.addLabel({
    fullName: run.repository,
    number: input.number,
    label,
  });
  if (!added.ok) {
    return {
      kind: "failed",
      note: `could not request the post-PR review: ${added.detail}`,
    };
  }
  deps.log(
    `Requested the post-PR review of ${run.repository}#${input.number} for run ${run.id}: ${reasons.join(", ")}`,
  );
  return { kind: "requested", reasons };
}
