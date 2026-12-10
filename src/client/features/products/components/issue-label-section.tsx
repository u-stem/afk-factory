import { useId } from "react";

import { IssueLabelField } from "@/client/components/issue-label-field";
import {
  type ProductDetail,
  setProductIssueLabel,
} from "@/client/features/products/api/products-api";
import { SharedLabelNotice } from "@/client/features/products/components/shared-label-notice";
import { sharedLabelNoticeParts } from "@/client/features/products/lib/issue-label-notice";
import { issueLabelFailureMessages } from "@/client/features/products/lib/product-errors";
import { useSavedTextField } from "@/client/hooks/use-saved-text-field";

/**
 * プロダクトの設定の画面の「Issue のラベル」の節。接頭辞の欄と「保存」を置く。
 *
 * 欄と「保存」の形と振る舞いは、設定の画面(`/settings`)の接頭辞の欄にそろえる(`IssueLabelField`)。
 * 空のまま保存すると、ファクトリー全体の接頭辞に合わせる。欄が空のときは、その接頭辞を、欄の薄い文字で見せる。
 * 同じラベルで同じリポジトリを登録しているほかのプロダクトがあれば、欄の下に知らせる(`SharedLabelNotice`)。
 * 知らせは、保存を止めない。分け合うプロダクトの決め方は、サーバーが持つ(`issueLabel.shared`)。
 */
export function IssueLabelSection({ product }: { product: ProductDetail }) {
  const headingId = useId();
  const noticeId = useId();
  const { issueLabel } = product;
  const field = useSavedTextField({
    loaded: issueLabel.prefix ?? "",
    save: (text) => setProductIssueLabel(product.id, text),
    failureMessages: issueLabelFailureMessages,
  });
  const noticeParts = sharedLabelNoticeParts(
    issueLabel.name,
    issueLabel.shared,
  );

  return (
    <section aria-labelledby={headingId} className="mt-9">
      {/* 節の見出しは、控えめな名前と区切り線にする。 */}
      <h2
        id={headingId}
        className="mb-1 text-[13px] font-semibold text-muted-foreground"
      >
        Issue のラベル
      </h2>
      <div className="border-t border-border pt-6">
        {/* 節の見出しで欄を名付ける。 */}
        <IssueLabelField
          field={field}
          labelId={headingId}
          suffix={issueLabel.suffix}
          placeholder={issueLabel.factoryPrefix}
          describedBy={noticeParts === undefined ? undefined : noticeId}
        >
          <SharedLabelNotice id={noticeId} parts={noticeParts} />
        </IssueLabelField>
      </div>
    </section>
  );
}
