import { describe, expect, test } from "bun:test";

import {
  bucket,
  metrics,
  metricsBucket,
} from "@/client/features/stats/lib/metrics.test-support";
import { trendFormOf } from "@/client/features/stats/lib/stats-chart";
import {
  activeStatsTab,
  resolveTrendMetric,
  STATS_TABS,
  statsConditionNavigation,
  statsTabLabels,
  statsTabLink,
  statsTabView,
  targetStatsView,
} from "@/client/features/stats/lib/stats-tabs";

const STATS = {
  range: { since: "2026-12-12", until: "2026-12-13", by: "day" },
  scope: {},
  metrics: metrics(),
  series: {
    by: "day",
    buckets: [
      bucket("2026-12-12", "2026-12-12", 3, 2),
      metricsBucket("2026-12-13", "2026-12-13"),
    ],
  },
} as const;

describe("STATS_TABS", () => {
  test("lists the overview, the quality, the costs, then the failures", () => {
    expect(STATS_TABS.map((item) => [item.tab, item.label])).toEqual([
      ["overview", "概要"],
      ["quality", "品質"],
      ["costs", "費用"],
      ["failures", "失敗"],
    ]);
  });
});

describe("activeStatsTab", () => {
  const NONE = { quality: false, costs: false, failures: false };

  test.each(["quality", "costs", "failures"] as const)(
    "is the one that is matched (%s)",
    (tab) => {
      expect(activeStatsTab({ ...NONE, [tab]: true })).toBe(tab);
    },
  );

  test("is the overview when none is matched", () => {
    expect(activeStatsTab(NONE)).toBe("overview");
  });
});

describe("statsTabLabels", () => {
  test.each(["overview", "quality", "costs", "failures"] as const)(
    "are the names of the numbers of the tab, in the same order (%s)",
    (tab) => {
      const { tiles } = statsTabView(
        tab,
        STATS,
        resolveTrendMetric(tab, undefined),
      );

      expect(statsTabLabels(tab)).toEqual(tiles.map(({ label }) => label));
    },
  );
});

describe("statsTabLink", () => {
  test.each([
    ["overview", "/stats/overview"],
    ["quality", "/stats/quality"],
    ["costs", "/stats/costs"],
    ["failures", "/stats/failures"],
  ] as const)("goes to the path of the tab (%s)", (tab, path) => {
    expect(statsTabLink(tab, { period: "7d" }).to).toBe(path);
  });

  test("carries a period that is not the default", () => {
    expect(statsTabLink("overview", { period: "12w" }).search).toEqual({
      period: "12w",
    });
  });

  test("carries what the numbers are narrowed by", () => {
    const scope = { product: "none", repository: "a/b" };
    expect(statsTabLink("costs", { period: "4w", ...scope }).search).toEqual({
      period: undefined,
      ...scope,
    });
  });

  test("never writes the default period", () => {
    expect(statsTabLink("quality", { period: "4w" }).search).toEqual({
      period: undefined,
    });
  });
});

describe("targetStatsView", () => {
  const DRAWN = {
    tab: "quality",
    condition: { period: "7d", repository: "a/b" },
  } as const;

  test.each(["overview", "quality", "costs", "failures"] as const)(
    "is what the router is moving to, not what is drawn (%s)",
    (tab) => {
      const target = {
        pathname: `/stats/${tab}`,
        search: { product: "none" },
      };

      expect(targetStatsView(target, DRAWN)).toEqual({
        tab,
        condition: { period: "4w", product: "none" },
      });
    },
  );

  test("keeps the drawn tab on the root, which has none", () => {
    const target = { pathname: "/stats", search: { period: "12w" } };

    expect(targetStatsView(target, DRAWN)).toEqual({
      tab: "quality",
      condition: { period: "12w" },
    });
  });

  test("drops what the API refuses", () => {
    const target = { pathname: "/stats/costs", search: { product: "bogus" } };

    expect(targetStatsView(target, DRAWN).condition).toEqual({ period: "4w" });
  });

  test("is what is drawn while moving to another screen, whatever its search says", () => {
    const target = { pathname: "/history", search: { product: "none" } };

    expect(targetStatsView(target, DRAWN)).toBe(DRAWN);
  });
});

describe("statsConditionNavigation", () => {
  test("stays on the open tab", () => {
    expect(statsConditionNavigation("quality", { period: "7d" }).to).toBe(
      "/stats/quality",
    );
  });

  test("writes the chosen period", () => {
    expect(
      statsConditionNavigation("quality", { period: "12w" }).search,
    ).toEqual({
      period: "12w",
    });
  });

  test("drops the period when the default is chosen", () => {
    expect(
      statsConditionNavigation("quality", { period: "4w" }).search,
    ).toEqual({
      period: undefined,
    });
  });

  test("replaces the history entry and keeps the scroll position", () => {
    const { replace, resetScroll } = statsConditionNavigation("quality", {
      period: "7d",
    });
    expect([replace, resetScroll]).toEqual([true, false]);
  });
});

describe("statsTabView", () => {
  test.each([
    [
      "overview",
      ["mergedCount", "mergedUntouched", "laterDefects", "totalCost"],
    ],
    [
      "quality",
      ["laterDefects", "postMergeCiFailures", "withMust", "withoutFindings"],
    ],
    ["costs", ["totalCost", "costUsdPerMerge", "costUsdPerReview"]],
    [
      "failures",
      ["stoppedRuns", "internalErrors", "unexpectedStops", "medianMsInReview"],
    ],
  ] as const)("lists the headline numbers in order (%s)", (tab, ids) => {
    const view = statsTabView(tab, STATS, resolveTrendMetric(tab, undefined));

    expect(view.tiles.map((tile) => tile.id)).toEqual([...ids]);
  });

  test("charts the number that was chosen", () => {
    expect(statsTabView("costs", STATS, "costUsdPerMerge").chart.form).toBe(
      "line",
    );
  });

  test("names the chart after the buckets", () => {
    expect(statsTabView("overview", STATS, "mergedCount").chartTitle).toBe(
      "日ごとの推移",
    );
  });
});

describe("statsTabView of narrowed numbers", () => {
  const NARROWED = { ...STATS, scope: { repository: "a/b" } };

  test("titles the chart of a number of the whole factory as such", () => {
    expect(
      (["stoppedRuns", "internalErrors", "unexpectedStops"] as const).map(
        (metric) => statsTabView("failures", NARROWED, metric).chartTitle,
      ),
    ).toEqual([
      "日ごとの推移",
      "日ごとの推移（ファクトリー全体）",
      "日ごとの推移（ファクトリー全体）",
    ]);
  });
});

describe("resolveTrendMetric", () => {
  test("keeps a number of the open tab", () => {
    expect(resolveTrendMetric("costs", "costUsdPerMerge")).toBe(
      "costUsdPerMerge",
    );
  });

  test("keeps a number that two tabs share", () => {
    expect(resolveTrendMetric("quality", "laterDefects")).toBe("laterDefects");
  });

  test("falls back to the first tile for a number of another tab", () => {
    expect(resolveTrendMetric("quality", "costUsdPerMerge")).toBe(
      "laterDefects",
    );
  });

  test("uses the first tile when nothing is chosen", () => {
    expect(resolveTrendMetric("overview", undefined)).toBe("mergedCount");
  });

  test.each(["overview", "quality", "costs", "failures"] as const)(
    "starts with a number that is charted as bars, like the skeleton (%s)",
    (tab) => {
      expect(trendFormOf(resolveTrendMetric(tab, undefined))).toBe("bars");
    },
  );
});
