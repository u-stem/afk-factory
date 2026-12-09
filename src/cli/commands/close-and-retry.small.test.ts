import { describe, expect, test } from "bun:test";

import {
  cli,
  json,
  noContent,
  type Route,
  summary,
} from "@/cli/fakes.test-support";

const ITEM = summary({
  id: "0192ce07-0000-7000-8000-000000000016",
  number: 16,
  title: "ログインを直す",
  status: "in_review",
});

const LISTS: Record<string, Route> = {
  "GET /api/work-items": json({
    items: [ITEM],
    doneCount: 0,
    doneCountByProduct: {},
  }),
  "GET /api/work-items/done?limit=1000": json({ items: [], hasMore: false }),
};

const CLOSE = `POST /api/work-items/${ITEM.id}/close-and-retry`;

function conflict(reason: string): Response {
  return json({ error: "Conflict", reason }, 409);
}

describe("afkctl close-and-retry", () => {
  test("closes the pull request, starts over and says where the branch stays", async () => {
    const result = await cli(
      ["close-and-retry", "16", "--reason", "approach"],
      {
        ...LISTS,
        [CLOSE]: noContent(),
      },
    );

    expect([result.code, result.stdout, result.stderr]).toEqual([
      0,
      "#16 「ログインを直す」の PR を閉じ、やり直します。待機中に戻しました。\n",
      "閉じた PR とブランチは、GitHub に残ります。\n",
    ]);
  });

  test("sends the reason as the body", async () => {
    const result = await cli(["close-and-retry", "16", "--reason", "defect"], {
      ...LISTS,
      [CLOSE]: noContent(),
    });

    expect(result.calls.at(-1)?.body).toEqual({ reason: "defect" });
  });

  test("reads a reason written in the words of the screen", async () => {
    const result = await cli(
      ["close-and-retry", "16", "--reason", "方針違い"],
      {
        ...LISTS,
        [CLOSE]: noContent(),
      },
    );

    expect(result.calls.at(-1)?.body).toEqual({ reason: "approach" });
  });

  test("exits with 2 and lists the reasons when no reason is given", async () => {
    const result = await cli(["close-and-retry", "16"], LISTS);

    expect([result.code, result.stderr]).toEqual([
      2,
      "afkctl: PR を閉じた理由を渡してください。\n  --reason で渡します: intent（意図違い）、approach（方針違い）、defect（不具合）、too_big（大きすぎる）、other（その他）\n  使い方: afkctl close-and-retry --help\n",
    ]);
  });

  test("exits with 2 for a reason that is not listed", async () => {
    const result = await cli(
      ["close-and-retry", "16", "--reason", "boring"],
      LISTS,
    );

    expect(result.code).toBe(2);
  });

  test("closes nothing when the reason is not valid", async () => {
    const result = await cli(
      ["close-and-retry", "16", "--reason", "boring"],
      LISTS,
    );

    expect(result.calls.some((call) => call.method === "POST")).toBe(false);
  });

  test("exits with 2 when no item is given", async () => {
    const result = await cli(["close-and-retry", "--reason", "other"], LISTS);

    expect(result.code).toBe(2);
  });

  test("exits with 1 when the item is gone", async () => {
    const result = await cli(["close-and-retry", "16", "--reason", "other"], {
      ...LISTS,
      [CLOSE]: json({ error: "Not Found" }, 404),
    });

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "afkctl: この項目は見つかりません。",
    ]);
  });

  test.each(["not_closable", "conflict"])(
    "says that nothing was closed when the server refuses (%s)",
    async (reason) => {
      const result = await cli(["close-and-retry", "16", "--reason", "other"], {
        ...LISTS,
        [CLOSE]: conflict(reason),
      });

      expect([result.code, result.stderr]).toEqual([
        1,
        "afkctl: この項目は今、PR を閉じてやり直せません。\n  今の状態: 確認待ち\n",
      ]);
    },
  );

  test("tells how to go on when the pull request was closed but the retry failed", async () => {
    const result = await cli(["close-and-retry", "16", "--reason", "other"], {
      ...LISTS,
      [CLOSE]: conflict("not_retryable"),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afkctl: PR は閉じましたが、やり直せませんでした。\n  項目は中止になっています。やり直すには: afkctl retry 16\n",
    ]);
  });

  test("says that nothing changed when GitHub does not close the pull request", async () => {
    const result = await cli(["close-and-retry", "16", "--reason", "other"], {
      ...LISTS,
      [CLOSE]: json({ code: "close_failed" }, 503),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afkctl: PR を閉じられませんでした。\n  何も変えていません。gh のログインと接続を確かめて、もう一度試してください。\n",
    ]);
  });
});
