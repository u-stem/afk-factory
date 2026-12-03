import type { FormErrors } from "@/client/features/work-items/lib/form-errors";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";

/**
 * 選んだプロダクトのリポジトリを返す。
 *
 * @param productId 選んでいるプロダクト。
 * @param products 生きているプロダクトの一覧。
 * @returns リポジトリの `owner/name`。プロダクトが未定か、一覧にないときは空。
 */
export function repositoriesOf(
  productId: string | null | undefined,
  products: readonly ProductOption[],
): readonly string[] {
  if (typeof productId !== "string") return [];
  return (
    products.find((product) => product.id === productId)?.repositories ?? []
  );
}

/**
 * リポジトリの欄を出すかを決める。
 *
 * リポジトリが1つのプロダクトでは、それに決まるので出さない。
 *
 * @param productId 選んでいるプロダクト。
 * @param products 生きているプロダクトの一覧。
 */
export function showsRepositoryField(
  productId: string | null | undefined,
  products: readonly ProductOption[],
): boolean {
  return repositoriesOf(productId, products).length >= 2;
}

/**
 * 保存するリポジトリを決める。
 *
 * @param choice 欄で選んだリポジトリ。選んでいなければ undefined、「未定」なら null。
 * @param productId 保存するプロダクト。
 * @param products 生きているプロダクトの一覧。
 * @returns 選んだものがそのプロダクトにあれば、その表記。なければ null。
 */
export function resolveRepositoryChoice(
  choice: string | null | undefined,
  productId: string | null,
  products: readonly ProductOption[],
): string | null {
  if (typeof choice !== "string") return null;
  return repositoriesOf(productId, products).includes(choice) ? choice : null;
}

/**
 * 保存がリポジトリの欄のエラーで失敗した後の入力を返す。送ったリポジトリが外されていたので、「未定」を選んだ入力にする。
 *
 * そのまま保存し直すと、同じエラーになるため。
 *
 * @param values 今の入力。
 * @param errors 保存の失敗から作ったエラー。
 * @returns リポジトリの欄にエラーがあれば、リポジトリを null(未定)にした入力。なければ `values` そのもの。
 */
export function undecideRemovedRepository<
  T extends { readonly repository: string | null | undefined },
>(values: T, errors: FormErrors): T {
  return errors.fields.repository === undefined
    ? values
    : { ...values, repository: null };
}
