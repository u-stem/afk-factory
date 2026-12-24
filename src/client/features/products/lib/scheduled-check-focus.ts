import { isFocusLost } from "@/client/lib/main-content";

/**
 * 定期の確認の行の、名前を探すセレクタ。目印は、scheduled-checks-section.tsx の `data-scheduled-check`。
 *
 * @param key 行を見分ける鍵(`scheduledCheckKey`)。
 */
export function scheduledCheckSelector(key: string): string {
  return `[data-scheduled-check="${CSS.escape(key)}"]`;
}

/** 「定期の確認」の節の見出しへ、フォーカスを移す。目印は、scheduled-checks-section.tsx の `data-scheduled-checks-heading`。 */
export function focusScheduledChecksHeading(): void {
  document
    .querySelector<HTMLElement>("[data-scheduled-checks-heading]")
    ?.focus({ preventScroll: true });
}

/**
 * 押したボタンが、状態が替わって消えたとき、行き場を失ったフォーカスを、その行の名前へ移す。行ももうなければ、節の見出しへ移す。
 *
 * 読み直した画面が描かれてから調べるので、次のフレームで動く。
 *
 * @param key 行を見分ける鍵(`scheduledCheckKey`)。
 */
export function focusScheduledCheckIfLost(key: string): void {
  requestAnimationFrame(() => {
    if (!isFocusLost(document.activeElement)) return;
    const name = document.querySelector<HTMLElement>(
      scheduledCheckSelector(key),
    );
    if (name === null) focusScheduledChecksHeading();
    else name.focus({ preventScroll: true });
  });
}
