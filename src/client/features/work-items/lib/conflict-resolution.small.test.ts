import { describe, expect, test } from "bun:test";

import { conflictResolutionFailureOf } from "@/client/features/work-items/lib/conflict-resolution";

describe("conflictResolutionFailureOf", () => {
  test("reloads and says the pull request does not conflict when the mark is gone", () => {
    expect(
      conflictResolutionFailureOf({
        ok: false,
        reason: "conflict",
        conflict: "not_conflicting",
      }),
    ).toEqual({
      reload: true,
      retry: false,
      message: "PR は既定のブランチと衝突していません。",
    });
  });

  test("reloads and says the item cannot take the request when the state moved", () => {
    expect(
      conflictResolutionFailureOf({
        ok: false,
        reason: "conflict",
        conflict: "not_change_requestable",
      }),
    ).toEqual({
      reload: true,
      retry: false,
      message: "このタスクは、今は衝突の解消を依頼できません。",
    });
  });

  test("falls back to that text for a reason it does not know", () => {
    expect(
      conflictResolutionFailureOf({
        ok: false,
        reason: "conflict",
        conflict: undefined,
      }),
    ).toEqual({
      reload: true,
      retry: false,
      message: "このタスクは、今は衝突の解消を依頼できません。",
    });
  });

  test("reloads and says the item cannot take the request when it is gone", () => {
    expect(
      conflictResolutionFailureOf({ ok: false, reason: "not_found" }),
    ).toEqual({
      reload: true,
      retry: false,
      message: "このタスクは、今は衝突の解消を依頼できません。",
    });
  });

  test.each(["network", "server"] as const)(
    "asks to try again without reloading (%s)",
    (reason) => {
      expect(conflictResolutionFailureOf({ ok: false, reason })).toEqual({
        reload: false,
        retry: true,
        message: "衝突の解消を依頼できませんでした。もう一度試してください。",
      });
    },
  );
});
