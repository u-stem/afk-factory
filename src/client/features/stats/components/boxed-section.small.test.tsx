import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import {
  BoxedRows,
  BoxedRowsSkeleton,
} from "@/client/features/stats/components/boxed-section";

// 値の場所に取る、最小の幅。なければ undefined。
function heldWidths(holdsValueWidth: boolean) {
  const row = { id: "a", label: "内部エラー", holdsValueWidth };
  const widthIn = (html: string) => /\bmin-w-(?!0)[^\s"]+/.exec(html)?.[0];
  return {
    waiting: widthIn(
      renderToStaticMarkup(
        <BoxedRowsSkeleton rows={[{ ...row, hasBar: false }]} x={0} />,
      ),
    ),
    shown: widthIn(
      renderToStaticMarkup(<BoxedRows rows={[{ ...row, value: "2件" }]} />),
    ),
  };
}

describe("BoxedRows", () => {
  test("holds the same width for the value as while waiting, in a marked row", () => {
    const { waiting, shown } = heldWidths(true);

    expect(shown).toBeDefined();
    expect(shown).toBe(waiting);
  });

  test("holds no width for the value in the other rows", () => {
    expect(heldWidths(false).shown).toBeUndefined();
  });
});
