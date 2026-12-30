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
const OTHER = summary({
  id: "0192ce07-0000-7000-8000-000000000012",
  number: 12,
  title: "別のタスク",
  status: "in_review",
});

const LISTS: Record<string, Route> = {
  "GET /api/work-items": json({
    items: [ITEM, OTHER],
    doneCount: 0,
    doneCountByProduct: {},
  }),
  "GET /api/work-items/done?limit=1000": json({ items: [], hasMore: false }),
};

const REQUEST = `POST /api/work-items/${ITEM.id}/change-request`;
const WITHDRAW = (id: string) => `DELETE /api/work-items/${id}/change-request`;

function conflict(reason: string): Response {
  return json({ error: "Conflict", reason }, 409);
}

describe("afktory request-changes", () => {
  test("files the request and tells what happens next", async () => {
    const result = await cli(
      ["request-changes", "16", "--content", "名前を直す"],
      { ...LISTS, [REQUEST]: noContent() },
    );

    expect([result.code, result.stdout, result.stderr]).toEqual([
      0,
      "AFK-16 「ログインを直す」に修正を依頼しました。\n",
      "始まるまでの様子を見るには: afktory show 16。取り下げるには: afktory withdraw-change-request 16\n",
    ]);
  });

  test("sends the content as the body", async () => {
    const result = await cli(
      ["request-changes", "16", "--content", "名前を直す"],
      { ...LISTS, [REQUEST]: noContent() },
    );

    expect(result.calls.at(-1)?.body).toEqual({ content: "名前を直す" });
  });

  test("reads the content from a file", async () => {
    const result = await cli(
      ["request-changes", "16", "--content-file", "review.md"],
      { ...LISTS, [REQUEST]: noContent() },
      { readFile: async () => ({ kind: "ok", text: "from a file" }) },
    );

    expect(result.calls.at(-1)?.body).toEqual({ content: "from a file" });
  });

  test("reads the content from the standard input", async () => {
    const result = await cli(
      ["request-changes", "16", "--content-file", "-"],
      { ...LISTS, [REQUEST]: noContent() },
      { readStdin: async () => ({ kind: "ok", text: "from stdin" }) },
    );

    expect(result.calls.at(-1)?.body).toEqual({ content: "from stdin" });
  });

  test("refuses a content that is too large before it asks the server", async () => {
    const result = await cli(
      ["request-changes", "16", "--content-file", "-"],
      LISTS,
      { readStdin: async () => ({ kind: "too_large" }) },
    );

    expect([result.code, result.stderr.split("\n")[0], result.calls]).toEqual([
      1,
      "afktory: 修正依頼の内容が大きすぎます（標準入力）。512 KiB までです。",
      [],
    ]);
  });

  test("exits with 2 when no content is given", async () => {
    const result = await cli(["request-changes", "16"], LISTS);

    expect([result.code, result.stderr]).toEqual([
      2,
      "afktory: 修正か質問の内容を渡してください。\n  --content か --content-file で渡します。\n  使い方: afktory request-changes --help\n",
    ]);
  });

  test("exits with 2 when the text and the file are both given", async () => {
    const result = await cli(
      ["request-changes", "16", "--content", "a", "--content-file", "b"],
      LISTS,
    );

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      2,
      "afktory: --content と --content-file はどちらか一方だけ付けてください。",
    ]);
  });

  test("exits with 2 when no item is given", async () => {
    const result = await cli(["request-changes", "--content", "a"], LISTS);

    expect(result.code).toBe(2);
  });

  test("tells the field that the server refused", async () => {
    const result = await cli(["request-changes", "16", "--content", " "], {
      ...LISTS,
      [REQUEST]: json(
        { errors: [{ field: "content", code: "required" }] },
        400,
      ),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: 入力に誤りがあります。\n  修正依頼の内容: 入力してください。\n",
    ]);
  });

  test("exits with 1 when the item is gone", async () => {
    const result = await cli(["request-changes", "16", "--content", "a"], {
      ...LISTS,
      [REQUEST]: json({ error: "Not Found" }, 404),
    });

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "afktory: このタスクは見つかりません。",
    ]);
  });

  test.each([
    [
      "not_change_requestable",
      "このタスクは、今は修正を依頼できません。",
      "今の状態: 確認待ち",
    ],
    [
      "setup_not_change_requestable",
      "初期設定のタスクには修正を依頼できません。",
      "今の状態: 確認待ち",
    ],
    [
      "change_request_full",
      "並んでいる依頼は中身の上限に達しています。実行が始まった後にもう一度依頼してください。",
      "今の状態: 確認待ち",
    ],
    [
      "not_resumable",
      "このタスクは、今は修正を依頼できません。",
      "今の状態: 確認待ち",
    ],
  ])("words the refusal for %s", async (reason, message, hint) => {
    const result = await cli(["request-changes", "16", "--content", "a"], {
      ...LISTS,
      [REQUEST]: conflict(reason),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      `afktory: ${message}\n  ${hint}\n`,
    ]);
  });

  test("fails on an answer it does not know", async () => {
    const result = await cli(["request-changes", "16", "--content", "a"], {
      ...LISTS,
      [REQUEST]: json({ error: "x" }, 500),
    });

    expect(result.code).toBe(1);
  });
});

