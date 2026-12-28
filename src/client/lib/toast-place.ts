// 右下のアシスタントのボタンと枠を避けて、トーストを置く場所を決める。
//
// 大きさは、ボタンと枠の Tailwind のクラス(`features/assistant/components/`)と揃える。
// ボタンは 48px の丸で、右下から 24px に置く。枠は 400px の幅で、ボタンと同じ右端に置く。
// スマホの幅では、ボタンの代わりに、下の帯(`components/bottom-bar.tsx`)を避ける。

/**
 * トーストの置き場所。
 *
 * - `default`: ボタンを出さない画面。sonner の既定のまま
 * - `above-button`: ボタンか、スマホの下の帯の、すぐ上
 * - `beside-panel`: 枠を開いている間。枠の左
 * - `top`: 枠を開いていて、左に並べる幅がないとき。画面の上
 */
export type ToastPlace = "default" | "above-button" | "beside-panel" | "top";

/**
 * 枠の左に、トースト(幅 356px)を並べられる画面の幅。
 *
 * 右の余白 24px、枠 400px、間 16px、トースト 356px、左の余白 24px を足した幅である。
 */
export const ROOM_BESIDE_PANEL_QUERY = "(min-width: 820px)";

/**
 * トーストの置き場所を決める。
 *
 * @param state `buttonShown` はアシスタントのボタンが出ているか。`panelOpen` は枠が開いているか。
 *   `roomBeside` は、枠の左に並べる幅があるか(`ROOM_BESIDE_PANEL_QUERY`)。
 */
export function toastPlaceOf(state: {
  readonly buttonShown: boolean;
  readonly panelOpen: boolean;
  readonly roomBeside: boolean;
}): ToastPlace {
  if (!state.buttonShown) return "default";
  if (!state.panelOpen) return "above-button";
  return state.roomBeside ? "beside-panel" : "top";
}

// ボタンと枠の右の余白。スマホを横にしたときは、ノッチを避けて広がる。
const RIGHT = "max(24px, env(safe-area-inset-right))";
// ボタンの上端(端から 24px の余白に、ボタンの 48px)との間に、12px を空ける。
const ABOVE_BUTTON = { bottom: 84, right: RIGHT, top: 24, left: 24 } as const;
const ABOVE_BUTTON_NARROW = {
  bottom: "calc(var(--bottom-bar-space) + 0.75rem)",
  right: 16,
  top: 16,
  left: 16,
} as const;
// 右の余白に、枠 400px と、間 16px を足す。
const BESIDE_PANEL = {
  bottom: 24,
  right: `calc(${RIGHT} + 416px)`,
  top: 24,
  left: 24,
} as const;

/**
 * 置き場所を、sonner の `Toaster` に渡す値にする。
 *
 * @param place 置き場所。
 * @returns `default` は、何も渡さない。sonner の既定に従う。
 */
export function toasterPlacement(place: ToastPlace) {
  switch (place) {
    case "default":
      return {};
    case "above-button":
      return { offset: ABOVE_BUTTON, mobileOffset: ABOVE_BUTTON_NARROW };
    case "beside-panel":
      return { offset: BESIDE_PANEL };
    case "top":
      return { position: "top-center" as const };
  }
}
