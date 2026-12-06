import { describe, expect, test } from "bun:test";

import { planNotifications } from "@/client/lib/notification-plan";

type Entry = { readonly key: string };

const A: Entry = { key: "a" };
const B: Entry = { key: "b" };

type Input = Parameters<typeof planNotifications<Entry>>[0];

function plan(input: Partial<Input> = {}) {
  return planNotifications<Entry>({
    entries: [],
    handled: [],
    shown: [],
    attentive: false,
    ...input,
  });
}

describe("planNotifications", () => {
  test("shows a new entry while the page is hidden", () => {
    expect(plan({ entries: [A] }).show).toEqual([A]);
  });

  test("marks a shown entry as handled", () => {
    expect(plan({ entries: [A] }).handled).toEqual(["a"]);
  });

  test("does not show a new entry while the page is visible and focused", () => {
    expect(plan({ entries: [A], attentive: true }).show).toEqual([]);
  });

  test("marks an entry as handled when the page is visible and focused", () => {
    expect(plan({ entries: [A], attentive: true }).handled).toEqual(["a"]);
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

  test("closes a shown notification whose entry is gone", () => {
    expect(plan({ entries: [B], shown: ["a", "b"] }).close).toEqual(["a"]);
  });

  test("keeps a shown notification whose entry is still present", () => {
    expect(plan({ entries: [A], shown: ["a"], handled: ["a"] }).close).toEqual(
      [],
    );
  });

  test("closes a shown notification even while the page is visible", () => {
    expect(plan({ entries: [], shown: ["a"], attentive: true }).close).toEqual([
      "a",
    ]);
  });
});
