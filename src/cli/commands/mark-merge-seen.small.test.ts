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
  status: "done",
});

const LISTS: Record<string, Route> = {
  "GET /api/work-items": json({
    items: [],
    doneCount: 1,
    doneCountByProduct: {},
  }),
  "GET /api/work-items/done?limit=1000": json({
    items: [ITEM],
    hasMore: false,
  }),
};

const DETAIL = `GET /api/work-items/${ITEM.id}`;
const ACK = `POST /api/work-items/${ITEM.id}/post-merge/ack`;

function withPostMerge(postMerge: WorkItemDetail["postMerge"]) {
  return {
    ...LISTS,
    [DETAIL]: json(detail({ id: ITEM.id, number: 16, postMerge })),
  };
}

describe("afkctl mark-merge-seen", () => {
  test("acknowledges the problem and says so", async () => {
    const result = await cli(["mark-merge-seen", "16"], {
      ...withPostMerge({ problem: "ci_failed", seen: false }),
      [ACK]: noContent(),
    });

    expect([result.code, result.stdout]).toEqual([
      0,
      "#16 「検索を足す」のマージの後の問題を確認済みにしました。\n",
    ]);
  });

  test("sends the problem that it read", async () => {
    const result = await cli(["mark-merge-seen", "16"], {
      ...withPostMerge({ problem: "both", seen: false }),
      [ACK]: noContent(),
    });

    expect(result.calls.at(-1)?.body).toEqual({ problem: "both" });
  });

  test("says that there is nothing to acknowledge", async () => {
    const result = await cli(["mark-merge-seen", "16"], withPostMerge(null));

    expect([result.code, result.stdout]).toEqual([
      0,
      "#16 「検索を足す」に、確認するマージの後の問題はありません。\n",
    ]);
  });

  test("says that there is nothing to acknowledge for a problem that is seen", async () => {
    const result = await cli(
      ["mark-merge-seen", "16"],
      withPostMerge({ problem: "reverted", seen: true }),
    );

    expect(result.stdout).toBe(
      "#16 「検索を足す」に、確認するマージの後の問題はありません。\n",
    );
  });

  test("does not call the operation when there is nothing to acknowledge", async () => {
    const result = await cli(["mark-merge-seen", "16"], withPostMerge(null));

    expect(result.calls.some((call) => call.path.endsWith("/ack"))).toBe(false);
  });

  test("exits with 1 when the item is gone after it is read", async () => {
    const result = await cli(["mark-merge-seen", "16"], {
      ...withPostMerge({ problem: "ci_failed", seen: false }),
      [ACK]: json({ error: "Not Found" }, 404),
    });

    expect(result.code).toBe(1);
  });

  test("exits with 1 when the detail is gone", async () => {
    const result = await cli(["mark-merge-seen", "16"], {
      ...LISTS,
      [DETAIL]: json({ error: "Not Found" }, 404),
    });

    expect(result.code).toBe(1);
  });
});
