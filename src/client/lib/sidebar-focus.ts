import { movedToAnotherScreen } from "@/client/lib/arrival-focus";

/**
 * サイドバーの開閉の後に、フォーカスをどこへ移すか。
 *
 * `keep` は動かさない。`logo` はロゴの「サイドバーを開く」へ、`close` は「サイドバーを閉じる」へ移す。
 */
type BrandFocus = "keep" | "logo" | "close";

/**
 * サイドバーの開閉の後に、上端の行のどのボタンへフォーカスを渡すかを決める。
 *
 * 上端の行の要素(ホームへのリンク、開閉のボタン、ロゴのボタン)は、開閉で押せなくなるか外れる。
 * そこにフォーカスがあれば、開閉の後に対になるボタンへ渡す。開閉のきっかけ(ボタン、⌘B)は問わない。
 *
 * @param state.collapsed 開閉の後に畳んだ状態か。
 * @param state.focusWasInRow 開閉の直前に、フォーカスが上端の行にあったか。
 * @param state.focusLost 開閉の後に、フォーカスが行き場を失ったか(押せなくなった要素か、外れた要素か、body にある)。
 * @returns 行にあったフォーカスが行き場を失ったときだけ、畳んだなら `logo`、開いたなら `close`。ほかは `keep`。
 */
export function decideBrandFocus(state: {
  collapsed: boolean;
  focusWasInRow: boolean;
  focusLost: boolean;
}): BrandFocus {
  if (!state.focusWasInRow || !state.focusLost) return "keep";
  return state.collapsed ? "logo" : "close";
}

/**
 * スマホの幅で引き出しを閉じた後に、フォーカスをどこへ移すか。
 *
 * `keep` は動かさない。`open-button` は本文の上端の帯の「サイドバーを開く」へ、`heading` は本文の見出しへ移す。
 */
type DrawerCloseFocus = "keep" | "open-button" | "heading";

/**
 * スマホの幅で引き出しを閉じた後に、フォーカスを移す先を決める。
 *
 * 引き出しの中のフォーカスは、閉じると行き場を失う。
 * 同じ画面のまま閉じたら(閉じるボタン、Esc、外側を押す、⌘B)、開く入口へ戻す。
 * 画面を移ったせいで閉じたら、移った先の画面へは、アプリの枠(`useFocusOnNavigation`)が移す。
 *
 * @param state.openedPath 引き出しを開いたときのパス。
 * @param state.closedPath 引き出しを閉じたときのパス。
 * @param state.openButtonShown 「サイドバーを開く」が出ているか。戻る先のある画面では、代わりに「戻る」が出ている。
 * @returns 別の画面へ移っていれば(`movedToAnotherScreen`)`keep`。同じなら、「サイドバーを開く」が出ていれば `open-button`、なければ `heading`。
 */
export function decideDrawerCloseFocus(state: {
  openedPath: string;
  closedPath: string;
  openButtonShown: boolean;
}): DrawerCloseFocus {
  if (movedToAnotherScreen(state.openedPath, state.closedPath)) return "keep";
  return state.openButtonShown ? "open-button" : "heading";
}
