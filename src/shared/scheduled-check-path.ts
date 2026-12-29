/** 点検の一覧のパス。 */
export const SCHEDULED_CHECKS_PATH = "/scheduled-checks";

/** 1つの点検を指す値。同じ名前の点検が、ほかのプロダクトやリポジトリにもあるので、3つで指す。 */
export type ScheduledCheckTarget = {
  readonly productId: string;
  /** 登録を持つリポジトリ(`owner/name`)。 */
  readonly repository: string;
  readonly name: string;
};

// パスの1区切りにする。英数字と `_` と `-` のほかは、UTF-8 の1バイトずつを `~` と16進の2桁にする。
// 名前は、人が決める文字なので、`/` や `..` もありうる。`%` で符号化すると、ブラウザとルーターが元の文字に戻し、区切りや上の階層と読む。
function segment(text: string): string {
  return encodeURIComponent(text.toWellFormed())
    .replaceAll(
      /[^A-Za-z0-9_%-]/g,
      (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
    )
    .replaceAll("%", "~");
}

/**
 * 点検の詳細のパスの、区切りごとの値を作る。ルーターのリンクに渡す。
 *
 * 元の値には戻さない。詳細を読む側は、行ごとに作った値と比べて、行を探す。
 *
 * @param target 指す点検。
 */
export function scheduledCheckParams({
  productId,
  repository,
  name,
}: ScheduledCheckTarget) {
  return { productId, repository: segment(repository), name: segment(name) };
}

/**
 * 点検の詳細のパスを作る。通知を押したときの行き先にも使う。
 *
 * @param target 指す点検。
 */
export function scheduledCheckPath(target: ScheduledCheckTarget): string {
  const { productId, repository, name } = scheduledCheckParams(target);
  return [SCHEDULED_CHECKS_PATH, productId, repository, name].join("/");
}
