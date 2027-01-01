import { describe, expect, test } from "bun:test";

import {
  belongsToStats,
  isStatsPath,
  STATS_QUALITY_SCREEN,
  STATS_TAB_PATHS,
  staysOnStats,
} from "@/client/lib/stats-path";

describe("STATS_TAB_PATHS", () => {
  test("gives each tab its own path under /stats", () => {
    expect(STATS_TAB_PATHS).toEqual({
      overview: "/stats/overview",
      quality: "/stats/quality",
      costs: "/stats/costs",
      failures: "/stats/failures",
    });
  });
});

describe("STATS_QUALITY_SCREEN", () => {
  test("names the statistics and leads to the tab with the proposals", () => {
    expect(STATS_QUALITY_SCREEN).toEqual({
      title: "統計",
      href: "/stats/quality",
    });
  });
});

describe("belongsToStats", () => {
  test.each(["/stats", "/stats/quality", "/proposals", "/proposals/3"])(
    "counts %s as a screen of the stats",
    (pathname) => {
      expect(belongsToStats(pathname)).toBe(true);
    },
  );

  test.each(["/", "/menu", "/scheduled-checks", "/statsx", ""])(
    "leaves %p out of the stats",
    (pathname) => {
      expect(belongsToStats(pathname)).toBe(false);
    },
  );
});

describe("isStatsPath", () => {
  test.each([
    "/stats",
    "/stats/",
    "/stats/overview",
    "/stats/overview/",
    "/stats/quality",
    "/stats/quality/",
    "/stats/costs",
    "/stats/costs/",
    "/stats/failures",
    "/stats/failures/",
  ])("is a screen of the stats (%s)", (pathname) => {
    expect(isStatsPath(pathname)).toBe(true);
  });

  test.each([
    "/",
    "/auto",
    "/settings",
    "/statsx",
    "/stats/other",
    "/products/0190-product/stats",
    "/items/0190-item/reviews",
  ])("is not a screen of the stats (%s)", (pathname) => {
    expect(isStatsPath(pathname)).toBe(false);
  });
});

describe("staysOnStats", () => {
  test("stays when both the open screen and the target are stats", () => {
    expect(staysOnStats("/stats/quality", "/stats/quality")).toBe(true);
  });

  test("stays while moving between two tabs", () => {
    expect(staysOnStats("/stats/quality", "/stats/overview")).toBe(true);
  });

  test("moves when the open screen is not a stats screen", () => {
    expect(staysOnStats("/auto", "/auto")).toBe(false);
  });

  test("moves when waiting to leave the stats for another screen", () => {
    expect(staysOnStats("/stats/quality", "/settings")).toBe(false);
  });

  test("moves before the first screen has loaded", () => {
    expect(staysOnStats(undefined, "/stats/quality")).toBe(false);
  });
});
