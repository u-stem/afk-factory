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
  title: "acme/blog#7 のレビュー",
  kind: "review",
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

const POST = `POST /api/work-items/${ITEM.id}/review-post`;

function conflict(reason: string): Response {
  return json({ error: "Conflict", reason }, 409);
}

describe("afktory post-review", () => {
  test("asks for the post and says so", async () => {
    const result = await cli(["post-review", "16", "--run", "2"], {
      ...ROUTES,
      [POST]: noContent(),
    });

    expect([result.code, result.stdout]).toEqual([
      0,
      "AFK-16 「acme/blog#7 のレビュー」の投稿を受け付けました。サーバーが次の回に GitHub へ書きます。\n",
    ]);
  });

  test("sends the id of the run that has the attempt the person gave", async () => {
    const result = await cli(["post-review", "16", "--run", "1"], {
      ...ROUTES,
      [POST]: noContent(),
    });

    expect(result.calls.at(-1)?.body).toEqual({ runId: FIRST.id });
  });

  test("exits with 2 and says where to find the attempt when no run is given", async () => {
    const result = await cli(["post-review", "16"], ROUTES);

    expect([result.code, result.stderr]).toEqual([
      2,
      "afktory: 確認した結果の回を指定してください。\n  --run で渡します。結果と回は afktory show 16 にあります。\n  使い方: afktory post-review --help\n",
    ]);
  });

  test("exits with 1 when the item is gone at the moment of the request", async () => {
    const result = await cli(["post-review", "16", "--run", "2"], {
      ...ROUTES,
      [POST]: json({ error: "Not Found" }, 404),
    });

    expect(result.code).toBe(1);
  });

  test("says that the result changed, and sends the person to read it again", async () => {
    const result = await cli(["post-review", "16", "--run", "1"], {
      ...ROUTES,
      [POST]: conflict("run_changed"),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: レビューの結果が、確認したときから変わっています。\n  何も変えていません。afktory show 16 で今の状態を読んでください。\n",
    ]);
  });

  test("says that the head moved, and sends the person to run the review again", async () => {
    const result = await cli(["post-review", "16", "--run", "2"], {
      ...ROUTES,
      [POST]: conflict("head_moved"),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: PR の先頭がレビューしたコミットから動いたので投稿できません。報告は古いコミットについてのものです。「やり直す」でもう一度レビューできます。\n  何も変えていません。やり直すには afktory retry 16 を実行してください。\n",
    ]);
  });

  test("says that the review cannot be posted now", async () => {
    const result = await cli(["post-review", "16", "--run", "2"], {
      ...ROUTES,
      [POST]: conflict("not_postable"),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: このレビューは、今は GitHub に投稿できません。\n  何も変えていません。afktory show 16 で今の状態を読んでください。\n",
    ]);
  });

  test("says that the pull request could not be read, and that nothing changed", async () => {
    const result = await cli(["post-review", "16", "--run", "2"], {
      ...ROUTES,
      [POST]: json({ code: "read_failed" }, 503),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: GitHub で PR を読めませんでした。もう一度試してください。\n  何も変えていません。しばらくしてから、もう一度試してください。\n",
    ]);
  });
});
