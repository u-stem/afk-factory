// 図形は src/client/assets/favicon.svg と同じにする。片方を変えたら、もう片方も直す。
const FACTORY =
  "M3 21V13.6Q3 13 3.6 13H4.5V8Q4.5 7 5.5 7h1Q7.5 7 7.5 8V13H9.5V10Q9.5 9 10.5 9h1Q12.5 9 12.5 10V13H20.4Q21 13 21 13.6V21Z M6 16h2.4v2.4H6zM10.8 16h2.4v2.4h-2.4zM15.6 16h2.4v2.4h-2.4z";
const MOON = "M19.5 1.6a3.6 3.6 0 1 0 2.9 5.6a2.9 2.9 0 1 1-2.9-5.6z";

/** 煙突のある工場と三日月のロゴの図形。色は `currentColor` に従う。 */
export function LogoMark({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path
        d={FACTORY}
        fill="currentColor"
        fillRule="evenodd"
        stroke="currentColor"
        strokeWidth={0.6}
        strokeLinejoin="round"
      />
      <path d={MOON} fill="currentColor" />
    </svg>
  );
}
