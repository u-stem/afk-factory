import { describe, expect, test } from "bun:test";

import { qrPath } from "@/client/features/phones/lib/qr-path";

const TEXT = "https://my-mac.example.ts.net/";

// 描いた道のりを、黒いマスの並びに戻す。
function blackCells(path: string): Set<string> {
  const cells = new Set<string>();
  for (const [, x, y, width] of path.matchAll(/M(\d+) (\d+)h(\d+)/g)) {
    for (let step = 0; step < Number(width); step += 1) {
      cells.add(`${Number(x) + step},${y}`);
    }
  }
  return cells;
}

describe("qrPath", () => {
  // カメラは、周りの白い帯(4マス)がないと、読み始められない。
  test("keeps four white cells on every side", () => {
    const { size, path } = qrPath(TEXT);
    const places = [...blackCells(path)].flatMap((cell) =>
      cell.split(",").map(Number),
    );

    expect([Math.min(...places), Math.max(...places)]).toEqual([4, size - 5]);
  });

  test("draws the three corner marks", () => {
    const { size, path } = qrPath(TEXT);
    const cells = blackCells(path);
    const corners = [
      [4, 4],
      [size - 11, 4],
      [4, size - 11],
    ].map(([left = 0, top = 0]) =>
      Array.from({ length: 7 }, (_, step) =>
        cells.has(`${left + step},${top}`),
      ).every(Boolean),
    );

    expect(corners).toEqual([true, true, true]);
  });

  test("differs for another text", () => {
    expect(qrPath(TEXT).path).not.toBe(qrPath(`${TEXT}x`).path);
  });
});
