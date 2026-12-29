import type { AttentionEntry } from "@/shared/attention-text";

const STORAGE_KEY = "seen-phones";

type NewPhone = Extract<AttentionEntry, { readonly kind: "phone_registered" }>;

/**
 * 登録したことを画面で伝え終えたデバイスを、覚える入れ物を作る。
 *
 * タブを開き直しても、同じデバイスを何度も伝えないためである。覚えるのは、今の人の出番にある分だけで、増え続けない。
 *
 * @param storage 保存の口を返す関数。触れるだけで投げるブラウザがあるので、使うときに呼ぶ。
 */
export function createSeenPhones(
  storage: () => Pick<Storage, "getItem" | "setItem">,
) {
  // 保存できないブラウザでも、開いている間は、同じ知らせを繰り返さない。
  let known: readonly string[] = [];
  return {
    /**
     * まだ伝えていないデバイスを返し、伝えたものとして覚える。
     *
     * @param entries 今の人の出番。
     */
    takeNew(entries: readonly AttentionEntry[]): readonly NewPhone[] {
      try {
        known = storage().getItem(STORAGE_KEY)?.split(" ") ?? known;
      } catch {
        // 読めなければ、覚えている分で決める。
      }
      const phones = entries.filter(
        (entry) => entry.kind === "phone_registered",
      );
      const added = phones.filter(({ key }) => !known.includes(key));
      if (added.length === 0) return added;
      known = phones.map(({ key }) => key);
      try {
        storage().setItem(STORAGE_KEY, known.join(" "));
      } catch {
        // 残せなければ、開き直したときに、もう一度伝える。
      }
      return added;
    },
  };
}
