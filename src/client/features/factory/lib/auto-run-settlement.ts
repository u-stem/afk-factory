/** 押した結果への対応。`reload` は loader を読み直す、`revert` は見た目を元に戻して知らせる、`ignore` は何もしない。 */
type AutoRunSettlement = "reload" | "revert" | "ignore";

/**
 * 「自動で進める」の保存の結果を、どう扱うか決める。
 *
 * 続けて押して保存が重なったときは、最後に押した分の結果だけを扱う。
 * 前に押した分の結果で見た目を動かすと、後の押下の見た目を狂わせるため。
 *
 * @param saved 保存に成功したか。
 * @param isLatest この保存が、最後に押した分か。
 * @returns 最後の分が成功なら `reload`、失敗なら `revert`。それ以外は `ignore`。
 */
export function settleAutoRun(
  saved: boolean,
  isLatest: boolean,
): AutoRunSettlement {
  if (!isLatest) return "ignore";
  return saved ? "reload" : "revert";
}
