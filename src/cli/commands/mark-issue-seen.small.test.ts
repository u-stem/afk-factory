import { describe, expect, test } from "bun:test";

import {
  cli,
  detail,
  json,
  noContent,
  type Route,
  summary,
} from "@/cli/fakes.test-support";
import type { WorkItemDetail } from "@/shared/api-types";

const ITEM = summary({
  id: "0192ce07-0000-7000-8000-000000000016",
  number: 16,
  title: "検索を足す",
  kind: "feature",
  status: "todo",
});

const LISTS: Record<string, Route> = {
  "GET /api/work-items": json({
    items: [ITEM],
    doneCount: 0,
    doneCountByProduct: {},
  }),
  "GET /api/work-items/done?limit=1000": json({ items: [], hasMore: false }),
};

const DETAIL = `GET /api/work-items/${ITEM.id}`;
const ACK = `POST /api/work-items/${ITEM.id}/issue-changes/ack`;

const ISSUE = {
  repository: "acme/blog",
  number: 12,
  url: "https://github.com/acme/blog/issues/12",
};

function withChanges(
  changes: NonNullable<WorkItemDetail["issue"]>["changes"],
): Record<string, Route> {
  return {
    ...LISTS,
    [DETAIL]: json(
      detail({
        id: ITEM.id,
        number: 16,
        source: "github_issue",
        issue: { ...ISSUE, changes },
      }),
    ),
  };
}

const CHANGED = {
  bodyEditedAt: "2026-12-10T09:00:00.000Z",
  newComments: 2,
  latestAt: "2026-12-10T10:00:00.000Z",
};

describe("afktory mark-issue-seen", () => {
  test("acknowledges the changes and says so", async () => {
    const result = await cli(["mark-issue-seen", "16"], {
      ...withChanges(CHANGED),
      [ACK]: noContent(),
    });

    expect([result.code, result.stdout]).toEqual([
      0,
      "AFK-16 「検索を足す」の元の Issue の変更を確認済みにしました。\n",
    ]);
  });

  test("sends the time of the latest change that it read", async () => {
    const result = await cli(["mark-issue-seen", "16"], {
      ...withChanges(CHANGED),
      [ACK]: noContent(),
    });

    expect(result.calls.at(-1)?.body).toEqual({
      latestAt: "2026-12-10T10:00:00.000Z",
    });
  });

  test("says that there is nothing to acknowledge", async () => {
    const result = await cli(["mark-issue-seen", "16"], withChanges(null));

    expect([result.code, result.stdout]).toEqual([
      0,
      "AFK-16 「検索を足す」に、確認する元の Issue の変更はありません。\n",
    ]);
  });

  test("does not call the operation when there is nothing to acknowledge", async () => {
    const result = await cli(["mark-issue-seen", "16"], withChanges(null));

    expect(result.calls.some((call) => call.path.endsWith("/ack"))).toBe(false);
  });

  test("exits with 1 for an item that did not come from an Issue", async () => {
    const result = await cli(["mark-issue-seen", "16"], {
      ...LISTS,
      [DETAIL]: json(detail({ id: ITEM.id, number: 16 })),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: AFK-16 「検索を足す」は、GitHub の Issue から追加したタスクではありません。\n  元の Issue の変更を確認できるのは、Issue から追加したタスクだけです。\n",
    ]);
  });

  test("exits with 1 when the item is gone after it is read", async () => {
    const result = await cli(["mark-issue-seen", "16"], {
      ...withChanges(CHANGED),
      [ACK]: json({ error: "Not Found" }, 404),
    });

    expect(result.code).toBe(1);
  });

  test("exits with 1 when the detail is gone", async () => {
    const result = await cli(["mark-issue-seen", "16"], {
      ...LISTS,
      [DETAIL]: json({ error: "Not Found" }, 404),
    });

    expect(result.code).toBe(1);
  });
});
