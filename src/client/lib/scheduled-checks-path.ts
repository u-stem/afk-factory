import type { ScheduledCheckTarget } from "@/shared/scheduled-check-path";

/** 定期の確認の画面の、URL の問い合わせ。 */
type ScheduledChecksSearch = {
  product?: string | undefined;
  repository?: string | undefined;
  name?: string | undefined;
};

function textOf(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * 定期の確認の画面の、URL の問い合わせを読む。
 *
 * 読めない値でも、キーを undefined で返す。キーを省くと、ルーターが URL の元の値を残すため。
 *
 * @param search ルーターが解いた問い合わせ。
 */
export function parseScheduledChecksSearch(
  search: Record<string, unknown>,
): ScheduledChecksSearch {
  return {
    product: textOf(search["product"]),
    repository: textOf(search["repository"]),
    name: textOf(search["name"]),
  };
}

/**
 * 問い合わせが指す確認を返す。
 *
 * @param search `parseScheduledChecksSearch` が読んだ問い合わせ。
 * @returns 3つの値がそろっていれば、指す確認。1つでもなければ undefined(行を指さない)。
 */
export function scheduledCheckTargetOf({
  product,
  repository,
  name,
}: ScheduledChecksSearch): ScheduledCheckTarget | undefined {
  return product === undefined || repository === undefined || name === undefined
    ? undefined
    : { productId: product, repository, name };
}
