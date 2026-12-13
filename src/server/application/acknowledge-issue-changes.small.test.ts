import { describe, expect, test } from "bun:test";

import { createAcknowledgeIssueChanges } from "@/server/application/acknowledge-issue-changes";
import type { IssueIntakeStore } from "@/server/application/ports/issue-intake-store";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-10T09:00:00.000Z");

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

function setup(found: boolean) {
  const acknowledged: string[] = [];
  const workItems: Pick<WorkItemRepository, "findById"> = {
    findById: () => (found ? ITEM : undefined),
  };
  const issues: Pick<IssueIntakeStore, "acknowledgeChanges"> = {
    acknowledgeChanges: (id) => {
      acknowledged.push(id);
    },
  };
  return {
    acknowledged,
    acknowledge: createAcknowledgeIssueChanges({ workItems, issues }),
  };
}

describe("createAcknowledgeIssueChanges", () => {
  test("acknowledges the changes of the work item", () => {
    const { acknowledge, acknowledged } = setup(true);

    acknowledge("item-1");

    expect(acknowledged).toEqual(["item-1"]);
  });

  test("returns ok", () => {
    const { acknowledge } = setup(true);

    expect(acknowledge("item-1")).toEqual({ ok: true });
  });

  test("returns not_found for a work item that is not there", () => {
    const { acknowledge } = setup(false);

    expect(acknowledge("item-1")).toEqual({ ok: false, reason: "not_found" });
  });

  test("acknowledges nothing for a work item that is not there", () => {
    const { acknowledge, acknowledged } = setup(false);

    acknowledge("item-1");

    expect(acknowledged).toEqual([]);
  });
});
