import { LOGO_LINE, LOGO_LINE_WIDTH, LOGO_MOON } from "@/client/lib/logo-shape";

/**
 * 月を指定の色で塗った、favicon の SVG を作る。
 *
 * 地は、テーマに関係なく黒にする。暗いタブでも形が見えるよう、縁に淡い線を引く。
 * 既定の色の favicon(src/client/assets/favicon.svg)は、この出力と同じ中身にする。
 *
 * @param moonColor 月の色。CSS の色の書き方なら、どれでもよい。
 */
export function faviconSvg(moonColor: string): string {
  const { cx, cy, r } = LOGO_MOON;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <rect width="32" height="32" rx="7" fill="#0a0a0a" />
  <rect x="0.375" y="0.375" width="31.25" height="31.25" rx="6.625" fill="none" stroke="#fff" stroke-opacity="0.16" stroke-width="0.75" />
  <path d="${LOGO_LINE}" fill="none" stroke="#fafafa" stroke-width="${LOGO_LINE_WIDTH}" stroke-linecap="round" stroke-linejoin="round" />
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="${moonColor}" />
</svg>
`;
}
