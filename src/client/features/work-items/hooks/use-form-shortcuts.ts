import type { KeyboardEvent } from "react";

import type { DescriptionTabs } from "@/client/features/work-items/hooks/use-description-tabs";
import { isPreviewShortcut } from "@/client/features/work-items/lib/keyboard";
import { useCommandPalette } from "@/client/hooks/use-command-palette";
import { isSaveShortcut } from "@/client/lib/keyboard";
import { isApplePlatform } from "@/client/lib/shortcut";

/**
 * 作業項目の入力のダイアログで、フォームのキー操作を扱う。追加、編集、修正依頼のダイアログが使う。
 *
 * ⌘ + Shift + P で説明の「書く」と「プレビュー」を切り替え、⌘ + Enter で保存する(Apple 以外の機器では ⌘ の代わりに Ctrl)。
 * コマンドパレットが開いている間は、どちらも受けない。
 *
 * @param tabs 説明の欄のタブ。切り替えに使う。説明の欄のないダイアログ(修正依頼)は undefined で、切り替えを受けない。
 * @param onSave 保存のショートカットが押されたときに呼ぶ関数。
 * @returns フォームの `onKeyDown` に渡す関数。
 */
export function useFormShortcuts(
  tabs: DescriptionTabs | undefined,
  onSave: () => void,
) {
  const { open: paletteOpen } = useCommandPalette();
  const apple = isApplePlatform(navigator.userAgent);

  return (event: KeyboardEvent<HTMLFormElement>) => {
    const native = event.nativeEvent;
    if (
      tabs !== undefined &&
      !paletteOpen &&
      isPreviewShortcut(native, apple)
    ) {
      // このフォームの中でだけ効く。ブラウザの既定の動作は止めるが、
      // ブラウザが先に取るキー(Firefox の ⌘ + Shift + P など)は止められないことがある。
      event.preventDefault();
      tabs.showTab(tabs.tab === "write" ? "preview" : "write");
      return;
    }
    if (!isSaveShortcut(native, apple, paletteOpen)) return;
    event.preventDefault();
    onSave();
  };
}
