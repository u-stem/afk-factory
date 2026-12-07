import {
  type DraftRead,
  draftToReturn,
  otherDraftKeys,
} from "@/client/lib/draft";

/**
 * localStorage から下書きを読む。下書きを持つフォームのフックが、それぞれのキーと読み方で使う。
 *
 * @param key 下書きを置く localStorage のキー。
 * @param parse 保存した文字列を入力に戻す関数。読めない値なら undefined を返す。
 * @returns 読めた下書きか、下書きがないこと(読めない値も含む)か、保存が使えないこと。
 */
export function readStoredDraft<T>(
  key: string,
  parse: (saved: string | null) => T | undefined,
): DraftRead<T> {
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

/**
 * localStorage から下書きを取り出して消す。項目を消すときに、戻すときのために中身を手元に残す。
 *
 * @param key 下書きを置く localStorage のキー。
 * @returns 保存してあった文字列。なければ、または保存が使えなければ null。
 */
export function takeStoredDraft(key: string): string | null {
  try {
    const saved = localStorage.getItem(key);
    localStorage.removeItem(key);
    return saved;
  } catch {
    return null;
  }
}

/**
 * 取り出しておいた下書きを書き戻す。同じキーに下書きができていれば、そちらを残す。
 *
 * @param key 下書きを置く localStorage のキー。
 * @param draft `takeStoredDraft` が返した文字列。null なら何もしない。
 */
export function returnStoredDraft(key: string, draft: string | null): void {
  try {
    const next = draftToReturn(draft, localStorage.getItem(key));
    if (next !== null) localStorage.setItem(key, next);
  } catch {
    // 戻した項目は画面に出ているので、下書きが戻らないだけにする。
  }
}

/**
 * 同じ頭を持つ下書きのうち、残すキーのほかを消す。もう使えない下書きを、localStorage に積み残さないため。
 *
 * @param prefix 対象のキーの頭。
 * @param keep 残すキー。
 */
export function removeOtherStoredDrafts(prefix: string, keep: string): void {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, index) =>
      localStorage.key(index),
    ).filter((key) => key !== null);
    for (const key of otherDraftKeys(keys, prefix, keep)) {
      localStorage.removeItem(key);
    }
  } catch {
    // 消せなくても、残るのは使われない下書きだけである。
  }
}
