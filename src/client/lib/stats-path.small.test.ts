import { describe, expect, test } from "bun:test";

import {
  isStatsPath,
  STATS_TAB_PATHS,
  staysOnStats,
} from "@/client/lib/stats-path";

describe("STATS_TAB_PATHS", () => {
  test("gives each tab its own path under /stats", () => {
    expect(STATS_TAB_PATHS).toEqual({
      pullRequests: "/stats/pull-requests",
      reviews: "/stats/reviews",
      changes: "/stats/changes",
      models: "/stats/models",
      audits: "/stats/audits",
      failures: "/stats/failures",
    });
  });
});

describe("isStatsPath", () => {
  test.each([
    "/stats",
    "/stats/",
    "/stats/pull-requests",
    "/stats/pull-requests/",
    "/stats/reviews",
    "/stats/reviews/",
    "/stats/changes",
    "/stats/changes/",
    "/stats/models",
    "/stats/models/",
    "/stats/audits",
    "/stats/audits/",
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
    expect(staysOnStats("/stats/reviews", "/stats/reviews")).toBe(true);
  });

  test("stays while moving between the two tabs", () => {
    expect(staysOnStats("/stats/reviews", "/stats/pull-requests")).toBe(true);
  });

  test("stays while moving to the changes", () => {
    expect(staysOnStats("/stats/reviews", "/stats/changes")).toBe(true);
  });

  test("stays while moving to the models", () => {
    expect(staysOnStats("/stats/reviews", "/stats/models")).toBe(true);
  });

  test("moves when the open screen is not a stats screen", () => {
    expect(staysOnStats("/auto", "/auto")).toBe(false);
  });

  test("moves when waiting to leave the stats for another screen", () => {
    expect(staysOnStats("/stats/reviews", "/settings")).toBe(false);
  });

  test("moves before the first screen has loaded", () => {
    expect(staysOnStats(undefined, "/stats/reviews")).toBe(false);
  });
});
