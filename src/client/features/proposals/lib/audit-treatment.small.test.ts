import { describe, expect, test } from "bun:test";

import {
  mayOverwriteWithLoaded,
  settleSave,
  undoDismissTarget,
} from "@/client/features/proposals/lib/audit-treatment";

describe("settleSave", () => {
  test("reloads after a save that worked", () => {
    expect(settleSave(true, true)).toBe("reload");
  });

  test("reloads after a save that worked even when a later one was chosen", () => {
    expect(settleSave(true, false)).toBe("reload");
  });

  test("reverts the view when the last choice failed", () => {
    expect(settleSave(false, true)).toBe("revert");
  });

  test("ignores the failure of a choice that a later one replaced", () => {
    expect(settleSave(false, false)).toBe("ignore");
  });
});

describe("undoDismissTarget", () => {
  test("goes back to the treatment before while the proposal is still dismissed", () => {
    expect(undoDismissTarget("dismissed", "open")).toBe("open");
  });

  test("goes back to an accepted treatment too", () => {
    expect(undoDismissTarget("dismissed", "accepted")).toBe("accepted");
  });

  test.each(["open", "accepted"] as const)(
    "does nothing when the proposal was chosen again as %s",
    (current) => {
      expect(undoDismissTarget(current, "open")).toBeUndefined();
    },
  );

  test("does nothing when nothing is known about the proposal", () => {
    expect(undoDismissTarget(undefined, "open")).toBeUndefined();
  });
});

describe("mayOverwriteWithLoaded", () => {
  test("lets the loaded value in when no save is under way", () => {
    expect(mayOverwriteWithLoaded(0)).toBe(true);
  });

  test("keeps the view while a save is under way", () => {
    expect(mayOverwriteWithLoaded(1)).toBe(false);
  });
});
