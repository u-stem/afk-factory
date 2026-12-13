import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import type { Stats } from "@/client/features/stats/api/stats-api";
import { StatsPage } from "@/client/features/stats/components/stats-page";
import {
  bucket,
  metrics,
} from "@/client/features/stats/lib/metrics.test-support";

const DAYS: Stats = {
  range: { since: "2026-12-07", until: "2026-12-13", by: "day" },
  metrics: metrics(),
  series: {
    by: "day",
    buckets: [bucket("2026-12-12", "2026-12-12", 3, 2)],
  },
};

const WEEKS: Stats = {
  range: { since: "2026-09-21", until: "2026-12-13", by: "week" },
  metrics: metrics(),
  series: {
    by: "week",
    buckets: [bucket("2026-12-07", "2026-12-13", 3, 2)],
  },
};

function render(stats: Stats): string {
  return renderToStaticMarkup(
    <StatsPage period="4w" stats={stats} onChangePeriod={() => undefined} />,
  );
}

describe("StatsPage", () => {
  test("has the heading 統計", () => {
    expect(render(DAYS)).toContain("統計</span></h1>");
  });

  test("names the chart section after days for day buckets", () => {
    expect(render(DAYS)).toContain(">日ごとの推移</h2>");
  });

  test("names the chart section after weeks for week buckets", () => {
    expect(render(WEEKS)).toContain(">週ごとの推移</h2>");
  });

  test("has the details section", () => {
    expect(render(DAYS)).toContain(">明細</h2>");
  });

  test("puts the tiles before the chart and the details", () => {
    const html = render(DAYS);
    expect(html.indexOf("rounded-xl")).toBeLessThan(html.indexOf("<section"));
  });
});