const RESOLVE = `POST /api/work-items/${ITEM.id}/conflict-resolution`;

describe("afktory resolve-conflict", () => {
  test("asks for the resolution and tells what happens next", async () => {
    const result = await cli(["resolve-conflict", "16"], {
      ...LISTS,
      [RESOLVE]: noContent(),
    });

    expect([result.code, result.stdout, result.stderr]).toEqual([
      0,
      "AFK-16 「ログインを直す」の衝突の解消を依頼しました。\n",
      "始まると既定のブランチを取り込んで解消します。取り下げるには: afktory withdraw-change-request 16\n",
    ]);
  });

  test("sends no content", async () => {
    const result = await cli(["resolve-conflict", "16"], {
      ...LISTS,
      [RESOLVE]: noContent(),
    });

    expect(result.calls.at(-1)?.body).toEqual({});
  });

  test("exits with 2 when no item is given", async () => {
    const result = await cli(["resolve-conflict"], LISTS);

    expect(result.code).toBe(2);
  });

  test("exits with 1 when the item is gone", async () => {
    const result = await cli(["resolve-conflict", "16"], {
      ...LISTS,
      [RESOLVE]: json({ error: "Not Found" }, 404),
    });

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "afktory: このタスクは見つかりません。",
    ]);
  });

  test.each([
    ["not_conflicting", "PR は既定のブランチと衝突していません。"],
    [
      "not_change_requestable",
      "このタスクは、今は衝突の解消を依頼できません。",
    ],
    [
      "setup_not_change_requestable",
      "初期設定のタスクには衝突の解消を依頼できません。",
    ],
    [
      "change_request_full",
      "並んでいる依頼は中身の上限に達しています。実行が始まった後にもう一度依頼してください。",
    ],
    ["not_resumable", "このタスクは、今は衝突の解消を依頼できません。"],
  ])("words the refusal for %s", async (reason, message) => {
    const result = await cli(["resolve-conflict", "16"], {
      ...LISTS,
      [RESOLVE]: conflict(reason),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      `afktory: ${message}\n  今の状態: 確認待ち\n`,
    ]);
  });

  test("fails on an answer it does not know", async () => {
    const result = await cli(["resolve-conflict", "16"], {
      ...LISTS,
      [RESOLVE]: json({ error: "x" }, 500),
    });

    expect(result.code).toBe(1);
  });
});

describe("afktory withdraw-change-request", () => {
  test("withdraws the queued request", async () => {
    const result = await cli(["withdraw-change-request", "16"], {
      ...LISTS,
      [WITHDRAW(ITEM.id)]: noContent(),
    });

    expect([result.code, result.stdout, result.stderr]).toEqual([
      0,
      "AFK-16 「ログインを直す」の修正依頼を取り下げました。\n",
      "",
    ]);
  });

  test("withdraws the requests of several items in the order given", async () => {
    const result = await cli(["withdraw-change-request", "12", "16"], {
      ...LISTS,
      [WITHDRAW(ITEM.id)]: noContent(),
      [WITHDRAW(OTHER.id)]: noContent(),
    });

    expect(
      result.calls
        .filter((call) => call.method === "DELETE")
        .map((call) => call.path),
    ).toEqual([
      `/api/work-items/${OTHER.id}/change-request`,
      `/api/work-items/${ITEM.id}/change-request`,
    ]);
  });

  test("tells why a request cannot be withdrawn", async () => {
    const result = await cli(["withdraw-change-request", "16"], {
      ...LISTS,
      [WITHDRAW(ITEM.id)]: conflict("not_withdrawable"),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: 取り下げられる修正依頼がありません。\n  実行を始めた依頼は取り下げられません。\n",
    ]);
  });

  test("goes on after an item that cannot be withdrawn and says so at the end", async () => {
    const result = await cli(["withdraw-change-request", "16", "12"], {
      ...LISTS,
      [WITHDRAW(ITEM.id)]: conflict("not_withdrawable"),
      [WITHDRAW(OTHER.id)]: noContent(),
    });

    expect([result.code, result.stdout, result.stderr]).toEqual([
      1,
      "AFK-12 「別のタスク」の修正依頼を取り下げました。\n",
      [
        "afktory: AFK-16 「ログインを直す」: 取り下げられる修正依頼がありません。（実行を始めた依頼は取り下げられません。）",
        "afktory: 2件のうち1件ができませんでした。",
        "",
      ].join("\n"),
    ]);
  });

  test("exits with 1 when the item is gone", async () => {
    const result = await cli(["withdraw-change-request", "16"], {
      ...LISTS,
      [WITHDRAW(ITEM.id)]: json({ error: "Not Found" }, 404),
    });

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "afktory: このタスクは見つかりません。",
    ]);
  });

  test("fails on an answer it does not know", async () => {
    const result = await cli(["withdraw-change-request", "16"], {
      ...LISTS,
      [WITHDRAW(ITEM.id)]: json({ error: "x" }, 500),
    });

    expect(result.code).toBe(1);
  });
});
