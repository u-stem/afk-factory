import type {
  ApiFieldError,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import {
  hasInvalidValue,
  type ProductOption,
} from "@/client/features/work-items/lib/work-item-product";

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
 * ただし、選んだリポジトリが外されて決まらない項目では、1つでも出す。選び直せるようにするため。
 *
 * @param productId 選んでいるプロダクト。
 * @param products 生きているプロダクトの一覧。
 * @param needsChoice 保存した項目が、そのプロダクトで使うリポジトリの決まらない項目か。追加では false。
 */
export function showsRepositoryField(
  productId: string | null | undefined,
  products: readonly ProductOption[],
  needsChoice = false,
): boolean {
  const count = repositoriesOf(productId, products).length;
  return count >= 2 || (needsChoice && count === 1);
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
 * 外されたことを表すのは `invalid_value` だけ。`locked`(進行中などで変えられない)では、選んだリポジトリを残す。
 *
 * @param values 今の入力。
 * @param errors 保存の API が返したエラー。
 * @returns リポジトリの欄に `invalid_value` があれば、リポジトリを null(未定)にした入力。なければ `values` そのもの。
 */
export function undecideRemovedRepository<
  T extends { readonly repository: string | null | undefined },
>(values: T, errors: readonly ApiFieldError[]): T {
  return hasInvalidValue(errors, "repository")
    ? { ...values, repository: null }
    : values;
}

// 使うリポジトリの worktree か PR を持っている状態。サーバーの `holdsRepository`(src/server/domain/work-item.ts)と揃える。
const HOLDING_STATUSES: ReadonlySet<WorkItemStatus> = new Set([
  "running",
  "paused",
  "in_review",
]);

/**
 * 作業項目のプロダクトとリポジトリを、今の状態では変えられないかを答える。
 *
 * 進行中、一時停止、確認待ちの間は変えられない。続きは、着手したときのリポジトリで進むため。
 *
 * @param status 作業項目の状態。
 */
export function locksPlacement(status: WorkItemStatus): boolean {
  return HOLDING_STATUSES.has(status);
}

/** プロダクトとリポジトリを変えられないときに、欄の下に添える文。 */
export const PLACEMENT_LOCKED_NOTE =
  "進行中、一時停止、確認待ちの間は、プロダクトとリポジトリを変えられません。";
