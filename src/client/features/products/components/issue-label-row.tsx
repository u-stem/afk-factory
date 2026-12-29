import { useId } from "react";

import { IssueLabelField } from "@/client/components/issue-label-field";
import { SettingRow } from "@/client/components/setting-row";
import {
  type ProductDetail,
  setProductIssueLabel,
} from "@/client/features/products/api/products-api";
import { SharedLabelNotice } from "@/client/features/products/components/shared-label-notice";
import { sharedLabelNoticeParts } from "@/client/features/products/lib/issue-label-notice";
import { issueLabelFailureMessages } from "@/client/features/products/lib/product-errors";
import { useSavedTextField } from "@/client/hooks/use-saved-text-field";

/**
 * プロダクトの設定の画面の「Issue と PR のラベル」の行。接頭辞の欄と「保存」を置く。
 *
 * 欄と「保存」の形と振る舞いは、設定の画面(`/settings`)の接頭辞の欄にそろえる(`IssueLabelField`)。
 * 空のまま保存すると、ファクトリー全体のラベルに合わせる。欄が空のときは、その接頭辞を、欄の薄い文字で見せる。
 * 同じラベルで同じリポジトリを登録しているほかのプロダクトがあれば、欄の下に知らせる(`SharedLabelNotice`)。
 * 知らせは、保存を止めない。分け合うプロダクトの決め方は、サーバーが持つ(`issueLabel.shared`)。
 *
 * @param groupDescriptionId 空の欄が全体の値を使うことを言う、箱の説明の ID。欄の説明として読ませる。薄い文字だけでは、読み上げに伝わらないため。
 */
export function IssueLabelRow({
  product,
  groupDescriptionId,
}: {
  product: ProductDetail;
  groupDescriptionId: string;
}) {
  const titleId = useId();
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
    <SettingRow
      labelId={titleId}
      title="Issue と PR のラベル"
      description="タスクとして足す Issue と、レビューする PR を見分けるラベルです。"
      descriptionId={descriptionId}
    >
      <IssueLabelField
        field={field}
        labelId={titleId}
        suffix={issueLabel.suffix}
        placeholder={issueLabel.factoryPrefix}
        describedBy={[
          groupDescriptionId,
          descriptionId,
          ...(noticeParts === undefined ? [] : [noticeId]),
        ].join(" ")}
      >
        <SharedLabelNotice id={noticeId} parts={noticeParts} />
      </IssueLabelField>
    </SettingRow>
  );
}
