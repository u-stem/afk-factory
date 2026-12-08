import { isListPath, type ListTab, tabPath } from "@/client/lib/list-tabs";
import type { QuotedMessage } from "@/client/lib/quoted-message";

/**
 * 消したことを知らせる文(`「<タイトル>」を削除しました`)。追加の知らせと同じく、タイトルをかぎ括弧で囲む。
 *
 * タイトルと後ろの文を分けて返す。長いタイトルでも、トーストがタイトルだけを切り、「削除しました」を残せるようにするため。
 *
 * @param title 消した項目のタイトル。
 * @returns 括弧に入れるタイトルと、括弧の後ろの文。
 */
export function deletedMessage(title: string): QuotedMessage {
  return { quoted: title, after: "を削除しました" };
}

/** 消すのに失敗したときの文。項目がない(404)ときは、文を出さずに読み直す。 */
export const DELETE_FAILED_MESSAGE =
  "削除できませんでした。もう一度お試しください。";

/**
 * 元に戻すのに失敗したときの文。
 *
 * @param reason 失敗の理由。`not_found` は、項目を完全に消してあること。
 * @returns エラーのトーストの文。
 */
export function restoreFailureMessage(
  reason: "not_found" | "network" | "server",
): string {
  return reason === "not_found"
    ? "この項目は見つかりません。"
    : "元に戻せませんでした。もう一度お試しください。";
}

/**
 * 「元に戻す」で戻し終えたときに開いている画面。
 *
 * 全体の一覧(`/attention` など4つのタブ)、プロダクトのページ(`/products/$id/attention` など4つのタブ)、それ以外。
 * `tab` は、開いているタブ。
 */
export type RestoreScreen =
  | { readonly kind: "all"; readonly tab: ListTab }
  | {
      readonly kind: "product";
      readonly productId: string;
      readonly tab: ListTab;
    }
  | { readonly kind: "other" };

/**
 * 「元に戻す」で項目を戻した後に、フォーカスを移す先を決める。
 *
 * @param screen 戻し終えたときに開いている画面。
 * @param item 戻した項目。`productId` は効いているプロダクトの ID で、null なら未定。`tab` は、項目が並ぶタブ。
 * @returns 戻した行が並ぶ一覧なら `row`。
 *   ほかのプロダクトのページと、項目が並ばないタブ(自動の項目に対する要対応のタブなど)では、戻した行が見えないので `heading`。
 *   一覧のない画面では `keep`(動かさない)。
 */
export function restoredFocus(
  screen: RestoreScreen,
  item: { readonly productId: string | null; readonly tab: ListTab },
): "row" | "heading" | "keep" {
  if (screen.kind === "other") return "keep";
  if (screen.tab !== item.tab) return "heading";
  if (screen.kind === "all") return "row";
  return screen.productId === item.productId ? "row" : "heading";
}

/**
 * 詳細で項目を消した後に移る画面を決める。
 *
 * 「戻る」の行き先が作業項目の一覧なら、そこへ移る。詳細を開く前の一覧とタブ(`?limit=` も含む)へ戻すため。
 * それ以外(直接開いたときの上の階層ではない画面など)は、項目が並んでいたタブへ移る。
 *
 * @param backHref 詳細の「戻る」の行き先(パス、問い合わせ、ハッシュ)。
 * @param tab 消した項目が並んでいたタブ。
 * @returns 移る先の href。
 */
export function deletionDestination(backHref: string, tab: ListTab): string {
  const pathname = backHref.replace(/[?#].*$/, "");
  return isListPath(pathname) ? backHref : tabPath(tab);
}
