/** 画面の外の読み上げ領域に伝える文。`id` が違えば、同じ文でも別の知らせとして扱う。 */
export type Announcement = { readonly id: number; readonly message: string };

// ダイアログが閉じた後など、知らせを出していた画面が消えても伝えられるよう、モジュールで 1 つだけ持つ。
let current: Announcement | undefined;
let lastId = 0;
const listeners = new Set<() => void>();

/**
 * 読み上げ領域の変化を購読する。`useSyncExternalStore` に渡す。
 *
 * @param listener 知らせが替わるたびに呼ぶ関数。
 * @returns 購読をやめる関数。
 */
export function subscribeAnnouncement(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 今の知らせ。まだ何も伝えていないときは `undefined`。 */
export function getAnnouncement(): Announcement | undefined {
  return current;
}

/**
 * 読み上げ領域へ文を伝える。見た目には出さない。
 *
 * 同じ文を続けて伝えても、読み上げに届くよう、毎回別の知らせにする。
 *
 * @param message 読み上げる文。
 */
export function announce(message: string): void {
  lastId += 1;
  current = { id: lastId, message };
  for (const listener of listeners) listener();
}
