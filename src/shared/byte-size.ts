const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"] as const;

// 1000ごとに、1つ上の単位に上がる。macOS の Finder と同じ数え方である。
const STEP = 1000;

/**
 * バイト数を、設定の画面などに出す短い文字にする(`2.2 MB`、`418 GB`)。
 *
 * 1000ごとに1つ上の単位に上げる。macOS の Finder の「情報を見る」と同じ数に見えるため。
 * 100 未満は小数1桁、100 以上は整数で書く。丸めて 1000 に届くときは、1つ上の単位に上げる。
 * 数と単位の間は半角スペースを置く。単位は `PB` までで、それより大きい値も `PB` で書く。
 *
 * @param bytes 大きさ(バイト)。0 以上の数。
 * @returns 書いた文字列。
 */
export function formatByteSize(bytes: number): string {
  let index = 0;
  let value = bytes;
  while (index < UNITS.length - 1 && Math.round(value) >= STEP) {
    value /= STEP;
    index += 1;
  }
  const unit = UNITS[index];
  if (index === 0) return `${Math.round(value)} ${unit}`;
  const tenths = Math.round(value * 10) / 10;
  return tenths < 100
    ? `${tenths.toFixed(1)} ${unit}`
    : `${Math.round(value)} ${unit}`;
}
