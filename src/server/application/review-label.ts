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
 * 読み直した PR で、項目のプロダクトのラベルを、ログインしているユーザーが付けたと言えるかの答え。
 *
 * - `trusted`: 言える
 * - `product_missing`: 項目のプロダクトが、生きていない。ラベルの名前を決められない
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
 * 読み直した PR で、レビューを頼んだ印のラベルが、今も信頼できるかを確かめる。
 *
 * 足したときと同じ決まり(`judgePullRequestTrust`)で、読み直した PR を確かめる。
 * ラベルの名前は、項目のプロダクトの接頭辞か、決まっていなければ、ファクトリー全体の接頭辞で決める。
 * コードを動かす前と、レビューを GitHub に書く前に使う。
 *
 * @param deps プロダクトと、設定の読み出し。
 * @param input `productId` は項目の、使うプロダクト。`snapshot` は読み直した PR。`number` と `url` は、PR の番号と URL。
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
  const product = deps.products
    .listIntakeProducts()
    .products.find((candidate) => candidate.id === input.productId);
  if (product === undefined) return { kind: "product_missing" };
  const label = issueLabelName(
    effectiveIssueLabelPrefix(
      product.issueLabelPrefix,
      deps.settings.get().issueLabelPrefix,
    ),
  );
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
