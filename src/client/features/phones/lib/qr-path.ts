import { encode } from "uqr";

// QR の周りに要る、白い帯の幅(マス)。規格の値である。
const QUIET_ZONE = 4;

/**
 * 文を、QR の絵にする。
 *
 * マスを1つずつ置かず、横に続く黒をまとめて1つの道のりにする。要素を1つにして、マスの境目に細い線を出さないためである。
 *
 * @param text 入れる文。
 * @returns `size` は、白い帯を含む1辺のマスの数。`path` は、黒いマスの SVG の道のり。
 */
export function qrPath(text: string): {
  readonly size: number;
  readonly path: string;
} {
  const { data, size } = encode(text, { ecc: "M", border: QUIET_ZONE });
  const runs = data.flatMap((row, y) => {
    const found: string[] = [];
    let start: number | undefined;
    for (let x = 0; x <= row.length; x += 1) {
      if (row[x] === true) {
        start ??= x;
      } else if (start !== undefined) {
        found.push(`M${start} ${y}h${x - start}v1h-${x - start}z`);
        start = undefined;
      }
    }
    return found;
  });
  return { size, path: runs.join("") };
}
