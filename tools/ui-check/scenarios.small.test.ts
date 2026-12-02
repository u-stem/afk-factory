import { describe, expect, test } from "bun:test";

import { ACCENT_IDS } from "@/client/lib/accent";

import {
  buildScenarios,
  DETAIL_PATH,
  parseFilters,
  resolvePath,
  scenarioName,
} from "./scenarios";

describe("buildScenarios", () => {
  test("takes 34 shots by default", () => {
    expect(buildScenarios({}).length).toBe(34);
  });

  test("never takes the same shot twice", () => {
    const names = buildScenarios({}).map(scenarioName);
    expect(new Set(names).size).toBe(names.length);
  });

  test("shows every accent on the settings page", () => {
    const accents = buildScenarios({})
      .filter(
        (s) => s.path === "/settings" && s.theme === "dark" && s.width === 1280,
      )
      .map((s) => s.accent);
    expect([...accents].sort()).toEqual([...ACCENT_IDS].sort());
  });

  test("shoots the empty list before anything is seeded", () => {
    const data = buildScenarios({}).map((s) => s.data);
    expect(data.lastIndexOf("empty")).toBeLessThan(data.indexOf("seeded"));
  });

  test("shoots the empty list only on the list page", () => {
    const paths = buildScenarios({})
      .filter((s) => s.data === "empty")
      .map((s) => s.path);
    expect(new Set(paths)).toEqual(new Set(["/"]));
  });

  test("keeps only the requested path", () => {
    expect(
      new Set(buildScenarios({ path: "/nope" }).map((s) => s.path)),
    ).toEqual(new Set(["/nope"]));
  });

  test("skips the accent sweep when the settings page is filtered out", () => {
    expect(buildScenarios({ path: "/" }).length).toBe(8);
  });

  test("keeps only the requested theme", () => {
    expect(
      new Set(buildScenarios({ theme: "light" }).map((s) => s.theme)),
    ).toEqual(new Set(["light"]));
  });

  test("shoots every page in the requested accent", () => {
    expect(buildScenarios({ accent: "yellow" }).length).toBe(20);
  });

  test("uses the requested width for the accent sweep too", () => {
    expect(new Set(buildScenarios({ width: 768 }).map((s) => s.width))).toEqual(
      new Set([768]),
    );
  });
});

describe("resolvePath", () => {
  test("opens the seeded item on the detail page", () => {
    expect(resolvePath(DETAIL_PATH, "0190-abc")).toBe("/items/0190-abc");
  });

  test("keeps other paths", () => {
    expect(resolvePath("/settings", "0190-abc")).toBe("/settings");
  });
});

describe("scenarioName", () => {
  test("names the list page items", () => {
    expect(
      scenarioName({
        path: "/",
        theme: "dark",
        accent: "blue",
        width: 390,
        data: "seeded",
      }),
    ).toBe("items-dark-blue-390");
  });

  test("names the list before seeding items-empty", () => {
    expect(
      scenarioName({
        path: "/",
        theme: "light",
        accent: "blue",
        width: 1280,
        data: "empty",
      }),
    ).toBe("items-empty-light-blue-1280");
  });

  test("names other pages by their path", () => {
    expect(
      scenarioName({
        path: "/settings",
        theme: "light",
        accent: "green",
        width: 1280,
        data: "seeded",
      }),
    ).toBe("settings-light-green-1280");
  });

  test("drops the colon of the placeholder", () => {
    expect(
      scenarioName({
        path: DETAIL_PATH,
        theme: "light",
        accent: "blue",
        width: 1280,
        data: "seeded",
      }),
    ).toBe("items-id-light-blue-1280");
  });
});

describe("parseFilters", () => {
  test("reads the width as a number", () => {
    expect(parseFilters({ width: "390" }).width).toBe(390);
  });

  test("accepts the detail page by its placeholder", () => {
    expect(parseFilters({ path: DETAIL_PATH }).path).toBe(DETAIL_PATH);
  });

  test("leaves unset options out", () => {
    expect(parseFilters({})).toEqual({});
  });

  test.each([
    ["unknown accent", { accent: "indigo" }],
    ["unknown path", { path: "/admin" }],
    ["width that is not a number", { width: "wide" }],
    ["width narrower than a phone", { width: "100" }],
  ])("rejects an invalid option (%s)", (_case, options) => {
    expect(() => parseFilters(options)).toThrow("Invalid options");
  });
});
