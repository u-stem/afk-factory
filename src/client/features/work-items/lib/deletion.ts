import { isListPath, listPath, type ListView } from "@/client/lib/list-paths";
import type { QuotedMessage } from "@/client/lib/quoted-message";

/**
 * 消したことを知らせる文(`「<タイトル>」を削除しました`)。追加の知らせと同じく、タイトルをかぎ括弧で囲む。
 *
 * タイトルと後ろの文を分けて返す。長いタイトルでも、トーストがタイトルだけを切り、「削除しました」を残せるようにするため。
 *
 * @param title 消したタスクのタイトル。
 * @returns 括弧に入れるタイトルと、括弧の後ろの文。
 */
export function deletedMessage(title: string): QuotedMessage {
  return { quoted: title, after: "を削除しました" };
}

/** 消すのに失敗したときの文。タスクがない(404)ときは、文を出さずに読み直す。 */
export const DELETE_FAILED_MESSAGE =
  "削除できませんでした。もう一度試してください。";

/**
 * 元に戻すのに失敗したときの文。
 *
 * @param reason 失敗の理由。`not_found` は、タスクを完全に消してあること。
 * @returns エラーのトーストの文。
 */
export function restoreFailureMessage(
  reason: "not_found" | "network" | "server",
): string {
  return reason === "not_found"
    ? "このタスクは見つかりません。"
    : "元に戻せませんでした。もう一度試してください。";
}

/**
 * 「元に戻す」で戻し終えたときに開いている画面。
 *
 * 全体の一覧か履歴、プロダクトの一覧か履歴、それ以外。`view` は、そのどちらか。
 */
export type RestoreScreen =
  | { readonly kind: "all"; readonly view: ListView }
  | {
      readonly kind: "product";
      readonly productId: string;
      readonly view: ListView;
    }
  | { readonly kind: "other" };

/**
 * 「元に戻す」でタスクを戻した後に、フォーカスを移す先を決める。
 *
 * @param screen 戻し終えたときに開いている画面。
 * @param item 戻したタスク。`productId` は効いているプロダクトの ID で、null なら未定。`view` は、タスクが並ぶ画面。
 * @returns 戻した行が並ぶ一覧なら `row`。
 *   ほかのプロダクトのページと、タスクが並ばない画面(終わっていないタスクに対する履歴など)では、戻した行が見えないので `heading`。
 *   一覧のない画面では `keep`(動かさない)。
 */
export function restoredFocus(
  screen: RestoreScreen,
  item: { readonly productId: string | null; readonly view: ListView },
): "row" | "heading" | "keep" {
  if (screen.kind === "other") return "keep";
  if (screen.view !== item.view) return "heading";
  if (screen.kind === "all") return "row";
  return screen.productId === item.productId ? "row" : "heading";
}

/**
 * 詳細でタスクを消した後に移る画面を決める。
 *
 * 「戻る」の行き先がタスクの一覧なら、そこへ移る。詳細を開く前の一覧か履歴(`?limit=` も含む)へ戻すため。
 * それ以外(直接開いたときの上の階層ではない画面など)は、タスクが並んでいた画面へ移る。
 *
 * @param backHref 詳細の「戻る」の行き先(パス、問い合わせ、ハッシュ)。
 * @param view 消したタスクが並んでいた画面。
 * @returns 移る先の href。
 */
export function deletionDestination(backHref: string, view: ListView): string {
  const pathname = backHref.replace(/[?#].*$/, "");
  return isListPath(pathname) ? backHref : listPath(view);
}
