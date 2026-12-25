import { describe, expect, test } from "bun:test";

import type { ProductScheduledCheckRow } from "@/client/features/products/api/products-api";
import {
  findScheduledCheck,
  groupScheduledChecks,
  hasNoScheduledChecks,
} from "@/client/features/products/lib/scheduled-check-list";

function row(
  over: Partial<ProductScheduledCheckRow> & { name: string | null },
): ProductScheduledCheckRow {
  return {
    product: { id: "p1", name: "会計" },
    repository: { id: "r1", fullName: "acme/web" },
    state: "ready",
    registration: { run: "bun audit", prompt: "Look into it." },
    setting: {
      id: "c1",
      enabled: true,
      approvedCommand: "bun audit",
      schedule: { cadence: "daily", minuteOfDay: 540 },
      passGhLogin: false,
    },
    progress: null,
    results: [],
    ...over,
  };
}

describe("groupScheduledChecks", () => {
  test("puts what needs the user apart, and keeps the order", () => {
    const changed = row({ name: "changed", state: "command_changed" });
    const invalid = row({ name: "invalid", state: "config_invalid" });
    const ready = row({ name: "ready" });
    const gone = row({ name: "gone", state: "not_in_config" });
    const unread = row({ name: null, state: "config_unread", setting: null });

    expect(
      groupScheduledChecks([ready, changed, unread, gone, invalid]),
    ).toEqual({
      attention: [changed, invalid],
      others: [ready, gone],
      unread: [unread],
    });
  });
});

describe("hasNoScheduledChecks", () => {
  test("says so only when every file could be read", () => {
    const unread = row({ name: null, state: "config_unread" });

    expect([
      hasNoScheduledChecks([], false),
      hasNoScheduledChecks([], true),
      hasNoScheduledChecks([unread], false),
    ]).toEqual([true, false, false]);
  });
});

describe("findScheduledCheck", () => {
  test("tells apart the checks of the same name", () => {
    const web = row({ name: "audit" });
    const api = row({
      name: "audit",
      repository: { id: "r2", fullName: "acme/api" },
    });
    const other = row({
      name: "audit",
      product: { id: "p2", name: "請求" },
      repository: { id: "r3", fullName: "acme/api" },
    });
    const rows = [web, api, other];

    expect(
      findScheduledCheck(rows, {
        productId: "p2",
        repository: "acme/api",
        name: "audit",
      }),
    ).toBe(other);
    expect(
      findScheduledCheck(rows, {
        productId: "p1",
        repository: "acme/api",
        name: "gone",
      }),
    ).toBeUndefined();
  });
});
