import { describe, expect, test } from "bun:test";

import { validateGithubOwnerName } from "@/server/domain/github-owner";

describe("validateGithubOwnerName", () => {
  test("keeps the name as typed without the surrounding spaces", () => {
    const result = validateGithubOwnerName("  Acme-Inc  ");

    expect(result).toEqual({ ok: true, value: "Acme-Inc" });
  });

  test.each([
    ["one letter", "a"],
    ["39 letters", "a".repeat(39)],
    ["a hyphen inside", "acme-inc"],
    ["a digit first", "9lives"],
  ])("accepts a name within the rules (%s)", (_case, input) => {
    const result = validateGithubOwnerName(input);

    expect(result.ok).toBe(true);
  });

  test.each([
    ["empty", ""],
    ["blank", "   "],
  ])("requires a name (%s)", (_case, input) => {
    const result = validateGithubOwnerName(input);

    expect(result).toEqual({
      ok: false,
      errors: [{ field: "name", code: "required" }],
    });
  });

  test.each([
    ["a hyphen first", "-acme"],
    ["40 letters", "a".repeat(40)],
    ["a dot", "ac.me"],
    ["an underscore", "ac_me"],
    ["a slash", "acme/blog"],
    ["a space inside", "ac me"],
    ["a newline inside", "acme\nx"],
    ["a URL", "https://github.com/acme"],
  ])("rejects a name of the wrong format (%s)", (_case, input) => {
    const result = validateGithubOwnerName(input);

    expect(result).toEqual({
      ok: false,
      errors: [{ field: "name", code: "invalid_format" }],
    });
  });
});
