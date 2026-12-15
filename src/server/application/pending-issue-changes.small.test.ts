import { describe, expect, test } from "bun:test";

import {
  listPendingChangeItems,
  pendingIssueChanges,
} from "@/server/application/pending-issue-changes";
import type { IssueChanges } from "@/server/domain/issue-change";
import type { WorkItemStatus } from "@/server/domain/work-item";

const EDITED = new Date("2026-12-09T15:00:00.000Z");
const COMMENTED = new Date("2026-12-09T16:00:00.000Z");

const BOTH: IssueChanges = {
  bodyEditedAt: EDITED,
  newComments: 2,
  latestCommentAt: COMMENTED,
};

const SINCE = new Date("2026-12-09T09:00:00.000Z");

// 保存先が持つ変化に、見張りの起点を添えたもの。
const RECORDED = { ...BOTH, since: SINCE };

describe("pendingIssueChanges", () => {
  test("gives the edit time, the comment count and the latest time", () => {
    expect(pendingIssueChanges("todo", BOTH)).toEqual({
      bodyEditedAt: EDITED,
      newComments: 2,
      latestAt: COMMENTED,
    });
  });

  test("uses the edit time as the latest when there are no comments", () => {
    expect(
      pendingIssueChanges("todo", {
        bodyEditedAt: EDITED,
        newComments: 0,
        latestCommentAt: null,
      })?.latestAt,
    ).toEqual(EDITED);
  });

  test("gives nothing when no change is recorded", () => {
    expect(pendingIssueChanges("todo", null)).toBeNull();
  });

  test("gives nothing for a change that has no time", () => {
    expect(
      pendingIssueChanges("todo", {
        bodyEditedAt: null,
        newComments: 1,
        latestCommentAt: null,
      }),
    ).toBeNull();
  });

  test.each(["done", "canceled", "merge_checking"] as const)(
    "gives nothing for a work item that is %s",
    (status) => {
      expect(pendingIssueChanges(status, BOTH)).toBeNull();
    },
  );

  test.each([
    "todo",
    "on_hold",
    "running",
    "paused",
    "awaiting_input",
    "in_review",
    "reported",
    "failed",
  ] as const)("gives the change for a work item that is %s", (status) => {
    expect(pendingIssueChanges(status, BOTH)).not.toBeNull();
  });
});

describe("listPendingChangeItems", () => {
  const statuses: Readonly<Record<string, WorkItemStatus>> = {
    "item-1": "todo",
    "item-2": "in_review",
    "item-3": "done",
  };
  const statusOf = (id: string) => statuses[id];

  test("lists the work items that have a change, keeping the order", () => {
    const listed = listPendingChangeItems(
      {
        listChanges: () =>
          new Map([
            ["item-2", RECORDED],
            ["item-1", RECORDED],
          ]),
      },
      statusOf,
    );

    expect(listed.map((entry) => entry.workItemId)).toEqual([
      "item-2",
      "item-1",
    ]);
  });

  test("gives the same change as for one work item", () => {
    const listed = listPendingChangeItems(
      { listChanges: () => new Map([["item-1", RECORDED]]) },
      statusOf,
    );

    expect(listed[0]?.changes).toEqual({
      bodyEditedAt: EDITED,
      newComments: 2,
      latestAt: COMMENTED,
    });
  });

  test("gives the starting point of the watch", () => {
    const listed = listPendingChangeItems(
      { listChanges: () => new Map([["item-1", RECORDED]]) },
      statusOf,
    );

    expect(listed[0]?.since).toEqual(SINCE);
  });

  test("leaves out a work item that is finished", () => {
    const listed = listPendingChangeItems(
      { listChanges: () => new Map([["item-3", RECORDED]]) },
      statusOf,
    );

    expect(listed).toEqual([]);
  });

  test("leaves out a work item that is not there", () => {
    const listed = listPendingChangeItems(
      { listChanges: () => new Map([["missing", RECORDED]]) },
      statusOf,
    );

    expect(listed).toEqual([]);
  });
});
