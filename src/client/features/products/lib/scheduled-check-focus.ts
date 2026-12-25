import { focusMainHeading, isFocusLost } from "@/client/lib/main-content";

/**
 * 定期の確認の行の、名前のボタンを探すセレクタ。目印は、scheduled-check-row.tsx の `data-scheduled-check`。
 *
 * @param key 行を見分ける鍵(`scheduledCheckKey`)。
 */
export function scheduledCheckSelector(key: string): string {
  return `[data-scheduled-check="${CSS.escape(key)}"]`;
}

/**
 * 行の全体のまとまりを探す。通知から着いたときに、フォーカスを受ける。
 *
 * @param key 行を見分ける鍵(`scheduledCheckKey`)。
 * @returns まとまりの要素。行がなければ null。
 */
export function findScheduledCheckGroup(key: string): HTMLElement | null {
  return (
    document
      .querySelector(scheduledCheckSelector(key))
      ?.closest<HTMLElement>('[role="group"]') ?? null
  );
}

/**
 * 行の名前のボタンへ、フォーカスを移す。行がもうなければ、画面の見出しへ移す。
 *
 * @param key 行を見分ける鍵(`scheduledCheckKey`)。
 */
export function focusScheduledCheck(key: string): void {
  const name = document.querySelector<HTMLElement>(scheduledCheckSelector(key));
  if (name === null) focusMainHeading();
  else name.focus({ preventScroll: true });
}

/**
 * 押したボタンが、状態が替わって消えたとき、行き場を失ったフォーカスを、その行の名前へ移す。行ももうなければ、画面の見出しへ移す。
 *
 * 読み直した画面が描かれてから調べるので、次のフレームで動く。
 *
 * @param key 行を見分ける鍵(`scheduledCheckKey`)。
 */
export function focusScheduledCheckIfLost(key: string): void {
  requestAnimationFrame(() => {
    if (isFocusLost(document.activeElement)) focusScheduledCheck(key);
  });
}
