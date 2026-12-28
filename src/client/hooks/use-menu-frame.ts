import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import type { ScreenLink } from "@/client/lib/back-target";
import { MENU_SCREEN } from "@/client/lib/menu-screen";

/**
 * 「メニュー」から開く画面の枠(`Page`)に渡す、上の帯の形を返す。
 *
 * スマホの幅では、「メニュー」へ戻る矢印を置き、流しても指の届く所に残す。
 * ほかの幅では、いつもサイドバーが見えていて、戻る先が要らないので、何も渡さない。
 *
 * @returns `Page` に渡す props。
 */
export function useMenuFrame(): {
  readonly back?: ScreenLink;
  readonly pinsHeader?: boolean;
} {
  return usePhoneWidth() ? { back: MENU_SCREEN, pinsHeader: true } : {};
}
