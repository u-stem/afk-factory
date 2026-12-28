import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { PullRequestSnapshot } from "@/server/application/ports/github-review-pull-requests";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import {
  effectiveIssueLabelPrefix,
  issueLabelName,
} from "@/server/domain/issue-label";
import {
  judgePullRequestTrust,
  type PullRequestDeclineReason,
} from "@/server/domain/pull-request-intake";

/**
 * 読み直した PR で、タスクのプロダクトのラベルを、ログインしているユーザーが付けたと言えるかの答え。
 *
 * - `trusted`: 言える
 * - `product_missing`: タスクのプロダクトが、生きていない。ラベルの名前を決められない
 * - `untrusted`: 言えない。`reason` は、足すときと同じ決まり(`judgePullRequestTrust`)の理由
 */
export type ReviewLabelVerdict =
  | { readonly kind: "trusted" }
  | { readonly kind: "product_missing" }
  | {
      readonly kind: "untrusted";
      readonly reason: PullRequestDeclineReason;
    };

/**
 * タスクのプロダクトが、PR 後のレビューを頼むのに使うラベルの名前の答え。
 *
 * - `named`: 決まった。`label` はラベルの名前
 * - `no_product`: タスクに、使うプロダクトがない
 * - `product_deleted`: タスクのプロダクトが、消されている
 * - `prefix_unreadable`: タスクのプロダクトの接頭辞が、決まりを外れていて読めない
 */
export type ReviewLabelName =
  | { readonly kind: "named"; readonly label: string }
  | { readonly kind: "no_product" }
  | { readonly kind: "product_deleted" }
  | { readonly kind: "prefix_unreadable" };

/**
 * タスクのプロダクトが、PR 後のレビューを頼むのに使うラベルの名前を決める。
 *
 * プロダクトの接頭辞か、決まっていなければ、ファクトリー全体の接頭辞で決める。
 *
 * @param deps プロダクトと、設定の読み出し。
 * @param productId タスクの、使うプロダクト。
 * @returns ラベルの名前か、決められなかった理由。
 */
export function reviewLabelName(
  deps: {
    readonly products: Pick<ProductRepository, "listIntakeProducts">;
    readonly settings: Pick<FactorySettingsRepository, "get">;
  },
  productId: string | null,
): ReviewLabelName {
  if (productId === null) return { kind: "no_product" };
  const intake = deps.products.listIntakeProducts();
  const product = intake.products.find(
    (candidate) => candidate.id === productId,
  );
  if (product === undefined) {
    return intake.unreadable.some((candidate) => candidate.id === productId)
      ? { kind: "prefix_unreadable" }
      : { kind: "product_deleted" };
  }
  return {
    kind: "named",
    label: issueLabelName(
      effectiveIssueLabelPrefix(
        product.issueLabelPrefix,
        deps.settings.get().issueLabelPrefix,
      ),
    ),
  };
}

/**
 * 読み直した PR で、レビューを頼んだ印のラベルが、今も信頼できるかを確かめる。
 *
 * 足したときと同じ決まり(`judgePullRequestTrust`)で、読み直した PR を確かめる。
 * ラベルの名前は、タスクのプロダクトの接頭辞か、決まっていなければ、ファクトリー全体の接頭辞で決める。
 * コードを動かす前と、レビューを GitHub に書く前に使う。
 *
 * @param deps プロダクトと、設定の読み出し。
 * @param input `productId` はタスクの、使うプロダクト。`snapshot` は読み直した PR。`number` と `url` は、PR の番号と URL。
 */
export function judgeReviewLabel(
  deps: {
    readonly products: Pick<ProductRepository, "listIntakeProducts">;
    readonly settings: Pick<FactorySettingsRepository, "get">;
  },
  input: {
    readonly productId: string | null;
    readonly snapshot: PullRequestSnapshot;
    readonly number: number;
    readonly url: string;
  },
): ReviewLabelVerdict {
  const named = reviewLabelName(deps, input.productId);
  if (named.kind !== "named") return { kind: "product_missing" };
  const { label } = named;
  const { snapshot } = input;
  const trust = judgePullRequestTrust(
    {
      readable: true,
      id: snapshot.id,
      number: input.number,
      url: input.url,
      state: snapshot.state,
      headSha: snapshot.headSha,
      labels: snapshot.labels,
      events: snapshot.events,
    },
    snapshot.viewerId,
    label,
  );
  return trust.trusted
    ? { kind: "trusted" }
    : { kind: "untrusted", reason: trust.reason };
}

/**
 * ラベルの確かめの結果を、渡すかと再レビューを始めるかの判断の入力にする。
 *
 * 利用者以外と確かめられたときだけ、渡さない側(`label_not_yours`)にする。確かめられないだけなら、待つ側(`label_unverified`)にする。
 *
 * @param verdict `judgeReviewLabel` の答え。
 * @returns 付いていて信頼できれば `trusted`。外されていれば `label_missing`。利用者以外が付けたと確かめられれば `label_not_yours`。確かめられなければ `label_unverified`。
 */
export function labelStanding(
  verdict: ReviewLabelVerdict,
): "trusted" | "label_missing" | "label_not_yours" | "label_unverified" {
  switch (verdict.kind) {
    case "trusted":
      return "trusted";
    case "product_missing":
      return "label_missing";
    case "untrusted":
      if (verdict.reason === "label_missing") return "label_missing";
      return verdict.reason === "labeled_by_other"
        ? "label_not_yours"
        : "label_unverified";
  }
}
