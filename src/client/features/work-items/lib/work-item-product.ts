import type { ApiFieldError } from "@/client/features/work-items/api/work-items-api";

/**
 * 作業項目の画面が受け取る、生きているプロダクト。作った順に並ぶ。
 *
 * app が、ルートの loader が読む一覧から props で渡す。機能どうしの import を避けるため、形はこの機能が持つ。
 */
export type ProductOption = {
  readonly id: string;
  readonly name: string;
  /** 登録したリポジトリの `owner/name`。表記の順に並ぶ。 */
  readonly repositories: readonly string[];
};

/** 作業項目のプロダクトとして、画面に出すもの。 */
export type ProductAttribute =
  | { readonly kind: "hidden" }
  | { readonly kind: "unassigned" }
  | { readonly kind: "product"; readonly product: ProductOption };

/**
 * 作業項目のプロダクトを、画面に出す形にする。
 *
 * 生きているプロダクトが1つもなければ出さない。選択欄と行のプロダクト名と揃えるため。
 * ID が一覧にないのは、一覧が古いか読めなかったときだけで、未定と偽らずに出さない。
 *
 * @param productId 作業項目の効いているプロダクトの ID。null なら未定。
 * @param products 生きているプロダクトの一覧。
 * @returns 出さない(`hidden`)、未定(`unassigned`)、プロダクト(`product`)のどれか。
 */
export function productAttribute(
  productId: string | null,
  products: readonly ProductOption[],
): ProductAttribute {
  if (products.length === 0) return { kind: "hidden" };
  if (productId === null) return { kind: "unassigned" };
  const product = products.find((candidate) => candidate.id === productId);
  return product === undefined
    ? { kind: "hidden" }
    : { kind: "product", product };
}

/**
 * 追加のダイアログで、利用者がプロダクトを選んでいないときに使うプロダクトを決める。
 *
 * @param products 生きているプロダクトの一覧。
 * @param pageProductId 開いた画面がプロダクトのページなら、そのプロダクトの ID。ほかの画面では undefined。
 * @returns 開いた画面のプロダクトが生きていれば、その ID。
 *   ほかは、プロダクトが1つだけならその ID、0 か 2 つ以上なら null(未定)。
 */
export function initialProductId(
  products: readonly ProductOption[],
  pageProductId: string | undefined,
): string | null {
  const page = products.find((product) => product.id === pageProductId);
  if (page !== undefined) return page.id;
  const [only, ...rest] = products;
  return only !== undefined && rest.length === 0 ? only.id : null;
}

/**
 * 作業項目のプロダクトとして、今も選べる値かを判定する。未定はいつも選べる。
 *
 * @param productId 選んだプロダクトの ID。null なら未定。
 * @param aliveProductIds 生きているプロダクトの ID。
 */
export function isChoosable(
  productId: string | null,
  aliveProductIds: ReadonlySet<string>,
): boolean {
  return productId === null || aliveProductIds.has(productId);
}

/**
 * 追加のダイアログで、画面に出し、保存に送るプロダクトを決める。
 *
 * @param choice 利用者が選んだ値。undefined なら選んでいない。
 * @param aliveProductIds 生きているプロダクトの ID。
 * @param initial 選んでいないときに使うプロダクト(`initialProductId`)。
 * @returns 選んだ値が今も選べればその値。選んでいないか、選んだプロダクトが消えていれば `initial`。
 */
export function resolveProductChoice(
  choice: string | null | undefined,
  aliveProductIds: ReadonlySet<string>,
  initial: string | null,
): string | null {
  return choice !== undefined && isChoosable(choice, aliveProductIds)
    ? choice
    : initial;
}

/**
 * 保存がプロダクトの欄のエラーで失敗した後の入力を返す。送ったプロダクトが消えていたので、未定を選んだ入力にする。
 *
 * 追加の初期値や編集の保存した値に戻すと、利用者が選んでいないプロダクトが出る。
 * そのまま保存し直すと、選んでいないプロダクトに入るため。
 *
 * 消えたことを表すのは `invalid_value` だけ。`locked`(進行中などで変えられない)では、選んだプロダクトを残す。
 *
 * @param values 今の入力。
 * @param errors 保存の API が返したエラー。
 * @returns プロダクトの欄に `invalid_value` があれば、プロダクトを null(未定)にした入力。なければ `values` そのもの。
 */
export function undecideDeletedProduct<
  T extends { readonly productId: string | null | undefined },
>(values: T, errors: readonly ApiFieldError[]): T {
  return hasInvalidValue(errors, "productId")
    ? { ...values, productId: null }
    : values;
}

/**
 * 欄に `invalid_value` のエラーがあるかを答える。
 *
 * @param errors 保存の API が返したエラー。
 * @param field 欄の名前。
 */
export function hasInvalidValue(
  errors: readonly ApiFieldError[],
  field: string,
): boolean {
  return errors.some(
    (error) => error.field === field && error.code === "invalid_value",
  );
}
