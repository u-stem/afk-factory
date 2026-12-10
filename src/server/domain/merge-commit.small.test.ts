import { describe, expect, test } from "bun:test";

import {
  isSafeBranchName,
  mergeIdentityLines,
  parseMergeIdentity,
} from "@/server/domain/merge-commit";
import { COMMIT_TRAILER } from "@/server/domain/run";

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

describe("mergeIdentityLines", () => {
  const TREE = "tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904";
  const PARENT = "parent 1111111111111111111111111111111111111111";

  function object(...headers: string[]): string {
    return [
      TREE,
      PARENT,
      ...headers,
      "",
      "Merge branch 'trunk' into x",
      "",
      COMMIT_TRAILER,
      "",
    ].join("\n");
  }

  test("returns the name, the local part and the domain of the author", () => {
    const lines = mergeIdentityLines(
      object(
        "author Ann Lee <ann.lee@example.com> 1700000000 +0900",
        "committer Ann Lee <ann.lee@example.com> 1700000000 +0900",
      ),
    );

    expect(lines).toEqual(["Ann Lee", "ann.lee", "example.com"]);
  });

  test("returns the parts of the committer after those of the author", () => {
    const lines = mergeIdentityLines(
      object(
        "author A <a@one.example> 1700000000 +0000",
        "committer B <b@two.example> 1700000000 +0000",
      ),
    );

    expect(lines).toEqual(["A", "a", "one.example", "B", "b", "two.example"]);
  });

  test("splits the email address at the last at sign", () => {
    const lines = mergeIdentityLines(
      object(
        "author A <x@y@example.com> 1700000000 +0000",
        "committer A <x@y@example.com> 1700000000 +0000",
      ),
    );

    expect(lines).toEqual(["A", "x@y", "example.com"]);
  });

  test("keeps the whole email address as the local part without an at sign", () => {
    const lines = mergeIdentityLines(
      object(
        "author A <local> 1700000000 +0000",
        "committer A <local> 1700000000 +0000",
      ),
    );

    expect(lines).toEqual(["A", "local"]);
  });

  test("leaves out a part that is empty", () => {
    const lines = mergeIdentityLines(
      object(
        "author A <@example.com> 1700000000 +0000",
        "committer A <@example.com> 1700000000 +0000",
      ),
    );

    expect(lines).toEqual(["A", "example.com"]);
  });

  test("does not read the name of the co-author line in the message", () => {
    const lines = mergeIdentityLines(
      object(
        "author Ann Lee <ann.lee@example.com> 1700000000 +0900",
        "committer Ann Lee <ann.lee@example.com> 1700000000 +0900",
      ),
    );

    expect(lines).not.toContain("afk-factory");
  });

  test("ignores a header that looks like an author in the message", () => {
    const text = [
      TREE,
      "author A <a@example.com> 1700000000 +0000",
      "committer A <a@example.com> 1700000000 +0000",
      "",
      "author B <b@example.com> 1700000000 +0000",
      "",
    ].join("\n");

    expect(mergeIdentityLines(text)).toEqual(["A", "a", "example.com"]);
  });

  test("reads the headers of an object without a message", () => {
    const text = [
      TREE,
      "author A <a@example.com> 1700000000 +0000",
      "committer A <a@example.com> 1700000000 +0000",
    ].join("\n");

    expect(mergeIdentityLines(text)).toEqual(["A", "a", "example.com"]);
  });

  test.each([
    ["no author", object("committer A <a@example.com> 1700000000 +0000")],
    ["no committer", object("author A <a@example.com> 1700000000 +0000")],
    [
      "two authors",
      object(
        "author A <a@example.com> 1700000000 +0000",
        "author B <b@example.com> 1700000000 +0000",
        "committer A <a@example.com> 1700000000 +0000",
      ),
    ],
    [
      "two committers",
      object(
        "author A <a@example.com> 1700000000 +0000",
        "committer A <a@example.com> 1700000000 +0000",
        "committer B <b@example.com> 1700000000 +0000",
      ),
    ],
    [
      "an author without an email address",
      object(
        "author A 1700000000 +0000",
        "committer A <a@example.com> 1700000000 +0000",
      ),
    ],
    [
      "a committer without a time",
      object(
        "author A <a@example.com> 1700000000 +0000",
        "committer A <a@example.com>",
      ),
    ],
    ["an empty object", ""],
  ])("returns undefined for %s", (_case, text) => {
    expect(mergeIdentityLines(text)).toBeUndefined();
  });
});
