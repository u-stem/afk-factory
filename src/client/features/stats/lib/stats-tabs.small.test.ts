import { describe, expect, test } from "bun:test";

import {
  bucket,
  metrics,
  reviewBucket,
} from "@/client/features/stats/lib/metrics.test-support";
import {
  activeStatsTab,
  STATS_TABS,
  statsPeriodNavigation,
  statsTabLink,
  statsTabView,
} from "@/client/features/stats/lib/stats-tabs";
import {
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
  test("lists the pull requests, the reviews, the changes, the models, then the audits", () => {
    expect(STATS_TABS.map((item) => [item.tab, item.label])).toEqual([
      ["pullRequests", "PR"],
      ["reviews", "レビュー"],
      ["changes", "変更"],
      ["models", "モデル"],
      ["audits", "監査"],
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
      }),
    ).toBe("audits");
  });

  test("is the changes when they are matched", () => {
    expect(
      activeStatsTab({
        reviews: false,
        changes: true,
        models: false,
        audits: false,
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
    expect(statsTabView("pullRequests", STATS).tiles).toEqual(
      pullRequestTiles(STATS.metrics),
    );
  });

  test("shows the details of the pull requests", () => {
    expect(statsTabView("pullRequests", STATS).details).toEqual(
      pullRequestDetails(STATS.metrics),
    );
  });

  test("charts the pull requests", () => {
    expect(
      statsTabView("pullRequests", STATS).chart.bars.map((bar) => bar.total),
    ).toEqual([3, 0]);
  });

  test("names the pull request chart in its legend", () => {
    expect(statsTabView("pullRequests", STATS).chart.texts.accentLegend).toBe(
      "人の手を入れずにマージ",
    );
  });

  test("names the chart after the buckets", () => {
    expect(statsTabView("pullRequests", STATS).chartTitle).toBe("日ごとの推移");
  });
});

describe("statsTabView of the reviews", () => {
  test("shows the tiles of the reviews", () => {
    expect(statsTabView("reviews", STATS).tiles).toEqual(
      reviewTiles(STATS.metrics),
    );
  });

  test("shows the details of the reviews", () => {
    expect(statsTabView("reviews", STATS).details).toEqual(
      reviewDetails(STATS.metrics),
    );
  });

  test("charts the reviews", () => {
    expect(
      statsTabView("reviews", STATS).chart.bars.map((bar) => bar.total),
    ).toEqual([0, 4]);
  });

  test("names the review chart in its legend", () => {
    expect(statsTabView("reviews", STATS).chart.texts.accentLegend).toBe(
      "コードを動かしたレビュー",
    );
  });
});
