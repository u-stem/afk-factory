import { describe, expect, test } from "bun:test";
import { ACCENT_IDS } from "@/client/lib/accent";
import { buildScenarios, parseFilters, scenarioName } from "./scenarios";

describe("buildScenarios", () => {
  test("takes 26 shots by default", () => {
    expect(buildScenarios({}).length).toBe(26);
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

  test("keeps only the requested path", () => {
    expect(
      new Set(buildScenarios({ path: "/nope" }).map((s) => s.path)),
    ).toEqual(new Set(["/nope"]));
  });

  test("skips the accent sweep when the settings page is filtered out", () => {
    expect(buildScenarios({ path: "/" }).length).toBe(4);
  });

  test("keeps only the requested theme", () => {
    expect(
      new Set(buildScenarios({ theme: "light" }).map((s) => s.theme)),
    ).toEqual(new Set(["light"]));
  });

  test("shoots every page in the requested accent", () => {
    expect(buildScenarios({ accent: "yellow" }).length).toBe(12);
  });

  test("uses the requested width for the accent sweep too", () => {
    expect(new Set(buildScenarios({ width: 768 }).map((s) => s.width))).toEqual(
      new Set([768]),
    );
  });
});

describe("scenarioName", () => {
  test("names the top page home", () => {
    expect(
      scenarioName({ path: "/", theme: "dark", accent: "blue", width: 390 }),
    ).toBe("home-dark-blue-390");
  });

  test("names other pages by their path", () => {
    expect(
      scenarioName({
        path: "/settings",
        theme: "light",
        accent: "green",
        width: 1280,
      }),
    ).toBe("settings-light-green-1280");
  });
});

describe("parseFilters", () => {
  test("reads the width as a number", () => {
    expect(parseFilters({ width: "390" }).width).toBe(390);
  });

  test("leaves unset options out", () => {
    expect(parseFilters({})).toEqual({});
  });

  test("rejects an unknown accent", () => {
    expect(() => parseFilters({ accent: "indigo" })).toThrow("Invalid options");
  });

  test("rejects an unknown path", () => {
    expect(() => parseFilters({ path: "/admin" })).toThrow("Invalid options");
  });

  test("rejects a width that is not a number", () => {
    expect(() => parseFilters({ width: "wide" })).toThrow("Invalid options");
  });

  test("rejects a width narrower than a phone", () => {
    expect(() => parseFilters({ width: "100" })).toThrow("Invalid options");
  });
});
