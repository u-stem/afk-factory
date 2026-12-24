import { describe, expect, test } from "bun:test";

import {
  KEPT_CI_FAILURES,
  planNotifications,
} from "@/client/lib/notification-plan";

type Entry = { readonly key: string };

const A: Entry = { key: "a" };
const B: Entry = { key: "b" };

type Input = Parameters<typeof planNotifications<Entry>>[0];

function plan(input: Partial<Input> = {}) {
  return planNotifications<Entry>({
    entries: [],
    handled: [],
    shown: [],
    looking: false,
    ...input,
  });
}

describe("planNotifications", () => {
  test("shows a new entry while nobody looks at the page", () => {
    expect(plan({ entries: [A] }).show).toEqual([A]);
  });

  test("marks a shown entry as handled", () => {
    expect(plan({ entries: [A] }).handled).toEqual(["a"]);
  });

  test("does not show a new entry while a person looks at the page", () => {
    expect(plan({ entries: [A], looking: true }).show).toEqual([]);
  });

  test("marks an entry as handled when a person looks at the page", () => {
    expect(plan({ entries: [A], looking: true }).handled).toEqual(["a"]);
  });

  test("does not show an entry that is already handled", () => {
    expect(plan({ entries: [A], handled: ["a"] }).show).toEqual([]);
  });

  test("shows only the entries that are new", () => {
    expect(plan({ entries: [A, B], handled: ["a"] }).show).toEqual([B]);
  });

  test("keeps the handled keys that are still present", () => {
    expect(plan({ entries: [A, B], handled: ["a"] }).handled).toEqual([
      "a",
      "b",
    ]);
  });

  test("forgets a handled key whose entry is gone, so that it can notify again", () => {
    expect(plan({ entries: [B], handled: ["a", "b"] }).handled).toEqual(["b"]);
  });

  test("shows an entry again after it went away and came back", () => {
    const gone = plan({ entries: [], handled: ["a"] });

    expect(plan({ entries: [A], handled: gone.handled }).show).toEqual([A]);
  });

  test("does not show a failed CI again after a request ended without a push", () => {
    const failed: Entry = { key: "pull_request_ci_failed:run-1:abc:1" };
    const told = plan({ entries: [failed] });
    const gone = plan({
      entries: [],
      handled: told.handled,
      shown: [failed.key],
    });

    expect(told.show).toEqual([failed]);
    expect(gone.close).toEqual([failed.key]);
    expect(plan({ entries: [failed], handled: gone.handled }).show).toEqual([]);
  });

  test("shows a failed CI that was found anew", () => {
    const again: Entry = { key: "pull_request_ci_failed:run-1:abc:2" };

    expect(
      plan({
        entries: [again],
        handled: ["pull_request_ci_failed:run-1:abc:1"],
      }).show,
    ).toEqual([again]);
  });

  test("forgets the oldest failed CIs beyond the limit", () => {
    const keys = Array.from(
      { length: KEPT_CI_FAILURES + 1 },
      (_, index) => `pull_request_ci_failed:run-${index}:abc:1`,
    );

    expect(plan({ entries: [A], handled: ["a", ...keys] }).handled).toEqual([
      "a",
      ...keys.slice(1),
    ]);
  });

  test("closes a shown notification whose entry is gone", () => {
    expect(plan({ entries: [B], shown: ["a", "b"] }).close).toEqual(["a"]);
  });

  test("keeps a shown notification whose entry is still present", () => {
    expect(plan({ entries: [A], shown: ["a"], handled: ["a"] }).close).toEqual(
      [],
    );
  });

  test("closes a shown notification even while a person looks at the page", () => {
    expect(plan({ entries: [], shown: ["a"], looking: true }).close).toEqual([
      "a",
    ]);
  });
});
