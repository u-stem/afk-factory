import { isTabFocus } from "@/client/lib/tab-focus";

/**
 * ツールチップの引き金で起きたイベントが、Radix にツールチップを開かせてよいものかを決める。
 *
 * 出さない状態(サイドバーの開閉の、出さないほう)の間は、マウスでもフォーカスでも開かせない。
 * 出す状態の間は、マウスでは開かせ、フォーカスでは Tab で移ったときだけ開かせる。
 * 決まりと理由は docs/ui/principles.md の「ツールチップ」にある。
 *
 * @param state.enabled 今、ツールチップを出す状態か。
 * @param state.cause 開くきっかけ。`pointer` はマウスの移動、`focus` はフォーカス。
 * @param state.lastKey 直前に押されたキーの `KeyboardEvent.key`。まだ何も押されていなければ undefined。
 * @param state.elapsedMs そのキーを押してからの経過時間(ミリ秒)。
 * @returns 開かせないなら true。そのときは、イベントの `preventDefault` で Radix の処理を飛ばす。
 */
export function tooltipOpenBlocked(state: {
  enabled: boolean;
  cause: "pointer" | "focus";
  lastKey: string | undefined;
  elapsedMs: number;
}): boolean {
  if (!state.enabled) return true;
  if (state.cause === "pointer") return false;
  return !isTabFocus(state.lastKey, state.elapsedMs);
}
