import { LOGO_LINE, LOGO_LINE_WIDTH, LOGO_MOON } from "@/client/lib/logo-shape";

/**
 * 月を指定の色で塗った、favicon の SVG を作る。
 *
 * 地と線の白黒は、サイドバーのロゴと同じく、背景と反対にする。
 * タブの色は OS の設定に従うので、画面の切替ではなく、OS の設定で反転させる。
 * 既定の色の favicon(src/client/assets/favicon.svg)は、この出力と同じ中身にする。
 *
 * @param moon 月の色。`onBlack` は黒い地に、`onWhite` は白い地に置くときの色。CSS の色の書き方なら、どれでもよい。
 */
export function faviconSvg(moon: {
  readonly onBlack: string;
  readonly onWhite: string;
}): string {
  const { cx, cy, r } = LOGO_MOON;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <style>
    .tile { fill: #0a0a0a; }
    .line { stroke: #fafafa; }
    .moon { fill: ${moon.onBlack}; }
    @media (prefers-color-scheme: dark) {
      .tile { fill: #fafafa; }
      .line { stroke: #0a0a0a; }
      .moon { fill: ${moon.onWhite}; }
    }
  </style>
  <rect class="tile" width="32" height="32" rx="7" />
  <path class="line" d="${LOGO_LINE}" fill="none" stroke-width="${LOGO_LINE_WIDTH}" stroke-linecap="round" stroke-linejoin="round" />
  <circle class="moon" cx="${cx}" cy="${cy}" r="${r}" />
</svg>
`;
}
