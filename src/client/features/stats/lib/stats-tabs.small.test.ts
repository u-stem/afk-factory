import { describe, expect, test } from "bun:test";

import {
  bucket,
  metrics,
  reviewBucket,
} from "@/client/features/stats/lib/metrics.test-support";
import {
  activeStatsTab,
  resolveTrendMetric,
  STATS_TABS,
  statsPeriodNavigation,
  statsTabLink,
  statsTabView,
} from "@/client/features/stats/lib/stats-tabs";
import {
  failureDetails,
  failureTiles,
  pullRequestDetails,
  pullRequestTiles,
  reviewDetails,
  reviewTiles,
} from "@/client/features/stats/lib/stats-view";

const STATS = {
  range: { since: "2026-12-12", until: "2026-12-13", by: "day" },
  metrics: metrics(),
  series: {
    by: "day",
    buckets: [
      bucket("2026-12-12", "2026-12-12", 3, 2),
      reviewBucket("2026-12-13", "2026-12-13", 4, 1),
    ],
  },
} as const;

describe("STATS_TABS", () => {
  test("lists the pull requests, the reviews, the changes, the models, the audits, then the failures", () => {
    expect(STATS_TABS.map((item) => [item.tab, item.label])).toEqual([
      ["pullRequests", "PR"],
      ["reviews", "レビュー"],
      ["changes", "変更"],
      ["models", "モデル"],
      ["audits", "監査"],
      ["failures", "失敗"],
    ]);
  });
});

describe("activeStatsTab", () => {
  test("is the models when they are matched", () => {
    expect(
      activeStatsTab({
        reviews: false,
        changes: false,
        models: true,
        audits: false,
        failures: false,
      }),
    ).toBe("models");
  });

  test("is the audits when they are matched", () => {
    expect(
      activeStatsTab({
        reviews: false,
        changes: false,
        models: false,
        audits: true,
        failures: false,
      }),
    ).toBe("audits");
  });

  test("is the failures when they are matched", () => {
    expect(
      activeStatsTab({
        reviews: false,
        changes: false,
        models: false,
        audits: false,
        failures: true,
      }),
    ).toBe("failures");
  });

  test("is the changes when they are matched", () => {
    expect(
      activeStatsTab({
        reviews: false,
        changes: true,
        models: false,
        audits: false,
        failures: false,
      }),
    ).toBe("changes");
  });

  test("is the reviews when they are matched", () => {
    expect(
      activeStatsTab({
        reviews: true,
        changes: false,
        models: false,
        audits: false,
        failures: false,
      }),
    ).toBe("reviews");
  });

  test("is the pull requests when none is matched", () => {
    expect(
      activeStatsTab({
        reviews: false,
        changes: false,
        models: false,
        audits: false,
        failures: false,
      }),
    ).toBe("pullRequests");
  });
});

describe("statsTabLink", () => {
  test("goes to the path of the tab", () => {
    expect(statsTabLink("reviews", "7d").to).toBe("/stats/reviews");
  });

  test("goes to the path of the changes", () => {
    expect(statsTabLink("changes", "4w").to).toBe("/stats/changes");
  });

  test("goes to the path of the models", () => {
    expect(statsTabLink("models", "4w").to).toBe("/stats/models");
  });

  test("goes to the path of the audits", () => {
    expect(statsTabLink("audits", "4w").to).toBe("/stats/audits");
  });

  test("carries a period to the changes", () => {
    expect(statsTabLink("changes", "12w").search).toEqual({ period: "12w" });
  });

  test("carries a period that is not the default", () => {
    expect(statsTabLink("pullRequests", "12w").search).toEqual({
      period: "12w",
    });
  });

  test("never writes the default period", () => {
    expect(statsTabLink("reviews", "4w").search).toEqual({
      period: undefined,
    });
  });
});

describe("statsPeriodNavigation", () => {
  test("stays on the open tab", () => {
    expect(statsPeriodNavigation("reviews", "7d").to).toBe("/stats/reviews");
  });

  test("stays on the changes when they are open", () => {
    expect(statsPeriodNavigation("changes", "7d").to).toBe("/stats/changes");
  });

  test("stays on the audits when they are open", () => {
    expect(statsPeriodNavigation("audits", "7d").to).toBe("/stats/audits");
  });

  test("stays on the pull requests when they are open", () => {
    expect(statsPeriodNavigation("pullRequests", "7d").to).toBe(
      "/stats/pull-requests",
    );
  });

  test("writes the chosen period", () => {
    expect(statsPeriodNavigation("reviews", "12w").search).toEqual({
      period: "12w",
    });
  });

  test("drops the period when the default is chosen", () => {
    expect(statsPeriodNavigation("reviews", "4w").search).toEqual({
      period: undefined,
    });
  });

  test("replaces the history entry and keeps the scroll position", () => {
    const { replace, resetScroll } = statsPeriodNavigation("reviews", "7d");
    expect([replace, resetScroll]).toEqual([true, false]);
  });
});

