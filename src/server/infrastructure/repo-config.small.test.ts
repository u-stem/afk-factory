import { describe, expect, test } from "bun:test";

import {
  parseRepoConfig,
  shapeIssues,
} from "@/server/infrastructure/repo-config";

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

  test.each([
    ["setup", "setup", []],
    ["prTemplate", "prTemplate", null],
    ["protectedPaths", "protectedPaths", []],
  ] as const)("defaults %s", (_case, key, expected) => {
    const text = JSON.stringify({
      checks: [{ name: "test", run: "bun test" }],
    });

    const read = parseRepoConfig(text);

    expect(read.kind === "present" ? read.config[key] : undefined).toEqual(
      expected,
    );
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

  test("keeps at most 5 issues", () => {
    const text = JSON.stringify({
      setup: [1, 2, 3, 4, 5, 6],
      checks: [{ name: "t", run: "true" }],
    });

    const read = parseRepoConfig(text);

    expect(read.kind === "invalid" ? read.issues.length : undefined).toBe(5);
  });

  test("keeps the first issues in the order they were found", () => {
    const text = JSON.stringify({
      setup: [1, 2, 3, 4, 5, 6],
      checks: [{ name: "t", run: "true" }],
    });

    const read = parseRepoConfig(text);

    expect(read.kind === "invalid" ? read.issues.at(-1) : undefined).toEqual({
      kind: "shape",
      path: "setup.4",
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

describe("shapeIssues", () => {
  // 今の形では、zod は同じ場所に2件の誤りを出さない。形を足したときのために、まとめ方を直に確かめる。
  test("merges issues that share a path", () => {
    const issues = [
      { path: ["checks", 0, "run"] },
      { path: ["checks", 0, "run"] },
    ];

    expect(shapeIssues(issues)).toEqual([
      { kind: "shape", path: "checks.0.run" },
    ]);
  });

  test("keeps the order the issues came in", () => {
    const issues = [
      { path: ["setup", 0] },
      { path: ["checks"] },
      { path: ["setup", 0] },
    ];

    expect(shapeIssues(issues).map((issue) => issue.path)).toEqual([
      "setup.0",
      "checks",
    ]);
  });

  test("counts the limit after merging", () => {
    const issues = Array.from({ length: 12 }, (_, index) => ({
      path: ["setup", Math.floor(index / 2)],
    }));

    expect(shapeIssues(issues)).toHaveLength(5);
  });
});
