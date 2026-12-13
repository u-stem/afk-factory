import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { PeriodSelect } from "@/client/features/stats/components/period-select";

function render(period: "7d" | "4w" | "12w"): string {
  return renderToStaticMarkup(
    <PeriodSelect period={period} onChange={() => undefined} />,
  );
}

describe("PeriodSelect", () => {
  test("names the control 期間 for assistive technology", () => {
    expect(render("4w")).toContain('aria-label="期間"');
  });

  test("is a combobox that the keyboard can operate", () => {
    expect(render("4w")).toContain('role="combobox"');
  });
});
