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

const bodyOf = (postMerge: WorkItemDetail["postMerge"]) =>
  detail({ id: ITEM.id, number: 16, postMerge });

// 詳細を読むたびに、`reads` の次の中身を返す。最後の中身は、読み続けても返す。
function withPostMerge(
  ...reads: readonly [
    WorkItemDetail["postMerge"],
    ...WorkItemDetail["postMerge"][],
  ]
) {
  let count = 0;
  return {
    ...LISTS,
    [DETAIL]: () => {
      const postMerge = reads[Math.min(count, reads.length - 1)] ?? null;
      count += 1;
      return json(bodyOf(postMerge));
    },
  };
}

const UNSEEN = { problem: "ci_failed", seen: false } as const;

describe("afkctl mark-merge-seen", () => {
  test("acknowledges the problem and says so", async () => {
    const result = await cli(["mark-merge-seen", "16"], {
      ...withPostMerge(UNSEEN, { problem: "ci_failed", seen: true }),
      [ACK]: noContent(),
    });

    expect([result.code, result.stdout]).toEqual([
      0,
      "#16 「検索を足す」のマージの後の問題を確認済みにしました。\n",
    ]);
  });

  test("sends the problem that it read", async () => {
    const result = await cli(["mark-merge-seen", "16"], {
      ...withPostMerge(
        { problem: "ci_failed", seen: false },
        { problem: "ci_failed", seen: true },
      ),
      [ACK]: noContent(),
    });

    expect(
      result.calls.find((call) => call.path.endsWith("/ack"))?.body,
    ).toEqual({ problem: "ci_failed" });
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
      withPostMerge({ problem: "ci_failed", seen: true }),
    );

    expect(result.stdout).toBe(
      "#16 「検索を足す」に、確認するマージの後の問題はありません。\n",
    );
  });

  test("does not call the operation when there is nothing to acknowledge", async () => {
    const result = await cli(["mark-merge-seen", "16"], withPostMerge(null));

    expect(result.calls.some((call) => call.path.endsWith("/ack"))).toBe(false);
  });

  test("exits with 1 and does not say it marked the problem when a new one came after the read", async () => {
    const result = await cli(["mark-merge-seen", "16"], {
      ...withPostMerge(UNSEEN, { problem: "ci_failed", seen: false }),
      [ACK]: noContent(),
    });

    expect([result.code, result.stdout, result.stderr]).toEqual([
      1,
      "",
      "afkctl: #16 「検索を足す」に、読んだ後で、別のマージの後の問題が見つかりました。確認済みにしていません。\n  afkctl show 16 で読んでから、もう一度実行してください。\n",
    ]);
  });

  test("says it marked the problem when the item cannot be read the second time", async () => {
    let count = 0;
    const result = await cli(["mark-merge-seen", "16"], {
      ...LISTS,
      [DETAIL]: () => {
        count += 1;
        return count === 1
          ? json(bodyOf(UNSEEN))
          : json({ error: "Not Found" }, 404);
      },
      [ACK]: noContent(),
    });

    expect([result.code, result.stdout]).toEqual([
      0,
      "#16 「検索を足す」のマージの後の問題を確認済みにしました。\n",
    ]);
  });

  test("exits with 1 when the item is gone after it is read", async () => {
    const result = await cli(["mark-merge-seen", "16"], {
      ...withPostMerge(UNSEEN),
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
