import { isFocusLost } from "@/client/lib/main-content";

/**
 * 定期の確認の行の、名前を探すセレクタ。目印は、scheduled-checks-section.tsx の `data-scheduled-check`。
 *
 * @param key 行を見分ける鍵(`scheduledCheckKey`)。
 */
export function scheduledCheckSelector(key: string): string {
  return `[data-scheduled-check="${CSS.escape(key)}"]`;
}

/**
 * 押したボタンが、状態が替わって消えたとき、行き場を失ったフォーカスを、その行の名前へ移す。
 *
 * 読み直した画面が描かれてから調べるので、次のフレームで動く。
 *
 * @param key 行を見分ける鍵(`scheduledCheckKey`)。
 */
export function focusScheduledCheckIfLost(key: string): void {
  requestAnimationFrame(() => {
    if (!isFocusLost(document.activeElement)) return;
    document
      .querySelector<HTMLElement>(scheduledCheckSelector(key))
      ?.focus({ preventScroll: true });
  });
}
