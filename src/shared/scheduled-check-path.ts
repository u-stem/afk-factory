/** 定期の確認の画面のパス。 */
export const SCHEDULED_CHECKS_PATH = "/scheduled-checks";

/** 着いたときに開いて、フォーカスを受ける確認。 */
export type ScheduledCheckTarget = {
  readonly productId: string;
  /** 登録を持つリポジトリ(`owner/name`)。 */
  readonly repository: string;
  readonly name: string;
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
