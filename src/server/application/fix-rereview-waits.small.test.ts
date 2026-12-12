import { describe, expect, test } from "bun:test";

import { createFixRereviewWaits } from "@/server/application/fix-rereview-waits";

describe("createFixRereviewWaits", () => {
  test("knows nothing before a reason is recorded", () => {
    expect(createFixRereviewWaits().reasonOf("run-1")).toBeUndefined();
  });

  test("answers the reason that was recorded", () => {
    const waits = createFixRereviewWaits();
    waits.record("run-1", "label_unverified");
    expect(waits.reasonOf("run-1")).toBe("label_unverified");
  });

  test("answers the latest reason when it is recorded again", () => {
    const waits = createFixRereviewWaits();
    waits.record("run-1", "label_unverified");
    waits.record("run-1", "state_unreadable");
    expect(waits.reasonOf("run-1")).toBe("state_unreadable");
  });

  test("forgets the reason when the wait has no reason any more", () => {
    const waits = createFixRereviewWaits();
    waits.record("run-1", "label_unverified");
    waits.record("run-1", null);
    expect(waits.reasonOf("run-1")).toBeUndefined();
  });

  test("forgets the reasons of the runs that are not retained", () => {
    const waits = createFixRereviewWaits();
    waits.record("run-1", "label_unverified");
    waits.record("run-2", "state_unreadable");
    waits.retain(new Set(["run-2"]));
    expect(waits.reasonOf("run-1")).toBeUndefined();
  });

  test("keeps the reasons of the runs that are retained", () => {
    const waits = createFixRereviewWaits();
    waits.record("run-1", "label_unverified");
    waits.record("run-2", "state_unreadable");
    waits.retain(new Set(["run-2"]));
    expect(waits.reasonOf("run-2")).toBe("state_unreadable");
  });
});
