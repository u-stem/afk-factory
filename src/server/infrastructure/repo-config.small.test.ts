import { describe, expect, test } from "bun:test";

import { parseRepoConfig } from "@/server/infrastructure/repo-config";

describe("parseRepoConfig", () => {
  test("reads a complete config", () => {
    const text = JSON.stringify({
      setup: ["bun install --frozen-lockfile"],
      checks: [{ name: "test", run: "bun test" }],
      prTemplate: ".github/pull_request_template.md",
    });

    expect(parseRepoConfig(text)).toEqual({
      setup: ["bun install --frozen-lockfile"],
      checks: [{ name: "test", run: "bun test" }],
      prTemplate: ".github/pull_request_template.md",
    });
  });

  test("defaults setup to no commands", () => {
    const text = JSON.stringify({
      checks: [{ name: "test", run: "bun test" }],
    });

    expect(parseRepoConfig(text)?.setup).toEqual([]);
  });

  test("defaults prTemplate to null", () => {
    const text = JSON.stringify({
      checks: [{ name: "test", run: "bun test" }],
    });

    expect(parseRepoConfig(text)?.prTemplate).toBeNull();
  });

  test.each([
    ["checks is empty", JSON.stringify({ checks: [] })],
    ["checks is missing", JSON.stringify({ setup: ["true"] })],
    ["a check has no run", JSON.stringify({ checks: [{ name: "test" }] })],
    ["a check has no name", JSON.stringify({ checks: [{ run: "bun test" }] })],
    [
      "a check has an empty run",
      JSON.stringify({ checks: [{ name: "test", run: "" }] }),
    ],
    [
      "a setup command is not a string",
      JSON.stringify({ setup: [1], checks: [{ name: "t", run: "true" }] }),
    ],
    ["not JSON", "{ checks: "],
    ["not an object", "[]"],
    ["nothing to read", undefined],
  ])("returns undefined (%s)", (_case, text) => {
    expect(parseRepoConfig(text)).toBeUndefined();
  });
});
