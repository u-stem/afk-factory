import { describe, expect, test } from "bun:test";

import { cli, json, type Route, summary } from "@/cli/fakes.test-support";

const ITEM = summary({
  id: "0192ce07-0000-7000-8000-000000000016",
  number: 16,
  title: "検索ボックスを足す",
  kind: "feature",
  status: "done",
});

const AUDIT_ID = "0192ce07-0000-7000-8000-000000000021";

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

const POST = `POST /api/work-items/${ITEM.id}/audit`;

function conflict(reason: string): Response {
  return json({ error: "Conflict", reason }, 409);
}

describe("afktory request-audit", () => {
  test("asks for the audit and names the item that it added", async () => {
    const result = await cli(["request-audit", "16"], {
      ...ROUTES,
      [POST]: json({ id: AUDIT_ID, number: 21 }, 201),
    });

    expect([result.code, result.stdout]).toEqual([
      0,
      "AFK-16 「検索ボックスを足す」の PR の監査を AFK-21 として追加しました。\n",
    ]);
  });

  test("sends an empty body", async () => {
    const result = await cli(["request-audit", "16"], {
      ...ROUTES,
      [POST]: json({ id: AUDIT_ID, number: 21 }, 201),
    });

    expect(result.calls.at(-1)?.body).toEqual({});
  });

  test("exits with 1 when the item is gone at the moment of the request", async () => {
    const result = await cli(["request-audit", "16"], {
      ...ROUTES,
      [POST]: json({ error: "Not Found" }, 404),
    });

    expect(result.code).toBe(1);
  });

  test("exits with 2 when no item is given", async () => {
    const result = await cli(["request-audit"], ROUTES);

    expect(result.code).toBe(2);
  });

  test.each([
    ["not_auditable", "このタスクの PR は、今は監査できません。"],
    ["already_audited", "このタスクの PR はすでに監査しています。"],
    [
      "repository_not_registered",
      "PR のリポジトリの登録先を1つに決められないので監査できません。",
    ],
    [
      "records_unreadable",
      "監査に添える記録を読めなかったので、監査を追加できませんでした。",
    ],
  ])("says why it was refused (%s)", async (reason, text) => {
    const result = await cli(["request-audit", "16"], {
      ...ROUTES,
      [POST]: conflict(reason),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      `afktory: ${text}\n  何も追加していません。afktory show 16 で今の状態を読んでください。\n`,
    ]);
  });
});