describe("statsTabView of the pull requests", () => {
  test("shows the tiles of the pull requests", () => {
    expect(
      statsTabView("pullRequests", STATS, "mergedUntouched").tiles,
    ).toEqual(pullRequestTiles(STATS.metrics, STATS.series));
  });

  test("shows the details of the pull requests", () => {
    expect(
      statsTabView("pullRequests", STATS, "mergedUntouched").details,
    ).toEqual(pullRequestDetails(STATS.metrics));
  });

  test("charts the pull requests", () => {
    const { chart } = statsTabView("pullRequests", STATS, "mergedUntouched");
    expect(
      chart.form === "bars" && chart.bars.map((bar) => bar?.total),
    ).toEqual([3, 0]);
  });

  test("names the pull request chart in its legend", () => {
    const { chart } = statsTabView("pullRequests", STATS, "mergedUntouched");
    expect(chart.form === "bars" && chart.legend?.accent).toBe(
      "人の手を入れずにマージ",
    );
  });

  test("names the chart after the buckets", () => {
    expect(
      statsTabView("pullRequests", STATS, "mergedUntouched").chartTitle,
    ).toBe("日ごとの推移");
  });
});

describe("statsTabView of the reviews", () => {
  test("shows the tiles of the reviews", () => {
    expect(statsTabView("reviews", STATS, "reviewCount").tiles).toEqual(
      reviewTiles(STATS.metrics, STATS.series),
    );
  });

  test("shows the details of the reviews", () => {
    expect(statsTabView("reviews", STATS, "reviewCount").details).toEqual(
      reviewDetails(STATS.metrics),
    );
  });

  test("charts the reviews", () => {
    const { chart } = statsTabView("reviews", STATS, "reviewCount");
    expect(
      chart.form === "bars" && chart.bars.map((bar) => bar?.total),
    ).toEqual([0, 4]);
  });

  test("names the review chart in its legend", () => {
    const { chart } = statsTabView("reviews", STATS, "reviewCount");
    expect(chart.form === "bars" && chart.legend?.accent).toBe(
      "コードを動かしたレビュー",
    );
  });
});

describe("statsTabView of the failures", () => {
  const NOW = new Date("2026-12-13T03:00:00.000Z");

  test("shows the tiles of the failures", () => {
    expect(statsTabView("failures", STATS, "stoppedRunCount").tiles).toEqual(
      failureTiles(STATS.metrics, STATS.series, NOW),
    );
  });

  test("shows the details of the failures", () => {
    expect(statsTabView("failures", STATS, "stoppedRunCount").details).toEqual(
      failureDetails(STATS.metrics, NOW),
    );
  });

  test("charts the runs that failed or stopped first", () => {
    expect(resolveTrendMetric("failures", undefined)).toBe("stoppedRunCount");
  });
});

describe("statsTabView of the chosen number", () => {
  test("charts the number that was chosen", () => {
    expect(
      statsTabView("pullRequests", STATS, "costUsdPerMerge").chart.form,
    ).toBe("line");
  });

  test("draws the chosen number of the reviews as a line when it is a cost", () => {
    expect(
      statsTabView("reviews", STATS, "costUsdPerReview").chart.texts.caption,
    ).toBe("区切りごとのレビュー1回あたりの費用");
  });
});

describe("resolveTrendMetric", () => {
  test("keeps a number of the open tab", () => {
    expect(resolveTrendMetric("pullRequests", "costUsdPerMerge")).toBe(
      "costUsdPerMerge",
    );
  });

  test("keeps a number of the reviews on the reviews", () => {
    expect(resolveTrendMetric("reviews", "withMust")).toBe("withMust");
  });

  test("falls back to the first tile for a number of the other tab", () => {
    expect(resolveTrendMetric("reviews", "costUsdPerMerge")).toBe(
      "reviewCount",
    );
  });

  test("falls back to the first tile of the pull requests for a number of the reviews", () => {
    expect(resolveTrendMetric("pullRequests", "withMust")).toBe(
      "mergedUntouched",
    );
  });

  test("uses the first tile when nothing is chosen", () => {
    expect(resolveTrendMetric("pullRequests", undefined)).toBe(
      "mergedUntouched",
    );
  });
});
