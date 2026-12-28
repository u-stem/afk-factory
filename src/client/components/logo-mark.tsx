import { LOGO_LINE, LOGO_LINE_WIDTH, LOGO_MOON } from "@/client/lib/logo-shape";

/**
 * ノコギリ屋根の線と月のロゴの図形。線の色は `currentColor` に従う。
 *
 * 月は、今のアクセント色で塗る。背景と反対の色の地に置く(`LogoTile`)ので、塗りも、テーマと反対のものを使う。
 */
export function LogoMark({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <path
        d={LOGO_LINE}
        fill="none"
        stroke="currentColor"
        strokeWidth={LOGO_LINE_WIDTH}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle
        {...LOGO_MOON}
        className="fill-(--primary-dark) dark:fill-(--primary-light)"
      />
    </svg>
  );
}
