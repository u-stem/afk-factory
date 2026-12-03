import { describe, expect, test } from "bun:test";

import {
  nextWorkItem,
  type StartCandidate,
} from "@/server/domain/next-work-item";

const item = (
  id: string,
  position: number,
  overrides: Partial<StartCandidate> = {},
): StartCandidate => ({
  id,
  position,
  status: "todo",
  repository: "acme/web",
  ...overrides,
});

describe("nextWorkItem", () => {
  test("picks the waiting item highest in the order", () => {
    expect(nextWorkItem([item("b", 2), item("a", 1)], new Set())).toBe("a");
  });

  test.each<[string, StartCandidate]>([
    ["not waiting", item("a", 1, { status: "failed" })],
    ["no repository", item("a", 1, { repository: null })],
  ])("skips an item that cannot start (%s)", (_case, skipped) => {
    expect(nextWorkItem([skipped, item("b", 2)], new Set())).toBe("b");
  });

  test("skips a blocked item", () => {
    expect(nextWorkItem([item("a", 1), item("b", 2)], new Set(["a"]))).toBe(
      "b",
    );
  });

  test("returns undefined when nothing can start", () => {
    expect(
      nextWorkItem([item("a", 1, { status: "done" })], new Set()),
    ).toBeUndefined();
  });
});
