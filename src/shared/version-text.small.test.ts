import { describe, expect, test } from "bun:test";

import { serverVersionLabel, shortCommit } from "@/shared/version-text";

const COMMIT = "cb88c214e5d7a3b0f1c2d3e4f5a6b7c8d9e0f1a2";

describe("shortCommit", () => {
  test("keeps the first seven digits", () => {
    expect(shortCommit(COMMIT)).toBe("cb88c21");
  });
});

describe("serverVersionLabel", () => {
  test("joins the tag and the short commit", () => {
    expect(serverVersionLabel({ tag: "v0.2.0", commit: COMMIT })).toBe(
      "v0.2.0 · cb88c21",
    );
  });

  test("shows the commit alone when there is no tag", () => {
    expect(serverVersionLabel({ tag: null, commit: COMMIT })).toBe("cb88c21");
  });

  test("shows the tag alone when there is no commit", () => {
    expect(serverVersionLabel({ tag: "v0.2.0", commit: null })).toBe("v0.2.0");
  });

  test("returns null when neither is known", () => {
    expect(serverVersionLabel({ tag: null, commit: null })).toBeNull();
  });
});
