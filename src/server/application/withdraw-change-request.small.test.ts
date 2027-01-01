import { describe, expect, test } from "bun:test";

import { createWithdrawChangeRequest } from "@/server/application/withdraw-change-request";
import type {
  ChangeRequest,
  ChangeRequestEntryKind,
} from "@/server/domain/change-request";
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

function queuedWith(
  ...kinds: readonly ChangeRequestEntryKind[]
): ChangeRequest {
  return {
    id: "req-1",
    workItemId: "item-1",
    originRunId: "run-1",
    entries: kinds.map((kind, index) => ({
      id: `entry-${index}`,
      kind,
      github: null,
      body: "Fix it",
      reply: null,
    })),
    requestedAt: NOW,
    runId: null,
    withdrawnAt: null,
  };
}

/** exists が false ならタスクがない。withdrawn が false なら、取り下げる依頼がない。queued は、並んでいる依頼。 */
function setup(exists = true, withdraws = true, queued?: ChangeRequest) {
  const withdrawn: Withdrawn[] = [];
  const withdraw = createWithdrawChangeRequest({
    workItems: { findById: () => (exists ? ITEM : undefined) },
    changeRequests: {
      findQueued: () => queued,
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
    expect(setup().withdraw("item-1", "screen")).toEqual({ ok: true });
  });

  test("withdraws the request of the item at the current time", () => {
    const { withdraw, withdrawn } = setup();

    withdraw("item-1", "screen");

    expect(withdrawn).toEqual([{ workItemId: "item-1", at: NOW }]);
  });

  test("returns not_found when the item does not exist", () => {
    expect(setup(false).withdraw("item-1", "screen")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("writes nothing when the item does not exist", () => {
    const { withdraw, withdrawn } = setup(false);

    withdraw("item-1", "screen");

    expect(withdrawn).toEqual([]);
  });

  test("returns not_withdrawable when there is no queued request", () => {
    expect(setup(true, false).withdraw("item-1", "screen")).toEqual({
      ok: false,
      reason: "not_withdrawable",
    });
  });

  describe("over MCP", () => {
    test("withdraws a request that holds only entries that came over MCP", () => {
      const { withdraw } = setup(
        true,
        true,
        queuedWith("delegated", "delegated_conflict"),
      );

      expect(withdraw("item-1", "mcp")).toEqual({ ok: true });
    });

    test.each<ChangeRequestEntryKind>([
      "screen",
      "conflict",
      "review_comment",
      "auto_conflict",
      "review_finding",
    ])("keeps a request that also holds a %s entry", (kind) => {
      const { withdraw, withdrawn } = setup(
        true,
        true,
        queuedWith("delegated", kind),
      );

      withdraw("item-1", "mcp");

      expect(withdrawn).toEqual([]);
    });

    test("returns not_withdrawable for a request of a person", () => {
      const { withdraw } = setup(true, true, queuedWith("screen"));

      expect(withdraw("item-1", "mcp")).toEqual({
        ok: false,
        reason: "not_withdrawable",
      });
    });

    test("returns not_withdrawable when there is no queued request", () => {
      expect(setup().withdraw("item-1", "mcp")).toEqual({
        ok: false,
        reason: "not_withdrawable",
      });
    });
  });

  test("lets a person withdraw a request that came over MCP", () => {
    const { withdraw } = setup(true, true, queuedWith("delegated"));

    expect(withdraw("item-1", "screen")).toEqual({ ok: true });
  });
});
