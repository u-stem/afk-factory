import { ProductMark } from "@/client/components/product-mark";
import { KindIcon } from "@/client/features/work-items/components/kind-status-label";
import type { FieldChoice } from "@/client/features/work-items/lib/field-choices";

/**
 * 選択肢の名前の左に置く印。プロダクトの頭文字か、種別のアイコンを描く。印のない選択肢では、何も描かない。
 *
 * @param mark 描く印。
 * @param place プロダクトの印の大きさ(`ProductMark`)。
 * @param className 種別のアイコンの大きさ。
 */
export function ChoiceMark({
  mark,
  place,
  className,
}: {
  mark: FieldChoice["mark"];
  place: "select" | "palette";
  className: string;
}) {
  if (mark === undefined) return null;
  return "product" in mark ? (
    <ProductMark name={mark.product} place={place} />
  ) : (
    <KindIcon kind={mark.kind} className={className} />
  );
}
