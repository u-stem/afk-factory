import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import type { WorkItemFormValues } from "@/client/features/work-items/lib/work-item-form";
import { isChoosable } from "@/client/features/work-items/lib/work-item-product";
import { type QuotedMessage, quotedText } from "@/client/lib/quoted-message";
import {
  descriptionTemplate,
  isBlankDescription,
} from "@/shared/description-template";

/** 種別の既定。 */
export const DEFAULT_KIND: WorkItemKind = "feature";

/**
 * 追加のダイアログの入力。
 *
 * `productId` は、undefined なら利用者がプロダクトを選んでいないこと。保存するときは初期値(`initialProductId`)を使う。
 * string と null(未定)は、利用者が選んだ値。
 * `repository` も同じく、undefined なら選んでいないこと。プロダクトを変えると、選んでいない状態に戻る。
 * 保存するときは、`resolveRepositoryChoice` で決めた値を使う。
 */
export type AddFormValues = WorkItemFormValues & {
  readonly productId: string | null | undefined;
  readonly repository: string | null | undefined;
};

/**
 * 空の入力を作る。種別は `DEFAULT_KIND` にし、説明はその種別のテンプレートから始める。
 * プロダクトとリポジトリは選んでいない状態にする。
 *
 * @returns 空の入力。テンプレートのままの説明は、何も書いていないものとして扱う(`isBlankForm`)。
 */
export function createEmptyForm(): AddFormValues {
  return {
    title: "",
    kind: DEFAULT_KIND,
    description: descriptionTemplate(DEFAULT_KIND),
    productId: undefined,
    repository: undefined,
  };
}

/**
 * まだ何も書いていないかを判定する。種別、プロダクト、リポジトリは見ない。
 * 説明は、テンプレートのままでも、空とみなす(`isBlankDescription`)。
 *
 * @param values 調べる入力。
 */
export function isBlankForm(values: AddFormValues): boolean {
  return values.title === "" && isBlankDescription(values.description);
}

/**
 * 種別を変える。説明がまだ空なら(テンプレートのままか、空)、新しい種別のテンプレートに替える。
 * 何か書いていれば、説明には触れない。
 *
 * @param values 今の入力。
 * @param kind 新しい種別。
 * @returns 変えた入力。種別が同じなら `values` そのもの。選び直しで、消した説明にテンプレートを戻さないため。
 */
export function withKind(
  values: AddFormValues,
  kind: WorkItemKind,
): AddFormValues {
  if (kind === values.kind) return values;
  return isBlankDescription(values.description)
    ? { ...values, kind, description: descriptionTemplate(kind) }
    : { ...values, kind };
}

/**
 * ダイアログを開いたときに、プロダクトとリポジトリの選択を整える。
 *
 * 消えたプロダクトの選択は、選んでいない状態に戻す。
 * 何も書いていない入力の選択も戻す。プロダクトだけを選んだ入力は空として扱い、開くたびに初期値を引き直すため。
 * プロダクトの選択を戻すときは、リポジトリの選択も戻す。リポジトリは、選んでいたプロダクトのものであるため。
 *
 * @param values 開いたときの入力。
 * @param aliveProductIds 生きているプロダクトの ID。
 * @returns 整えた入力。変える必要がなければ `values` そのもの。
 */
export function settleProductOnOpen(
  values: AddFormValues,
  aliveProductIds: ReadonlySet<string>,
): AddFormValues {
  const { productId, repository } = values;
  if (productId === undefined && repository === undefined) return values;
  if (
    !isBlankForm(values) &&
    (productId === undefined || isChoosable(productId, aliveProductIds))
  ) {
    return values;
  }
  return { ...values, productId: undefined, repository: undefined };
}

/**
 * 追加できたことを伝えるトーストの文(`「<タイトル>」を追加しました`)。
 *
 * タイトルと後ろの文を分けて返す。長いタイトルでも、トーストがタイトルだけを切り、「追加しました」を残せるようにするため。
 * ダイアログの知らせの文(`addedMessage`)も、ここから作る。2つの言い回しがずれないようにするため。
 *
 * @param title 追加した項目のタイトル。前後の空白は呼び出し側で落とす。
 * @returns 括弧に入れるタイトルと、括弧の後ろの文。
 */
export function addedToastMessage(title: string): QuotedMessage {
  return { quoted: title, after: "を追加しました" };
}

/**
 * 追加できたことを伝える文。ダイアログの知らせが使う。
 *
 * @param title 追加した項目のタイトル。前後の空白は呼び出し側で落とす。
 */
export function addedMessage(title: string): string {
  return quotedText(addedToastMessage(title));
}
