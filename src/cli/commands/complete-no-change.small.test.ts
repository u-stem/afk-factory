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
const COMPLETE = `POST /api/work-items/${ITEM.id}/complete-no-change`;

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

describe("afktory complete-no-change", () => {
  test("completes the item and says so", async () => {
    const result = await cli(["complete-no-change", "16"], {
      ...WAITING,
      [COMPLETE]: noContent(),
    });

    expect([result.code, result.stdout]).toEqual([
      0,
      "AFK-16 「ログインを直す」を変更不要で完了にしました。\n",
    ]);
  });

  test("sends the stop that the detail showed", async () => {
    const result = await cli(["complete-no-change", "16"], {
      ...WAITING,
      [COMPLETE]: noContent(),
    });

    expect(result.calls.at(-1)?.body).toEqual({
      inputRequestId: REQUEST_ID,
      closeIssue: false,
    });
  });

  describe("for an item from an Issue", () => {
    const FROM_ISSUE: Record<string, Route> = {
      ...LISTS,
      [DETAIL]: json(
        detail({
          id: ITEM.id,
          number: 16,
          status: "awaiting_input",
          inputRequest: inputRequest({ id: REQUEST_ID }),
          issue: {
            repository: "acme/blog",
            number: 12,
            url: "https://github.com/acme/blog/issues/12",
            changes: null,
          },
        }),
      ),
      [COMPLETE]: noContent(),
    };

    test("closes the Issue too by default", async () => {
      const result = await cli(["complete-no-change", "16"], FROM_ISSUE);

      expect(result.calls.at(-1)?.body).toEqual({
        inputRequestId: REQUEST_ID,
        closeIssue: true,
      });
    });

    test("says that the Issue will be closed", async () => {
      const result = await cli(["complete-no-change", "16"], FROM_ISSUE);

      expect(result.stdout).toBe(
        "AFK-16 「ログインを直す」を変更不要で完了にしました。元の Issue も閉じます。\n",
      );
    });

    test("keeps the Issue open with --keep-issue", async () => {
      const result = await cli(
        ["complete-no-change", "16", "--keep-issue"],
        FROM_ISSUE,
      );

      expect(result.calls.at(-1)?.body).toEqual({
        inputRequestId: REQUEST_ID,
        closeIssue: false,
      });
    });
  });

  test("exits with 2 when no item is given", async () => {
    const result = await cli(["complete-no-change"], WAITING);

    expect(result.code).toBe(2);
  });

  test("exits with 1 when the item is gone before the detail", async () => {
    const result = await cli(["complete-no-change", "16"], {
      ...LISTS,
      [DETAIL]: json({ error: "Not Found" }, 404),
    });

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "afktory: このタスクは見つかりません。",
    ]);
  });

  test("exits with 1 when the item is gone before the request", async () => {
    const result = await cli(["complete-no-change", "16"], {
      ...WAITING,
      [COMPLETE]: json({ error: "Not Found" }, 404),
    });

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "afktory: このタスクは見つかりません。",
    ]);
  });

  test("refuses an item that does not wait for input, and says its state", async () => {
    const result = await cli(["complete-no-change", "16"], {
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
      "afktory: このタスクは、今は変更不要で完了にできません。\n  今の状態: 失敗\n",
    ]);
  });

  test("does not ask the server for an item that does not wait for input", async () => {
    const result = await cli(["complete-no-change", "16"], {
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

  test("refuses an item that has the note already, without asking the server", async () => {
    const result = await cli(["complete-no-change", "16"], {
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
      "afktory: このタスクは、今は変更不要で完了にできません。\n  補足は受け取り済みです。実行の枠が空くと続きを始めます。\n",
    ]);
  });

  test("tells why the factory does not go on yet to an item that has the note already", async () => {
    const result = await cli(["complete-no-change", "16"], {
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
      "afktory: このタスクは、今は変更不要で完了にできません。\n  補足は受け取り済みです。更新の準備のため続きはまだ始めません。終わると始めます。\n",
    );
  });

  test("tells the state when the server says it cannot be completed", async () => {
    const result = await cli(["complete-no-change", "16"], {
      ...WAITING,
      [COMPLETE]: conflict("not_completable"),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: このタスクは、今は変更不要で完了にできません。\n  今の状態: 入力待ち\n",
    ]);
  });

  test("tells to read the stop again when the stop changed", async () => {
    const result = await cli(["complete-no-change", "16"], {
      ...WAITING,
      [COMPLETE]: conflict("input_request_changed"),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: 入力待ちの中身が変わりました。もう一度確認してください。\n  何も変えていません。afktory show 16 で今の入力待ちの内容を読んでください。\n",
    ]);
  });

  test("tells what to do when a change is left in the work folder", async () => {
    const result = await cli(["complete-no-change", "16"], {
      ...WAITING,
      [COMPLETE]: conflict("work_changed"),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: 作業のフォルダにエージェントの変更が残っています。変更を破棄するときは「中止」を選んでください。\n  何も変えていません。続けるときは afktory continue 16、破棄するときは afktory cancel 16 を実行してください。\n",
    ]);
  });

  test("treats a reason that it does not know as not completable", async () => {
    const result = await cli(["complete-no-change", "16"], {
      ...WAITING,
      [COMPLETE]: conflict("something_new"),
    });

    expect(result.stderr.split("\n")[0]).toBe(
      "afktory: このタスクは、今は変更不要で完了にできません。",
    );
  });
});
