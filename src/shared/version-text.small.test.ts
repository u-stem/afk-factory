import { describe, expect, test } from "bun:test";

import { serverVersionText, shortCommit } from "@/shared/version-text";

const COMMIT = "cb88c214e5d7a3b0f1c2d3e4f5a6b7c8d9e0f1a2";

describe("shortCommit", () => {
  test("keeps the first seven digits", () => {
    expect(shortCommit(COMMIT)).toBe("cb88c21");
  });
});

describe("serverVersionText", () => {
  test("shows the tag alone when there is one", () => {
    expect(serverVersionText({ tag: "v0.2.0", commit: COMMIT })).toBe("v0.2.0");
  });

  test("shows the short commit when there is no tag", () => {
    expect(serverVersionText({ tag: null, commit: COMMIT })).toBe("cb88c21");
  });

  test("shows the tag when the commit is unknown", () => {
    expect(serverVersionText({ tag: "v0.2.0", commit: null })).toBe("v0.2.0");
  });

  test("returns null when neither is known", () => {
    expect(serverVersionText({ tag: null, commit: null })).toBeNull();
  });
});
