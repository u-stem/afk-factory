import { describe, expect, test } from "bun:test";

import {
  GITHUB_CACHE_MAX_AGE_MS,
  isFreshAnswer,
  type RepositoryCheck,
  reusableCheck,
} from "@/server/domain/github-cache";

const AT = new Date("2026-12-05T09:00:00.000Z");

function later(ms: number): Date {
  return new Date(AT.getTime() + ms);
}

// 使い回す長さそのものは、ここで 10 分と確かめる。ほかの行は、この値を基準にする。
const TEN_MINUTES_MS = GITHUB_CACHE_MAX_AGE_MS;

describe("GITHUB_CACHE_MAX_AGE_MS", () => {
  test("is ten minutes", () => {
    expect(GITHUB_CACHE_MAX_AGE_MS).toBe(10 * 60 * 1000);
  });
});

describe("isFreshAnswer", () => {
  test.each([
    ["just answered", 0, true],
    ["a moment before ten minutes", TEN_MINUTES_MS - 1, true],
    ["exactly ten minutes", TEN_MINUTES_MS, false],
    ["after ten minutes", TEN_MINUTES_MS + 1, false],
  ])("decides whether the answer is fresh (%s)", (_case, ageMs, fresh) => {
    expect(isFreshAnswer(AT, later(ageMs))).toBe(fresh);
  });
});

describe("reusableCheck", () => {
  test.each<[string, RepositoryCheck | null, number, boolean]>([
    ["fresh ok", { result: "ok", checkedAt: AT }, TEN_MINUTES_MS - 1, true],
    ["stale ok", { result: "ok", checkedAt: AT }, TEN_MINUTES_MS, false],
    ["fresh denial", { result: "no_push", checkedAt: AT }, 0, false],
    ["never checked", null, 0, false],
  ])("decides whether to skip GitHub (%s)", (_case, check, ageMs, reused) => {
    expect(reusableCheck(check, later(ageMs))).toBe(reused);
  });
});
