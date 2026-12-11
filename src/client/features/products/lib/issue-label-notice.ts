import type { ProductDetail } from "@/client/features/products/api/products-api";
import {
  code,
  plain,
  quotedLabel,
  type TextPart,
  tight,
} from "@/client/lib/text-parts";

/**
 * 「Issue と PR のラベル」の節の説明の文の片。
 *
 * 空のときは、ファクトリー全体の設定の行のラベルを使うことを、言葉で伝える。欄の薄い文字だけに頼らないため。
 * 設定の行の名前は、操作の名前と同じく「」で囲み、途中で改行しない(`quotedLabel`)。
 */
export const ISSUE_LABEL_DESCRIPTION: readonly TextPart[] = [
  plain(
    "作業項目として足す Issue と、レビューする PR を見分けるラベルです。空のときは、設定の",
  ),
  quotedLabel("Issue と PR のラベル"),
  plain("を使います。"),
];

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
      "も使っています。そのリポジトリの Issue と PR は、プロダクトを未定にして足します。プロダクトごとにラベルを変えると、ラベルでプロダクトが決まります。",
    ),
  ];
}
