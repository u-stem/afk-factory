/** 定期の確認の画面のパス。 */
export const SCHEDULED_CHECKS_PATH = "/scheduled-checks";

/** 着いたときに開いて、フォーカスを受ける確認。 */
export type ScheduledCheckTarget = {
  readonly productId: string;
  /** 登録を持つリポジトリ(`owner/name`)。 */
  readonly repository: string;
  readonly name: string;
};

/** 定期の確認の画面の、URL の問い合わせ。 */
type ScheduledChecksSearch = {
  product?: string | undefined;
  repository?: string | undefined;
  name?: string | undefined;
};

/**
 * 1つの確認の行を指す、定期の確認の画面のパスを作る。通知を押したときの行き先に使う。
 *
 * 名前は、JSON の文字列にしてから符号化する。ルーターは、問い合わせの値を JSON として読めるときは、文字列以外にする。
 * `123` や `true` のような名前も、文字列のまま届くようにするため。
 * プロダクトの ID と `owner/name` は、JSON として読めないので、そのまま符号化する。
 *
 * @param target 指す確認。
 */
export function scheduledCheckPath({
  productId,
  repository,
  name,
}: ScheduledCheckTarget): string {
  const search = Object.entries({
    product: productId,
    repository,
    name: JSON.stringify(name),
  }).map(([key, value]) => `${key}=${encodeURIComponent(value)}`);
  return `${SCHEDULED_CHECKS_PATH}?${search.join("&")}`;
}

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
