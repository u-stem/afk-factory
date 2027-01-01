import { describe, expect, test } from "bun:test";

import {
  cli,
  detail,
  inputRequest,
  json,
  noContent,
  type Route,
  summary,
} from "@/cli/fakes.test-support";

const ITEM = summary({
  id: "0192ce07-0000-7000-8000-000000000016",
  number: 16,
  title: "ログインを直す",
  status: "awaiting_input",
});
const REQUEST_ID = "0192ce07-2222-7000-8000-000000000001";

const LISTS: Record<string, Route> = {
  "GET /api/work-items": json({
    items: [ITEM],
    doneCount: 0,
    doneCountByProduct: {},
  }),
  "GET /api/work-items/done?limit=1000": json({ items: [], hasMore: false }),
};

const DETAIL = `GET /api/work-items/${ITEM.id}`;
const CONTINUE = `POST /api/work-items/${ITEM.id}/continue`;

// 入力待ちで、人の答えを待っているタスクの詳細。
const WAITING: Record<string, Route> = {
  ...LISTS,
  [DETAIL]: json(
    detail({
      id: ITEM.id,
      number: 16,
      status: "awaiting_input",
      inputRequest: inputRequest({ id: REQUEST_ID }),
    }),
  ),
};

function conflict(reason: string): Response {
  return json({ error: "Conflict", reason }, 409);
}

