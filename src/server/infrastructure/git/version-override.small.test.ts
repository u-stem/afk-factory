import { describe, expect, test } from "bun:test";

import {
  InvalidVersionOverrideError,
  resolveVersionOverride,
  VERSION_OVERRIDE_VARIABLE,
} from "@/server/infrastructure/git/version-override";

const COMMIT = "cb88c214e5d7a3b0f1c2d3e4f5a6b7c8d9e0f1a2";

function envOf(value: string | undefined) {
  return { [VERSION_OVERRIDE_VARIABLE]: value };
}

describe("resolveVersionOverride", () => {
  test("returns undefined when the variable is not set", () => {
    expect(resolveVersionOverride({})).toBeUndefined();
  });

  test("returns undefined for an empty value", () => {
    expect(resolveVersionOverride(envOf(""))).toBeUndefined();
  });

  test("reads a tag and a commit", () => {
    expect(resolveVersionOverride(envOf(`v0.2.0@${COMMIT}`))).toEqual({
      tag: "v0.2.0",
      commit: COMMIT,
    });
  });

  test("reads a commit without a tag", () => {
    expect(resolveVersionOverride(envOf(`@${COMMIT}`))).toEqual({
      tag: null,
      commit: COMMIT,
    });
  });

  test("reads a tag without a commit", () => {
    expect(resolveVersionOverride(envOf("v0.2.0@"))).toEqual({
      tag: "v0.2.0",
      commit: null,
    });
  });

  test("reads an empty tag and an empty commit as none", () => {
    expect(resolveVersionOverride(envOf("@"))).toEqual({
      tag: null,
      commit: null,
    });
  });

  test.each([
    ["no separator", "v0.2.0"],
    ["a tag that is not a release tag", `v297@${COMMIT}`],
    ["a short commit", "v0.2.0@cb88c21"],
    ["an upper case commit", `v0.2.0@${COMMIT.toUpperCase()}`],
    ["a second separator", `v0.2.0@${COMMIT}@x`],
  ])("rejects %s", (_name, value) => {
    expect(() => resolveVersionOverride(envOf(value))).toThrow(
      InvalidVersionOverrideError,
    );
  });

  test("names the variable in the message", () => {
    expect(() => resolveVersionOverride(envOf("v0.2.0"))).toThrow(
      VERSION_OVERRIDE_VARIABLE,
    );
  });
});
