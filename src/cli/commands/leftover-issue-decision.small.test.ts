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
  title: "並べ替えを足す",
  status: "done",
});
const DECIDE = `POST /api/work-items/${ITEM.id}/leftover-issue`;

function routes(answer: Route): Record<string, Route> {
  return {
    "GET /api/work-items": json({
      items: [],
      doneCount: 1,
      doneCountByProduct: {},
    }),
    "GET /api/work-items/done?limit=1000": json({
      items: [ITEM],
      hasMore: false,
    }),
    [DECIDE]: answer,
  };
}

function conflict(reason: string): Response {
  return json({ error: "Conflict", reason }, 409);
}

describe("afktory close-issue", () => {
  test("asks the server to close the Issue", async () => {
    const result = await cli(["close-issue", "16"], routes(noContent()));

    expect(result.calls.at(-1)?.body).toEqual({ action: "close" });
  });

  test("tells only that the request was accepted, and how to check it", async () => {
    const result = await cli(["close-issue", "16"], routes(noContent()));

    expect([result.code, result.stdout, result.stderr]).toEqual([
      0,
      "AFK-16 「並べ替えを足す」の元の Issue を閉じる依頼を受け付けました。\n",
      "閉じ終えると知らせが消えます。afktory show 16 で確認してください。\n",
    ]);
  });

  test("tells how to go on with an Issue in another repository", async () => {
    const result = await cli(
      ["close-issue", "16"],
      routes(conflict("issue_in_other_repository")),
    );

    expect([result.code, result.stdout, result.stderr]).toEqual([
      1,
      "",
      "afktory: 元の Issue は PR と違うリポジトリにあるので、ファクトリーからは閉じられません。\n" +
        "  何も変えていません。閉じるなら GitHub で、残すなら afktory keep-issue 16 です。\n",
    ]);
  });
});

describe("afktory keep-issue", () => {
  test("asks the server to keep the Issue", async () => {
    const result = await cli(["keep-issue", "16"], routes(noContent()));

    expect(result.calls.at(-1)?.body).toEqual({ action: "keep" });
  });

  test("tells that the Issue is not told again", async () => {
    const result = await cli(["keep-issue", "16"], routes(noContent()));

    expect([result.code, result.stdout]).toEqual([
      0,
      "AFK-16 「並べ替えを足す」の元の Issue を開いたまま残します。今後は知らせません。\n",
    ]);
  });
});

describe.each(["close-issue", "keep-issue"])("afktory %s", (command) => {
  test("exits with 2 when no item is given", async () => {
    const result = await cli([command], routes(noContent()));

    expect(result.code).toBe(2);
  });

  test("exits with 1 when the item is gone", async () => {
    const result = await cli(
      [command, "16"],
      routes(json({ error: "Not Found" }, 404)),
    );

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "afktory: このタスクは見つかりません。",
    ]);
  });

  test("tells to read the item when there is nothing to decide", async () => {
    const result = await cli(
      [command, "16"],
      routes(conflict("issue_not_decidable")),
    );

    expect([result.code, result.stderr]).toEqual([
      1,
      "afktory: このタスクの元の Issue は、今は閉じるか残すかを選べません。\n" +
        "  何も変えていません。afktory show 16 で今の状態を読んでください。\n",
    ]);
  });
});
