import { describe, expect, test } from "bun:test";

import { createDeleteScheduledCheck } from "@/server/application/delete-scheduled-check";

describe("createDeleteScheduledCheck", () => {
  test("removes the setting of the product", () => {
    const calls: unknown[] = [];
    const remove = createDeleteScheduledCheck({
      store: {
        remove: (...call) => {
          calls.push(call);
          return true;
        },
      },
    });

    expect(remove("p1", "c1")).toEqual({ ok: true });
    expect(calls).toEqual([["p1", "c1"]]);
  });

  test("does not find a setting that is not there", () => {
    const remove = createDeleteScheduledCheck({
      store: { remove: () => false },
    });

    expect(remove("p1", "c1")).toEqual({ ok: false, reason: "not_found" });
  });
});
