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
