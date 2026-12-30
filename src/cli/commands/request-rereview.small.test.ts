import { describe, expect, test } from "bun:test";

import {
  cli,
  json,
  noContent,
  type Route,
  summary,
} from "@/cli/fakes.test-support";
import { REREVIEW_CONFLICT_TEXTS } from "@/shared/action-conflict-text";

const ITEM = summary({
  id: "0192ce07-0000-7000-8000-000000000016",
  number: 16,
  title: "acme/blog#7 のレビュー",
  kind: "review",
  status: "done",
});

// 完了したタスクは、終わったタスクの一覧から見つかる。
const ROUTES: Record<string, Route> = {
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

const POST = `POST /api/work-items/${ITEM.id}/rereview`;

describe("afktory request-rereview", () => {
  test("asks for the re-review and says that the item is back in the queue", async () => {
    const result = await cli(["request-rereview", "16"], {
      ...ROUTES,
      [POST]: noContent(),
    });

    expect([result.code, result.stdout, result.calls.at(-1)?.body]).toEqual([
      0,
      "AFK-16 「acme/blog#7 のレビュー」を着手待ちに戻しました。もう一度レビューします。\n",
      {},
    ]);
  });

  test("exits with 1 when the item is gone at the moment of the request", async () => {
    const result = await cli(["request-rereview", "16"], {
      ...ROUTES,
      [POST]: json({ error: "Not Found" }, 404),
    });

    expect(result.code).toBe(1);
  });

  test("exits with 2 when no item is given", async () => {
    const result = await cli(["request-rereview"], ROUTES);

    expect(result.code).toBe(2);
  });

  test.each(Object.entries(REREVIEW_CONFLICT_TEXTS))(
    "says why it was refused (%s)",
    async (reason, text) => {
      const result = await cli(["request-rereview", "16"], {
        ...ROUTES,
        [POST]: json({ error: "Conflict", reason }, 409),
      });

      expect([result.code, result.stderr]).toEqual([
        1,
        `afktory: ${text}\n  何も変えていません。afktory show 16 で今の状態を読んでください。\n`,
      ]);
    },
  );

  test("says to try again later when the pull request could not be read", async () => {
    const result = await cli(["request-rereview", "16"], {
      ...ROUTES,
      [POST]: json({ code: "read_failed" }, 503),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: GitHub で PR を読めませんでした。もう一度試してください。\n  何も変えていません。しばらくしてから、もう一度試してください。\n",
    ]);
  });
});
