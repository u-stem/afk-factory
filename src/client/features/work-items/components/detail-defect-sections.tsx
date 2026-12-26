import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import {
  ItemLinkRow,
  ItemLinkSection,
} from "@/client/features/work-items/components/item-link-list";
import { ATTRIBUTE_LABELS } from "@/shared/work-item-labels";

/**
 * 説明のタブの「原因の項目」と「見つかった不具合」のまとまり。説明の下に置く。
 *
 * 「原因の項目」は、不具合の項目が結んだ、原因の項目である。「見つかった不具合」は、この項目を原因として結んだ不具合の項目で、古い順に並べる。
 * 結んだ項目がないまとまりは、見出しごと出さない。
 */
export function DefectSections({
  cause,
  defects,
}: Pick<WorkItemDetail, "cause" | "defects">) {
  return (
    <>
      {cause !== null && (
        <div className="mt-9">
          <ItemLinkSection label={ATTRIBUTE_LABELS.cause}>
            <li>
              <ItemLinkRow item={cause} />
            </li>
          </ItemLinkSection>
        </div>
      )}
      {defects.length > 0 && (
        <div className="mt-9">
          <ItemLinkSection label={ATTRIBUTE_LABELS.defects}>
            {defects.map((defect) => (
              <li key={defect.id}>
                <ItemLinkRow item={defect} />
              </li>
            ))}
          </ItemLinkSection>
        </div>
      )}
    </>
  );
}
