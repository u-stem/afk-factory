/** 押した結果への対応。`reload` は loader を読み直す、`revert` は見た目を元に戻して知らせる、`ignore` は何もしない。 */
type SwitchSettlement = "reload" | "revert" | "ignore";

/**
 * サイドバーの入切(「自動進行」「スリープの防止」)の保存の結果を、どう扱うか決める。
 *
 * 続けて押して保存が重なったときは、最後に押した分の結果だけで、見た目を戻すかを決める。
 * 前に押した分の結果で見た目を戻すと、後の押下の見た目を狂わせるため。
 * 前に押した分でも、保存できたら読み直す。後の分が失敗したときに、画面がサーバーの値と食い違ったまま残らないため。
 *
 * @param saved 保存に成功したか。
 * @param isLatest この保存が、最後に押した分か。
 * @returns 成功なら `reload`。最後の分が失敗なら `revert`。前に押した分の失敗は `ignore`。
 */
export function settleSwitch(
  saved: boolean,
  isLatest: boolean,
): SwitchSettlement {
  if (saved) return "reload";
  return isLatest ? "revert" : "ignore";
}
