import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { TrendTooltip } from "@/client/features/stats/components/trend-tooltip";
import type { TrendBucket } from "@/client/features/stats/lib/stats-chart";

const BUCKET: TrendBucket = {
  since: "2026-12-12",
  label: "12月12日",
  lines: [
    { name: "終わった PR", value: "3" },
    { name: "人の手を入れずにマージ", value: "2" },
  ],
  spoken: "12月12日、終わった PR 3、人の手を入れずにマージ 2",
  cells: ["3", "2"],
};

function render(index: number, count = 7): string {
  return renderToStaticMarkup(
    <TrendTooltip bucket={BUCKET} index={index} count={count} />,
  );
}

describe("TrendTooltip", () => {
  test("writes the name of the bucket first", () => {
    expect(render(0)).toContain(
      '<p class="font-medium tabular-nums">12月12日</p>',
    );
  });

  test("writes a name and a value for each line", () => {
    expect(render(0).match(/<dt /g)).toHaveLength(2);
  });

  test("lets a name wrap", () => {
    expect(render(0)).toContain('<dt class="min-w-0 break-words');
  });

  test("keeps a number on one line", () => {
    expect(render(0)).toContain(
      '<dd class="shrink-0 whitespace-nowrap tabular-nums">3</dd>',
    );
  });

  test("hides itself from assistive technology", () => {
    expect(render(0)).toContain('aria-hidden="true"');
  });

  test("does not take the pointer", () => {
    expect(render(0)).toContain("pointer-events-none");
  });

  test("has no transition", () => {
    expect(render(0)).not.toContain("transition");
  });

  test("aligns itself with the top of the plot", () => {
    expect(render(0)).toContain("absolute top-0");
  });

  test("starts on the right of a bucket in the left half", () => {
    expect(render(0)).toContain("left:calc(14.29% + 6px)");
  });

  test("ends on the left of a bucket in the right half", () => {
    expect(render(6)).toContain("right:calc(14.29% + 6px)");
  });

  test("keeps its width within the room that is left", () => {
    expect(render(0)).toContain("max-width:calc(85.71% - 6px)");
  });
});
