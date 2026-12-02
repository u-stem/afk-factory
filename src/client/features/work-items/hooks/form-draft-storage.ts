import type { DraftRead } from "@/client/features/work-items/lib/draft";
import type { WorkItemFormValues } from "@/client/features/work-items/lib/work-item-form";

// localStorage を触るので、純粋な関数を置く lib/ ではなく、使うフォームのフックの隣に置く。

/**
 * localStorage から下書きを読む。追加と編集のフォームのフックが、それぞれのキーと読み方で使う。
 *
 * @param key 下書きを置く localStorage のキー。
 * @param parse 保存した文字列を入力に戻す関数。読めない値なら undefined を返す。
 * @returns 読めた下書きか、下書きがないこと(読めない値も含む)か、保存が使えないこと。
 */
export function readStoredDraft(
  key: string,
  parse: (saved: string | null) => WorkItemFormValues | undefined,
): DraftRead {
  try {
    const values = parse(localStorage.getItem(key));
    return values === undefined ? { kind: "none" } : { kind: "draft", values };
  } catch {
    return { kind: "unavailable" };
  }
}

/**
 * localStorage に下書きを書く。
 *
 * @param key 下書きを置く localStorage のキー。
 * @param draft 保存する文字列。null なら下書きを消す。
 * @returns 書けたか。プライベートモードや容量の上限で、書けないことがある。
 */
export function writeStoredDraft(key: string, draft: string | null): boolean {
  try {
    if (draft === null) localStorage.removeItem(key);
    else localStorage.setItem(key, draft);
    return true;
  } catch {
    // 入力は画面に残っているので、失敗を返すだけにする。
    return false;
  }
}
