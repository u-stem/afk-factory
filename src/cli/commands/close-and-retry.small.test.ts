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

describe("afktory close-and-retry", () => {
  test("closes the pull request, starts over and says where the branch stays", async () => {
    const result = await cli(
      ["close-and-retry", "16", "--pr", "7", "--reason", "approach"],
      {
        ...LISTS,
        [CLOSE]: noContent(),
      },
    );

    expect([result.code, result.stdout, result.stderr]).toEqual([
      0,
      "AFK-16 「ログインを直す」の PR を閉じ、やり直します。着手待ちに戻しました。\n",
      "閉じた PR とブランチは GitHub に残ります。\n",
    ]);
  });

  test("sends the reason and the pull request number as the body", async () => {
    const result = await cli(
      ["close-and-retry", "16", "--pr", "7", "--reason", "defect"],
      {
        ...LISTS,
        [CLOSE]: noContent(),
      },
    );

    expect(result.calls.at(-1)?.body).toEqual({
      reason: "defect",
      prNumber: 7,
    });
  });

  test("reads a reason written in the words of the screen", async () => {
    const result = await cli(
      ["close-and-retry", "16", "--pr", "7", "--reason", "方針違い"],
      {
        ...LISTS,
        [CLOSE]: noContent(),
      },
    );

    expect(result.calls.at(-1)?.body).toEqual({
      reason: "approach",
      prNumber: 7,
    });
  });

  test("exits with 2 and lists the reasons when no reason is given", async () => {
    const result = await cli(["close-and-retry", "16", "--pr", "7"], LISTS);

    expect([result.code, result.stderr]).toEqual([
      2,
      "afktory: PR を閉じた理由を渡してください。\n  --reason で渡します: intent（意図違い）、approach（方針違い）、defect（不具合）、too_big（大きすぎる）、other（その他）\n  使い方: afktory close-and-retry --help\n",
    ]);
  });

  test("exits with 2 and says where to find the number when no pull request is given", async () => {
    const result = await cli(
      ["close-and-retry", "16", "--reason", "other"],
      LISTS,
    );

    expect([result.code, result.stderr]).toEqual([
      2,
      "afktory: 閉じる PR の番号を渡してください。\n  --pr で渡します。番号は afktory show 16 の「PR」の行にあります。\n  使い方: afktory close-and-retry --help\n",
    ]);
  });

  test.each(["abc", "0", "-3", "7.5", "#7", "1e3", ""])(
    "exits with 2 for a pull request number that is not a positive integer (%p)",
    async (text) => {
      const result = await cli(
        ["close-and-retry", "16", "--pr", text, "--reason", "other"],
        LISTS,
      );

      expect(result.code).toBe(2);
    },
  );

  test("closes nothing when the pull request number is not valid", async () => {
    const result = await cli(
      ["close-and-retry", "16", "--pr", "abc", "--reason", "other"],
      LISTS,
    );

    expect(result.calls.some((call) => call.method === "POST")).toBe(false);
  });

  test("exits with 2 for a reason that is not listed", async () => {
    const result = await cli(
      ["close-and-retry", "16", "--pr", "7", "--reason", "boring"],
      LISTS,
    );

    expect(result.code).toBe(2);
  });

  test("closes nothing when the reason is not valid", async () => {
    const result = await cli(
      ["close-and-retry", "16", "--pr", "7", "--reason", "boring"],
      LISTS,
    );

    expect(result.calls.some((call) => call.method === "POST")).toBe(false);
  });

  test("exits with 2 when no item is given", async () => {
    const result = await cli(
      ["close-and-retry", "--pr", "7", "--reason", "other"],
      LISTS,
    );

    expect(result.code).toBe(2);
  });

  test("exits with 1 when the item is gone", async () => {
    const result = await cli(
      ["close-and-retry", "16", "--pr", "7", "--reason", "other"],
      {
        ...LISTS,
        [CLOSE]: json({ error: "Not Found" }, 404),
      },
    );

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "afktory: このタスクは見つかりません。",
    ]);
  });

  test.each(["not_closable", "conflict", "something_new"])(
    "says that nothing was closed when the server refuses (%s)",
    async (reason) => {
      const result = await cli(
        ["close-and-retry", "16", "--pr", "7", "--reason", "other"],
        {
          ...LISTS,
          [CLOSE]: conflict(reason),
        },
      );

      expect([result.code, result.stderr]).toEqual([
        1,
        "afktory: このタスクは、今は PR を閉じてやり直せません。\n  今の状態: 確認待ち\n",
      ]);
    },
  );

  test("tells how to go on when the pull request was closed but the retry failed", async () => {
    const result = await cli(
      ["close-and-retry", "16", "--pr", "7", "--reason", "other"],
      {
        ...LISTS,
        [CLOSE]: conflict("not_retryable"),
      },
    );

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: PR は閉じましたが、やり直せませんでした。\n  タスクは中止になっています。やり直すには: afktory retry 16\n",
    ]);
  });

  test("says that nothing was closed and how to look again when the pull request changed", async () => {
    const result = await cli(
      ["close-and-retry", "16", "--pr", "7", "--reason", "other"],
      { ...LISTS, [CLOSE]: conflict("pr_changed") },
    );

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: このタスクの PR は、確認したときから変わっています。\n  何も閉じていません。afktory show 16 で今の PR を確認してください。\n",
    ]);
  });

  test("says that nothing was changed when the factory holds new work", async () => {
    const result = await cli(
      ["close-and-retry", "16", "--pr", "7", "--reason", "other"],
      { ...LISTS, [CLOSE]: conflict("factory_held") },
    );

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: 更新の準備のため、今は PR を閉じられません。\n  何も変えていません。しばらくしてからもう一度試してください。\n",
    ]);
  });

  test("says that the pull request was closed and the item follows when the item was not finished", async () => {
    const result = await cli(
      ["close-and-retry", "16", "--pr", "7", "--reason", "other"],
      { ...LISTS, [CLOSE]: conflict("closed_not_finished") },
    );

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: PR は閉じましたが、タスクはまだ中止になっていません。\n  タスクは次の確認で中止になります。閉じた理由は「状況」タブで選べます。\n",
    ]);
  });

  test("says that it could not be confirmed when gh did not finish", async () => {
    const result = await cli(
      ["close-and-retry", "16", "--pr", "7", "--reason", "other"],
      { ...LISTS, [CLOSE]: json({ code: "close_unconfirmed" }, 503) },
    );

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: PR を閉じられたか確認できませんでした。\n  GitHub で PR を確認してください。タスクは変えていません。\n",
    ]);
  });

  test("says that nothing changed when GitHub does not close the pull request", async () => {
    const result = await cli(
      ["close-and-retry", "16", "--pr", "7", "--reason", "other"],
      {
        ...LISTS,
        [CLOSE]: json({ code: "close_failed" }, 503),
      },
    );

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: PR を閉じられませんでした。\n  何も変えていません。gh のログインと接続を確認してもう一度試してください。\n",
    ]);
  });
});
