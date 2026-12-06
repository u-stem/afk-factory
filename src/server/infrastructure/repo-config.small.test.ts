import { describe, expect, test } from "bun:test";

import { parseRepoConfig } from "@/server/infrastructure/repo-config";

describe("parseRepoConfig", () => {
  test("reads a complete config", () => {
    const text = JSON.stringify({
      setup: ["bun install --frozen-lockfile"],
      checks: [{ name: "test", run: "bun test" }],
      prTemplate: ".github/pull_request_template.md",
      protectedPaths: ["infra/**"],
    });

    expect(parseRepoConfig(text)).toEqual({
      kind: "present",
      config: {
        setup: ["bun install --frozen-lockfile"],
        checks: [{ name: "test", run: "bun test" }],
        prTemplate: ".github/pull_request_template.md",
        protectedPaths: ["infra/**"],
      },
    });
  });

  test("fills in the defaults for what the file leaves out", () => {
    const text = JSON.stringify({
      checks: [{ name: "test", run: "bun test" }],
    });

    expect(parseRepoConfig(text)).toEqual({
      kind: "present",
      config: {
        setup: [],
        checks: [{ name: "test", run: "bun test" }],
        prTemplate: null,
        protectedPaths: [],
      },
    });
  });

  test("tells that the file is missing", () => {
    expect(parseRepoConfig(undefined)).toEqual({ kind: "missing" });
  });

  test.each([
    ["truncated JSON", "{ checks: "],
    ["empty text", ""],
  ])("reports a JSON issue (%s)", (_case, text) => {
    expect(parseRepoConfig(text)).toEqual({
      kind: "invalid",
      issues: [{ kind: "json" }],
    });
  });

  test.each([
    ["checks is empty", { checks: [] }, "checks"],
    ["checks is missing", { setup: ["true"] }, "checks"],
    ["a check has no run", { checks: [{ name: "test" }] }, "checks.0.run"],
    ["a check has no name", { checks: [{ run: "bun test" }] }, "checks.0.name"],
    [
      "a check has an empty run",
      { checks: [{ name: "test", run: "" }] },
      "checks.0.run",
    ],
    [
      "a setup command is not a string",
      { setup: [1], checks: [{ name: "t", run: "true" }] },
      "setup.0",
    ],
    [
      "a protected path is empty",
      { checks: [{ name: "t", run: "true" }], protectedPaths: [""] },
      "protectedPaths.0",
    ],
    ["not an object", [], ""],
  ])("reports where the shape is wrong (%s)", (_case, value, path) => {
    expect(parseRepoConfig(JSON.stringify(value))).toEqual({
      kind: "invalid",
      issues: [{ kind: "shape", path }],
    });
  });

  test("keeps the first 5 issues in the order they were found", () => {
    const text = JSON.stringify({
      setup: [1, 2, 3, 4, 5, 6],
      checks: [{ name: "t", run: "true" }],
    });

    expect(parseRepoConfig(text)).toEqual({
      kind: "invalid",
      issues: [
        { kind: "shape", path: "setup.0" },
        { kind: "shape", path: "setup.1" },
        { kind: "shape", path: "setup.2" },
        { kind: "shape", path: "setup.3" },
        { kind: "shape", path: "setup.4" },
      ],
    });
  });

  test("reports each wrong place of one config", () => {
    const text = JSON.stringify({ checks: [{ name: "", run: "" }] });

    expect(parseRepoConfig(text)).toEqual({
      kind: "invalid",
      issues: [
        { kind: "shape", path: "checks.0.name" },
        { kind: "shape", path: "checks.0.run" },
      ],
    });
  });

  test("never carries the values the repository wrote", () => {
    const text = JSON.stringify({ checks: [{ name: "secret-name", run: 1 }] });

    expect(JSON.stringify(parseRepoConfig(text))).not.toContain("secret-name");
  });
});
