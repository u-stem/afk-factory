import { describe, expect, test } from "bun:test";

import { createAcknowledgeIssueChanges } from "@/server/application/acknowledge-issue-changes";
import type {
  AcknowledgeOutcome,
  IssueIntakeStore,
} from "@/server/application/ports/issue-intake-store";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-10T09:00:00.000Z");
const SEEN = new Date("2026-12-10T10:00:00.000Z");

const ITEM: WorkItem = {
  id: "item-1",
  source: "github_issue",
  number: 1,
  title: "Add search",
  kind: "feature",
  description: "",
  productId: null,
  effectiveProductId: null,
  repository: null,
  position: 0,
  status: "todo",
  createdAt: NOW,
  updatedAt: NOW,
};

function setup(found: boolean, outcome: AcknowledgeOutcome = "cleared") {
  const acknowledged: [string, Date][] = [];
  let rounds = 0;
  const workItems: Pick<WorkItemRepository, "findById"> = {
    findById: () => (found ? ITEM : undefined),
  };
  const issues: Pick<IssueIntakeStore, "acknowledgeChanges"> = {
    acknowledgeChanges: (id, seenAt) => {
      acknowledged.push([id, seenAt]);
      return outcome;
    },
  };
  return {
    acknowledged,
    rounds: () => rounds,
    acknowledge: createAcknowledgeIssueChanges({
      workItems,
      issues,
      requestRound: () => {
        rounds += 1;
      },
    }),
  };
}

describe("createAcknowledgeIssueChanges", () => {
  test("acknowledges the changes that the caller saw", () => {
    const { acknowledge, acknowledged } = setup(true);

    acknowledge("item-1", { seenAt: SEEN });

    expect(acknowledged).toEqual([["item-1", SEEN]]);
  });

  test("returns ok", () => {
    const { acknowledge } = setup(true);

    expect(acknowledge("item-1", { seenAt: SEEN })).toEqual({ ok: true });
  });

  test("does not ask for a round when it cleared the changes", () => {
    const { acknowledge, rounds } = setup(true, "cleared");

    acknowledge("item-1", { seenAt: SEEN });

    expect(rounds()).toBe(0);
  });

  test("does not ask for a round when there was nothing to acknowledge", () => {
    const { acknowledge, rounds } = setup(true, "nothing");

    acknowledge("item-1", { seenAt: SEEN });

    expect(rounds()).toBe(0);
  });

  test("asks for a round when the changes that the caller did not see were kept", () => {
    const { acknowledge, rounds } = setup(true, "kept");

    acknowledge("item-1", { seenAt: SEEN });

    expect(rounds()).toBe(1);
  });

  test("returns ok also when the changes that the caller did not see were kept", () => {
    const { acknowledge } = setup(true, "kept");

    expect(acknowledge("item-1", { seenAt: SEEN })).toEqual({ ok: true });
  });

  test("returns not_found for a work item that is not there", () => {
    const { acknowledge } = setup(false);

    expect(acknowledge("item-1", { seenAt: SEEN })).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("acknowledges nothing for a work item that is not there", () => {
    const { acknowledge, acknowledged } = setup(false);

    acknowledge("item-1", { seenAt: SEEN });

    expect(acknowledged).toEqual([]);
  });
});
