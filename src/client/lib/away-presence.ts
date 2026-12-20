import { createValueStore } from "@/client/lib/value-store";

// 離席中の幕が出ているか。タブの名前のように、機能の外の部品が、離席の機能を import せずに知るため、共有の置き場に持つ。
// 書くのは、アプリの枠の離席のフックだけである。
const presence = createValueStore<boolean>();

/** 離席中の幕が出ているかを、離れた部品が読むための入れ物。 */
export const awayPresence = {
  /** 今、幕が出ているか。 */
  get: (): boolean => presence.get() ?? false,
  /** 幕が出ているかを置く。 */
  set: (away: boolean): void => presence.set(away),
  subscribe: presence.subscribe,
};
