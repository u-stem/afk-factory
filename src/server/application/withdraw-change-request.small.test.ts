import { describe, expect, test } from "bun:test";

import { createWithdrawChangeRequest } from "@/server/application/withdraw-change-request";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-05T09:00:00.000Z");

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 12,
  title: "Add search",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
  status: "in_review",
  createdAt: NOW,
  updatedAt: NOW,
  position: 0,
  effectiveProductId: null,
};

type Withdrawn = { workItemId: string; at: Date };

/** exists が false ならタスクがない。withdrawn が false なら、取り下げる依頼がない。 */
function setup(exists = true, withdraws = true) {
  const withdrawn: Withdrawn[] = [];
  const withdraw = createWithdrawChangeRequest({
    workItems: { findById: () => (exists ? ITEM : undefined) },
    changeRequests: {
      withdrawQueued: (workItemId, at) => {
        withdrawn.push({ workItemId, at });
        return withdraws;
      },
    },
    clock: { now: () => NOW },
  });
  return { withdraw, withdrawn };
}

describe("createWithdrawChangeRequest", () => {
  test("returns ok when it withdrew the request", () => {
    expect(setup().withdraw("item-1")).toEqual({ ok: true });
  });

  test("withdraws the request of the item at the current time", () => {
    const { withdraw, withdrawn } = setup();

    withdraw("item-1");

    expect(withdrawn).toEqual([{ workItemId: "item-1", at: NOW }]);
  });

  test("returns not_found when the item does not exist", () => {
    expect(setup(false).withdraw("item-1")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("writes nothing when the item does not exist", () => {
    const { withdraw, withdrawn } = setup(false);

    withdraw("item-1");

    expect(withdrawn).toEqual([]);
  });

  test("returns not_withdrawable when there is no queued request", () => {
    expect(setup(true, false).withdraw("item-1")).toEqual({
      ok: false,
      reason: "not_withdrawable",
    });
  });
});
