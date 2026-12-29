import type { ProductDetail } from "@/client/features/products/api/products-api";
import { code, plain, type TextPart, tight } from "@/client/lib/text-parts";

type SharedProduct = ProductDetail["issueLabel"]["shared"][number];

// 名前の並びを、「、」でつなぐ。
function joined(items: readonly (readonly TextPart[])[]): readonly TextPart[] {
  return items.flatMap((item, index) =>
    index === 0 ? item : [plain("、"), ...item],
  );
}

/**
 * Issue のラベルを分け合うプロダクトがあることを知らせる、欄の下の文の片を作る。
 *
 * ラベルと、分け合うプロダクトと、分け合うリポジトリを、名前として出す。
 * 文の中の名前は、コードの字体で囲む(docs/ui/principles.md の「コードの字体の名前とパス」)。
 * 保存を止めない知らせで、押せるものは添えない。
 *
 * @param label このプロダクトが使うラベルの名前。
 * @param shared 同じラベルで、同じリポジトリを登録しているほかのプロダクト。
 * @returns 文の片。分け合うプロダクトがなければ undefined。
 */
export function sharedLabelNoticeParts(
  label: string,
  shared: readonly SharedProduct[],
): readonly TextPart[] | undefined {
  if (shared.length === 0) return undefined;
  return [
    code(label),
    plain(" を、"),
    ...joined(
      shared.map((product) => [
        code(product.name),
        tight("（"),
        ...joined(product.repositories.map((repository) => [code(repository)])),
        tight("）"),
      ]),
    ),
    plain(
      "も使っています。そのリポジトリの Issue と PR はプロダクトを未定にして追加します。プロダクトごとにラベルを変えるとラベルでプロダクトが決まります。",
    ),
  ];
}
