import { describe, expect, test } from "bun:test";

import {
  cli,
  json,
  noContent,
  type Route,
  run,
  summary,
} from "@/cli/fakes.test-support";

const ITEM = summary({
  id: "0192ce07-0000-7000-8000-000000000016",
  number: 16,
  title: "ビルドが遅い理由",
  kind: "investigation",
  status: "reported",
});

const FIRST = run({ id: "0192ce07-1111-7000-8000-000000000001", attempt: 1 });
const SECOND = run({ id: "0192ce07-1111-7000-8000-000000000002", attempt: 2 });

const ROUTES: Record<string, Route> = {
  "GET /api/work-items": json({
    items: [ITEM],
    doneCount: 0,
    doneCountByProduct: {},
  }),
  "GET /api/work-items/done?limit=1000": json({ items: [], hasMore: false }),
  [`GET /api/work-items/${ITEM.id}/runs`]: json({ items: [SECOND, FIRST] }),
};

const CONFIRM = `POST /api/work-items/${ITEM.id}/confirm`;

function conflict(reason: string): Response {
  return json({ error: "Conflict", reason }, 409);
}

describe("afktory confirm", () => {
  test("finishes the item and says so", async () => {
    const result = await cli(["confirm", "16", "--run", "2"], {
      ...ROUTES,
      [CONFIRM]: noContent(),
    });

    expect([result.code, result.stdout]).toEqual([
      0,
      "AFK-16 「ビルドが遅い理由」を完了にしました。\n",
    ]);
  });

  test("sends the id of the run that has the attempt the person gave", async () => {
    const result = await cli(["confirm", "16", "--run", "1"], {
      ...ROUTES,
      [CONFIRM]: noContent(),
    });

    expect(result.calls.at(-1)?.body).toEqual({ runId: FIRST.id });
  });

  test("exits with 2 and says where to find the attempt when no run is given", async () => {
    const result = await cli(["confirm", "16"], ROUTES);

    expect([result.code, result.stderr]).toEqual([
      2,
      "afktory: 確認した結果の回を指定してください。\n  --run で渡します。結果と回は afktory show 16 にあります。\n  使い方: afktory confirm --help\n",
    ]);
  });

  test.each([["0"], ["-1"], ["1.5"], ["x"]])(
    "exits with 2 for an attempt that is not a positive integer (%s)",
    async (attempt) => {
      const result = await cli(["confirm", "16", `--run=${attempt}`], ROUTES);

      expect(result.code).toBe(2);
    },
  );

  test("exits with 2 when the item has no run of that attempt", async () => {
    const result = await cli(["confirm", "16", "--run", "5"], ROUTES);

    expect([result.code, result.stderr]).toEqual([
      2,
      "afktory: 5回目の実行はありません。\n  回は afktory show 16 の「実行」の表にあります。\n  使い方: afktory confirm --help\n",
    ]);
  });

  test("exits with 1 when the item is gone", async () => {
    const result = await cli(["confirm", "16", "--run", "2"], {
      ...ROUTES,
      [`GET /api/work-items/${ITEM.id}/runs`]: json(
        { error: "Not Found" },
        404,
      ),
    });

    expect(result.code).toBe(1);
  });

  test("exits with 1 when the item is gone at the moment of the confirmation", async () => {
    const result = await cli(["confirm", "16", "--run", "2"], {
      ...ROUTES,
      [CONFIRM]: json({ error: "Not Found" }, 404),
    });

    expect(result.code).toBe(1);
  });

  test("says that the result changed, and sends the person to read it again", async () => {
    const result = await cli(["confirm", "16", "--run", "1"], {
      ...ROUTES,
      [CONFIRM]: conflict("run_changed"),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: 確認した結果から、今の結果が変わっています。\n  何も変えていません。afktory show 16 で今の結果を読んでください。\n",
    ]);
  });

  test("says that the item cannot be finished now, with its status", async () => {
    const result = await cli(["confirm", "16", "--run", "2"], {
      ...ROUTES,
      [CONFIRM]: conflict("not_confirmable"),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: このタスクは、今は完了にできません。\n  今の状態: 確認待ち\n",
    ]);
  });
});
