import type { ScreenLink } from "@/client/lib/back-target";

/** スマホの下の帯の「メニュー」が開く画面。下の帯にない画面の、上の階層になる。 */
export const MENU_SCREEN: ScreenLink = { title: "メニュー", href: "/menu" };

// 「メニュー」から開く画面の、パスの最初の区切り。その下のタブとページも含む。
const BEHIND_MENU: ReadonlySet<string> = new Set([
  "menu",
  "stats",
  "scheduled-checks",
  "products",
  "settings",
  "docs",
]);

/**
 * パスが、スマホの下の帯の「メニュー」に属する画面かを決める。
 *
 * @param pathname 比べるパス。
 * @returns 「メニュー」を選ばれた状態にするなら true。
 */
export function isMenuPath(pathname: string): boolean {
  return BEHIND_MENU.has(pathname.split("/")[1] ?? "");
}
