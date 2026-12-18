/** 選び直しがおさまってから、最後の選びだけを送る入れ物。 */
export type SettledChoice<T> = {
  /** 選びを覚え、待ち時間を数え直す。 */
  choose: (value: T) => void;
  /** 待っている選びがあれば、待たずに送る。画面を離れるときに呼ぶ。 */
  flush: () => void;
};

/**
 * 選びを、選び直しがおさまってから送る入れ物を作る。
 *
 * 矢印キーで選択肢を渡り歩くと、通り過ぎた選択肢も選びになる。
 * すぐ保存する選びでは、通り過ぎた分を送らず、おさまった最後の選びだけを送る。
 *
 * @param delayMs 最後の選びから送るまでの待ち時間(ミリ秒)。
 * @param send 選びを送る関数。
 * @returns 選びを渡す `choose` と、待たずに送る `flush`。
 */
export function createSettledChoice<T>(
  delayMs: number,
  send: (value: T) => void,
): SettledChoice<T> {
  let pending: { value: T } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (pending === null) return;
    const { value } = pending;
    pending = null;
    send(value);
  };

  return {
    choose: (value) => {
      pending = { value };
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(flush, delayMs);
    },
    flush,
  };
}
