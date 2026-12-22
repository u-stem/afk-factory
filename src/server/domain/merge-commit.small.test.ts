import { describe, expect, test } from "bun:test";

import { COMMIT_TRAILER } from "@/server/domain/commit-signature";
import {
  isSafeBranchName,
  mergeIdentityLines,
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
