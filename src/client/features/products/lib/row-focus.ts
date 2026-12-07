import { isFocusLost } from "@/client/lib/main-content";

/**
 * 行のリポジトリのリンクへフォーカスを移す。行の目印は、repositories-section.tsx の `data-repository-link`。
 *
 * @param fullName 行のリポジトリの `owner/name`。
 */
export function focusRowLink(fullName: string): void {
  document
    .querySelector<HTMLElement>(
      `[data-repository-link="${CSS.escape(fullName)}"]`,
    )
    ?.focus({ preventScroll: true });
}

/**
 * 押したボタンは、状態が替わると表示ごと消える。行き場を失ったフォーカスを、その行のリポジトリのリンクへ移す。
 *
 * 読み直した画面が描かれてから調べるので、次のフレームで動く。
 *
 * @param fullName 行のリポジトリの `owner/name`。
 */
export function focusRowIfLost(fullName: string): void {
  requestAnimationFrame(() => {
    if (isFocusLost(document.activeElement)) focusRowLink(fullName);
  });
}
