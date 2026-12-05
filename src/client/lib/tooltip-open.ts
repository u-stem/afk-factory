import { isTabFocus } from "@/client/lib/tab-focus";

/**
 * ツールチップの引き金で起きたイベントが、Radix にツールチップを開かせてよいものかを決める。
 *
 * 出さない状態(サイドバーの開閉の、出さないほう)の間は、マウスでもフォーカスでも開かせない。
 * 出さない間は中身を描かないので、ほかのツールチップが開いたときに閉じる仕組み(Radix の中身が聞く知らせ)が働かず、
 * 開かせると、ほかのものと並んで開いたまま残るため。
 * 出す状態の間は、マウスでは開かせ、フォーカスでは Tab で移ったときだけ開かせる。
 * Tab だけにする理由は docs/ui/principles.md の「ツールチップ」にある。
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

/**
 * 描くたびに、ツールチップの中身を描くかと、見えているとして数えるかを決める。
 *
 * 出す状態と出さない状態が入れ替わったら、引き金に新しいマウスの移動かフォーカスが来るまで、中身を描かない。
 * 入れ替わる前から Radix の中で開いたままのものを、すぐには見せないため(docs/ui/principles.md の「ツールチップ」)。
 *
 * @param state.enabled 今、ツールチップを出す状態か。
 * @param state.wasEnabled 前に描いたときに、出す状態だったか。
 * @param state.armed 出す状態に変わってから、引き金に、開かせてよいマウスの移動かフォーカスが来たか。
 * @param state.open Radix の中で開いているか。
 * @returns `armed` は、この描画から使う `armed` の値。入れ替わったときは false にする。
 *   `rendersContent` は中身を描くか。`shown` は、見えているとして、待たずに出すかの数に入れるか。
 */
export function tooltipGate(state: {
  enabled: boolean;
  wasEnabled: boolean;
  armed: boolean;
  open: boolean;
}): { armed: boolean; rendersContent: boolean; shown: boolean } {
  const armed = state.enabled === state.wasEnabled && state.armed;
  const rendersContent = state.enabled && armed;
  return { armed, rendersContent, shown: rendersContent && state.open };
}
