import { useId } from "react";

import { IssueLabelField } from "@/client/components/issue-label-field";
import { TextParts } from "@/client/components/text-parts";
import {
  type ProductDetail,
  setProductIssueLabel,
} from "@/client/features/products/api/products-api";
import { SharedLabelNotice } from "@/client/features/products/components/shared-label-notice";
import {
  ISSUE_LABEL_DESCRIPTION,
  sharedLabelNoticeParts,
} from "@/client/features/products/lib/issue-label-notice";
import { issueLabelFailureMessages } from "@/client/features/products/lib/product-errors";
import { useSavedTextField } from "@/client/hooks/use-saved-text-field";

/**
 * プロダクトの設定の画面の「Issue と PR のラベル」の節。接頭辞の欄と「保存」を置く。
 *
 * 欄と「保存」の形と振る舞いは、設定の画面(`/settings`)の接頭辞の欄にそろえる(`IssueLabelField`)。
 * 空のまま保存すると、ファクトリー全体のラベルに合わせる。説明の文でそのことを伝え、欄が空のときは、その接頭辞を、欄の薄い文字でも見せる。
 * 同じラベルで同じリポジトリを登録しているほかのプロダクトがあれば、欄の下に知らせる(`SharedLabelNotice`)。
 * 知らせは、保存を止めない。分け合うプロダクトの決め方は、サーバーが持つ(`issueLabel.shared`)。
 */
export function IssueLabelSection({ product }: { product: ProductDetail }) {
  const headingId = useId();
  const descriptionId = useId();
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
        Issue と PR のラベル
      </h2>
      <div className="border-t border-border pt-6">
        {/* 説明は、欄の説明として読み上げに結ぶ。空のときの決まりを、読み上げでも聞けるようにするため。 */}
        <p
          id={descriptionId}
          className="text-sm text-pretty text-muted-foreground"
        >
          <TextParts parts={ISSUE_LABEL_DESCRIPTION} />
        </p>
        <div className="mt-4">
          {/* 節の見出しで欄を名付ける。 */}
          <IssueLabelField
            field={field}
            labelId={headingId}
            suffix={issueLabel.suffix}
            placeholder={issueLabel.factoryPrefix}
            describedBy={
              noticeParts === undefined
                ? descriptionId
                : `${descriptionId} ${noticeId}`
            }
          >
            <SharedLabelNotice id={noticeId} parts={noticeParts} />
          </IssueLabelField>
        </div>
      </div>
    </section>
  );
}