describe("afktory continue", () => {
  test("takes the note and tells what happens next", async () => {
    const result = await cli(["continue", "16", "--note", "2つ目にする"], {
      ...WAITING,
      [CONTINUE]: noContent(),
    });

    expect([result.code, result.stdout, result.stderr]).toEqual([
      0,
      "AFK-16 「ログインを直す」に補足を渡しました。\n",
      "始まるまでの様子を見るには: afktory show 16\n",
    ]);
  });

  test("sends the stop that the detail showed and the note", async () => {
    const result = await cli(["continue", "16", "--note", "2つ目にする"], {
      ...WAITING,
      [CONTINUE]: noContent(),
    });

    expect(result.calls.at(-1)?.body).toEqual({
      inputRequestId: REQUEST_ID,
      note: "2つ目にする",
    });
  });

  test("reads the note from a file", async () => {
    const result = await cli(
      ["continue", "16", "--note-file", "note.md"],
      { ...WAITING, [CONTINUE]: noContent() },
      { readFile: async () => ({ kind: "ok", text: "from a file" }) },
    );

    expect(result.calls.at(-1)?.body).toEqual({
      inputRequestId: REQUEST_ID,
      note: "from a file",
    });
  });

  test("reads the note from the standard input", async () => {
    const result = await cli(
      ["continue", "16", "--note-file", "-"],
      { ...WAITING, [CONTINUE]: noContent() },
      { readStdin: async () => ({ kind: "ok", text: "from stdin" }) },
    );

    expect(result.calls.at(-1)?.body).toEqual({
      inputRequestId: REQUEST_ID,
      note: "from stdin",
    });
  });

  test("continues without a note and says so", async () => {
    const result = await cli(["continue", "16"], {
      ...WAITING,
      [CONTINUE]: noContent(),
    });

    expect([result.code, result.stdout]).toEqual([
      0,
      "AFK-16 「ログインを直す」を補足なしで続けます。\n",
    ]);
  });

  test("sends an empty note when none is given", async () => {
    const result = await cli(["continue", "16"], {
      ...WAITING,
      [CONTINUE]: noContent(),
    });

    expect(result.calls.at(-1)?.body).toEqual({
      inputRequestId: REQUEST_ID,
      note: "",
    });
  });

  test("says that it continues without a note for a note of spaces only", async () => {
    const result = await cli(["continue", "16", "--note", "  "], {
      ...WAITING,
      [CONTINUE]: noContent(),
    });

    expect(result.stdout).toBe(
      "AFK-16 「ログインを直す」を補足なしで続けます。\n",
    );
  });

  test("refuses a note that is too large before it asks the server", async () => {
    const result = await cli(["continue", "16", "--note-file", "-"], WAITING, {
      readStdin: async () => ({ kind: "too_large" }),
    });

    expect([result.code, result.stderr.split("\n")[0], result.calls]).toEqual([
      1,
      "afktory: 補足が大きすぎます（標準入力）。512 KiB までです。",
      [],
    ]);
  });

  test("exits with 2 when the text and the file are both given", async () => {
    const result = await cli(
      ["continue", "16", "--note", "a", "--note-file", "b"],
      WAITING,
    );

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      2,
      "afktory: --note と --note-file はどちらか一方だけ付けてください。",
    ]);
  });

  test("exits with 2 when no item is given", async () => {
    const result = await cli(["continue"], WAITING);

    expect(result.code).toBe(2);
  });

  test("tells the field that the server refused", async () => {
    const result = await cli(["continue", "16", "--note", "long"], {
      ...WAITING,
      [CONTINUE]: json(
        { errors: [{ field: "note", code: "too_long", max: 10000 }] },
        400,
      ),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: 入力に誤りがあります。\n  補足: 10000文字以内で入力してください。\n",
    ]);
  });

  test("exits with 1 when the item is gone before the detail", async () => {
    const result = await cli(["continue", "16"], {
      ...LISTS,
      [DETAIL]: json({ error: "Not Found" }, 404),
    });

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "afktory: このタスクは見つかりません。",
    ]);
  });

  test("exits with 1 when the item is gone before the answer", async () => {
    const result = await cli(["continue", "16"], {
      ...WAITING,
      [CONTINUE]: json({ error: "Not Found" }, 404),
    });

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "afktory: このタスクは見つかりません。",
    ]);
  });

  test("refuses an item that does not wait for input, and says its state", async () => {
    const result = await cli(["continue", "16"], {
      ...LISTS,
      [DETAIL]: json(
        detail({
          id: ITEM.id,
          number: 16,
          status: "failed",
          inputRequest: null,
        }),
      ),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: このタスクは、今は続けられません。\n  今の状態: 失敗\n",
    ]);
  });

  test("does not ask to continue an item that does not wait for input", async () => {
    const result = await cli(["continue", "16"], {
      ...LISTS,
      [DETAIL]: json(
        detail({
          id: ITEM.id,
          number: 16,
          status: "failed",
          inputRequest: null,
        }),
      ),
    });

    expect(result.calls.filter((call) => call.method === "POST")).toEqual([]);
  });

  test("refuses an item that has the note already, without asking to continue", async () => {
    const result = await cli(["continue", "16"], {
      ...LISTS,
      [DETAIL]: json(
        detail({
          id: ITEM.id,
          number: 16,
          status: "awaiting_input",
          inputRequest: inputRequest({ id: REQUEST_ID, state: "queued" }),
        }),
      ),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: このタスクは、今は続けられません。\n  補足は受け取り済みです。実行の枠が空くと続きを始めます。\n",
    ]);
  });

  test("tells why the factory does not go on yet to an item that has the note already", async () => {
    const result = await cli(["continue", "16"], {
      ...LISTS,
      [DETAIL]: json(
        detail({
          id: ITEM.id,
          number: 16,
          status: "awaiting_input",
          inputRequest: inputRequest({ id: REQUEST_ID, state: "queued" }),
          continuationWait: "held",
        }),
      ),
    });

    expect(result.stderr).toBe(
      "afktory: このタスクは、今は続けられません。\n  補足は受け取り済みです。更新の準備のため続きはまだ始めません。終わると始めます。\n",
    );
  });

  test("does not tell when it goes on while the repository of an item that has the note cannot be used", async () => {
    const result = await cli(["continue", "16"], {
      ...LISTS,
      [DETAIL]: json(
        detail({
          id: ITEM.id,
          number: 16,
          status: "awaiting_input",
          inputRequest: inputRequest({ id: REQUEST_ID, state: "queued" }),
          startBlocker: "no_push",
          continuationWait: "held",
        }),
      ),
    });

    expect(result.stderr).toBe(
      "afktory: このタスクは、今は続けられません。\n  補足は受け取り済みです。リポジトリを使えないため続きはまだ始めません。\n",
    );
  });

  test("tells the state when the server refuses to continue", async () => {
    const result = await cli(["continue", "16"], {
      ...WAITING,
      [CONTINUE]: conflict("not_continuable"),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: このタスクは、今は続けられません。\n  今の状態: 入力待ち\n",
    ]);
  });

  test("tells how to start over when the folder of the work is gone", async () => {
    const result = await cli(["continue", "16"], {
      ...WAITING,
      [CONTINUE]: conflict("worktree_missing"),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: 作業のフォルダが見つからないため、続けられません。やり直してください。\n  やり直すには: afktory retry 16\n",
    ]);
  });

  test("tells to read the stop again when it changed", async () => {
    const result = await cli(["continue", "16"], {
      ...WAITING,
      [CONTINUE]: conflict("input_request_changed"),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: 入力待ちの中身が変わりました。もう一度確認してください。\n  何も変えていません。afktory show 16 で今の入力待ちの内容を読んでください。\n",
    ]);
  });

  test("fails on an answer it does not know", async () => {
    const result = await cli(["continue", "16"], {
      ...WAITING,
      [CONTINUE]: json({ error: "x" }, 500),
    });

    expect(result.code).toBe(1);
  });
});
