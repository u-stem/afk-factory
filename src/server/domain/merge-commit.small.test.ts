import { describe, expect, test } from "bun:test";

import {
  isSafeBranchName,
  parseMergeIdentity,
} from "@/server/domain/merge-commit";

describe("isSafeBranchName", () => {
  test.each(["trunk", "afk/12-fix-title", "release-1.2", "a"])(
    "accepts %s",
    (name) => {
      expect(isSafeBranchName(name)).toBe(true);
    },
  );

  test.each([
    ["an empty name", ""],
    ["a name that starts like an option", "-x"],
    ["a name with a space", "a b"],
    ["a name with a quote", "a'b"],
    ["a name with a newline", "a\nb"],
    ["a name with a ref expression", "a^{tree}"],
  ])("refuses %s", (_case, name) => {
    expect(isSafeBranchName(name)).toBe(false);
  });
});

describe("parseMergeIdentity", () => {
  test("trims the name and the email address", () => {
    expect(parseMergeIdentity("  Reviewer ", " r@example.com\n")).toEqual({
      name: "Reviewer",
      email: "r@example.com",
    });
  });

  test("accepts a name that is not ASCII", () => {
    expect(parseMergeIdentity("山田 太郎", "taro@example.com")?.name).toBe(
      "山田 太郎",
    );
  });

  test("accepts a name that has punctuation next to letters", () => {
    expect(parseMergeIdentity("J. R. R.", "j@example.com")?.name).toBe(
      "J. R. R.",
    );
  });

  test("accepts the no-reply address of GitHub", () => {
    expect(
      parseMergeIdentity("A", "12345+name@users.noreply.github.com")?.email,
    ).toBe("12345+name@users.noreply.github.com");
  });

  test.each([
    ["an empty name", "", "r@example.com"],
    ["a blank name", "  ", "r@example.com"],
    ["an empty email address", "R", ""],
    ["a name with a newline", "R\nSecret", "r@example.com"],
    ["a name with an angle bracket", "R <x>", "r@example.com"],
    ["a name with a control character", "R\u0007", "r@example.com"],
    ["a name that is too long", "R".repeat(101), "r@example.com"],
    ["a name with a bidi override", "R\u202Ex", "r@example.com"],
    ["a name with a bidi isolate", "R\u2066x", "r@example.com"],
    ["a name with a zero-width space", "R\u200Bx", "r@example.com"],
    ["a name with a zero-width joiner", "R\u200Dx", "r@example.com"],
    ["a name with a byte order mark", "R\uFEFFx", "r@example.com"],
    ["a name with a line separator", "R\u2028x", "r@example.com"],
    ["a name with a paragraph separator", "R\u2029x", "r@example.com"],
    ["a name that is only a bidi override", "\u202E", "r@example.com"],
    ["a name that is only commas", ",,", "r@example.com"],
    ["a name that is only a colon and a semicolon", ":;", "r@example.com"],
    ["a name that is only quotes", `"'`, "r@example.com"],
    ["a name that is only a backslash", "\\", "r@example.com"],
    ["a name that is only a dot", ".", "r@example.com"],
    ["a name that is only punctuation and spaces", ". , ;", "r@example.com"],
    ["an email address with a bidi override", "R", "r\u202E@example.com"],
    ["an email address with a zero-width space", "R", "r\u200B@example.com"],
    ["an email address with a line separator", "R", "r\u2028@example.com"],
    ["an email address without an at sign", "R", "r.example.com"],
    ["an email address with a space", "R", "r x@example.com"],
    ["an email address with an angle bracket", "R", "r@example.com>"],
    ["an email address that is too long", "R", `${"a".repeat(250)}@b.cc`],
  ])("refuses %s", (_case, name, email) => {
    expect(parseMergeIdentity(name, email)).toBeUndefined();
  });
});
