import { describe, expect, test } from "bun:test";

import {
  cli,
  DESIGN_SAMPLE,
  detail,
  json,
  noContent,
  REQUIREMENTS_SAMPLE,
  type Route,
  run,
  summary,
} from "@/cli/fakes.test-support";

const ITEM = summary({
  id: "0192ce07-0000-7000-8000-000000000016",
  number: 16,
  title: "ログインを直す",
  status: "failed",
});
const OTHER = summary({
  id: "0192ce07-0000-7000-8000-000000000012",
  number: 12,
  title: "別のタスク",
});

const THIRD = summary({
  id: "0192ce07-0000-7000-8000-000000000020",
  number: 20,
  title: "三つ目のタスク",
});

const LISTS: Record<string, Route> = {
  "GET /api/work-items": json({
    items: [ITEM, OTHER, THIRD],
    doneCount: 0,
    doneCountByProduct: {},
  }),
  "GET /api/work-items/done?limit=1000": json({ items: [], hasMore: false }),
};

describe("the commands that change the status", () => {
  test.each([
    ["hold", "AFK-16 「ログインを直す」を保留にしました。\n"],
    ["release", "AFK-16 「ログインを直す」の保留を解きました。\n"],
    ["pause", "AFK-16 「ログインを直す」を一時停止しました。\n"],
    ["resume", "AFK-16 「ログインを直す」の再開を受け付けました。\n"],
    ["cancel", "AFK-16 「ログインを直す」を中止しました。\n"],
    ["uncancel", "AFK-16 「ログインを直す」の中止を元に戻しました。\n"],
    [
      "retry",
      "AFK-16 「ログインを直す」をやり直します。着手待ちに戻しました。\n",
    ],
  ])("%s tells what was done", async (action, stdout) => {
    const result = await cli([action, "16"], {
      ...LISTS,
      [`POST /api/work-items/${ITEM.id}/${action}`]: noContent(),
    });

    expect([result.code, result.stdout]).toEqual([0, stdout]);
  });

  test("puts a check before what was done on a terminal", async () => {
    const result = await cli(
      ["hold", "16"],
      { ...LISTS, [`POST /api/work-items/${ITEM.id}/hold`]: noContent() },
      { outIsTty: true, env: { NO_COLOR: "1" } },
    );

    expect(result.stdout).toBe(
      "✓ AFK-16 「ログインを直す」を保留にしました。\n",
    );
  });

  test.each([
    ["hold", "保留を解くには: afktory release 16\n"],
    ["pause", "続けるには: afktory resume 16\n"],
    ["cancel", "元に戻すには: afktory uncancel 16\n"],
  ])("%s writes the next step to the standard error", async (action, hint) => {
    const result = await cli([action, "16"], {
      ...LISTS,
      [`POST /api/work-items/${ITEM.id}/${action}`]: noContent(),
    });

    expect(result.stderr).toBe(hint);
  });

  test("dims the next step and paints its command when the standard error is a terminal", async () => {
    const result = await cli(
      ["hold", "16"],
      {
        ...LISTS,
        [`POST /api/work-items/${ITEM.id}/hold`]: noContent(),
      },
      { errIsTty: true },
    );

    expect(result.stderr).toBe(
      "\u001b[2m保留を解くには: \u001b[22m\u001b[36mafktory release 16\u001b[39m\n",
    );
  });

  test("does not color the next step when only the standard output is a terminal", async () => {
    const result = await cli(
      ["hold", "16"],
      {
        ...LISTS,
        [`POST /api/work-items/${ITEM.id}/hold`]: noContent(),
      },
      { outIsTty: true },
    );

    expect(result.stderr).toBe("保留を解くには: afktory release 16\n");
  });

  test.each(["release", "resume", "uncancel", "retry"])(
    "%s writes nothing to the standard error",
    async (action) => {
      const result = await cli([action, "16"], {
        ...LISTS,
        [`POST /api/work-items/${ITEM.id}/${action}`]: noContent(),
      });

      expect(result.stderr).toBe("");
    },
  );

  test.each([
    "hold",
    "release",
    "pause",
    "resume",
    "cancel",
    "uncancel",
    "retry",
  ])("%s sends an empty JSON body", async (action) => {
    const result = await cli([action, "16"], {
      ...LISTS,
      [`POST /api/work-items/${ITEM.id}/${action}`]: noContent(),
    });

    expect(result.calls.at(-1)?.body).toEqual({});
  });

  test("tells the status when the item cannot be changed now", async () => {
    const result = await cli(["hold", "16"], {
      ...LISTS,
      [`POST /api/work-items/${ITEM.id}/hold`]: json(
        { error: "Conflict", reason: "not_holdable" },
        409,
      ),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      [
        "afktory: このタスクは、今は保留にできません。",
        "  今の状態: 失敗",
        "",
      ].join("\n"),
    ]);
  });

  test.each([
    [
      "a reason of another operation",
      { error: "Conflict", reason: "not_pausable" },
    ],
    ["no reason", { error: "Conflict" }],
  ])(
    "words the failure from the command, whatever reason the server gives (%s)",
    async (_case, body) => {
      const result = await cli(["hold", "16"], {
        ...LISTS,
        [`POST /api/work-items/${ITEM.id}/hold`]: json(body, 409),
      });

      expect(result.stderr.split("\n")[0]).toBe(
        "afktory: このタスクは、今は保留にできません。",
      );
    },
  );

  test("exits with 1 when the item is gone", async () => {
    const result = await cli(["pause", "16"], {
      ...LISTS,
      [`POST /api/work-items/${ITEM.id}/pause`]: json(
        { error: "Not Found" },
        404,
      ),
    });

    expect(result.code).toBe(1);
  });
});

describe("resume, given an item that waits for the approval of a design", () => {
  const PAUSED = summary({
    id: "0192ce07-0000-7000-8000-000000000031",
    number: 31,
    title: "設計を待つタスク",
    status: "paused",
  });
  const REFUSED = json({ error: "Conflict", reason: "not_resumable" }, 409);

  function routes(runs: Route): Record<string, Route> {
    return {
      "GET /api/work-items": json({
        items: [PAUSED, OTHER],
        doneCount: 0,
        doneCountByProduct: {},
      }),
      "GET /api/work-items/done?limit=1000": json({
        items: [],
        hasMore: false,
      }),
      [`POST /api/work-items/${PAUSED.id}/resume`]: REFUSED,
      [`GET /api/work-items/${PAUSED.id}/runs`]: runs,
    };
  }

  const WAITING = json({
    items: [
      run({
        result: "paused",
        pauseReason: "design_review",
        design: DESIGN_SAMPLE,
        resumeRequested: false,
      }),
    ],
  });

  test("says that the design waits for the approval on the screen", async () => {
    const result = await cli(["resume", "31"], routes(WAITING));

    expect([result.code, result.stderr]).toEqual([
      1,
      [
        "afktory: このタスクは設計の確認を待っています。",
        "  承認は、画面の「この設計で進める」で行います",
        "",
      ].join("\n"),
    ]);
  });

  test("says that the approval also takes the requirements of an earlier run that nobody approved", async () => {
    const result = await cli(
      ["resume", "31"],
      routes(
        json({
          items: [
            run({
              id: "run-2",
              attempt: 2,
              result: "paused",
              pauseReason: "design_review",
              design: DESIGN_SAMPLE,
              designRedo: { note: "Smaller", entry: "screen" },
              resumeRequested: false,
            }),
            run({
              id: "run-1",
              attempt: 1,
              result: "canceled",
              requirements: REQUIREMENTS_SAMPLE,
            }),
          ],
        }),
      ),
    );

    expect(result.stderr).toBe(
      [
        "afktory: このタスクは設計の確認を待っています。",
        "  承認は、画面の「この設計で進める」で行います。承認すると、要件と設計の両方を承認します。",
        "",
      ].join("\n"),
    );
  });

  test("drops the subject when the line carries the name of the item", async () => {
    const result = await cli(["resume", "31", "12"], {
      ...routes(WAITING),
      [`POST /api/work-items/${OTHER.id}/resume`]: noContent(),
    });

    expect(result.stderr.split("\n")[0]).toBe(
      "afktory: AFK-31 「設計を待つタスク」: 設計の確認を待っています。（承認は、画面の「この設計で進める」で行います）",
    );
  });

  test("does not say that the design waits for an approval when there is no design to approve", async () => {
    const result = await cli(
      ["resume", "31"],
      routes(
        json({
          items: [
            run({
              result: "paused",
              pauseReason: "design_review",
              resumeRequested: false,
              design: null,
            }),
          ],
        }),
      ),
    );

    expect(result.stderr.split("\n")[0]).toBe(
      "afktory: このタスクは、今は再開できません。",
    );
  });

  test.each([
    [
      "a pause of the user",
      json({ items: [run({ result: "paused", pauseReason: "user" })] }),
    ],
    [
      "a design that a person approved",
      json({
        items: [
          run({
            result: "paused",
            pauseReason: "design_review",
            resumeRequested: true,
          }),
        ],
      }),
    ],
    ["an item that is gone", json({ error: "Not Found" }, 404)],
  ])("keeps the usual words for %s", async (_case, runs) => {
    const result = await cli(["resume", "31"], routes(runs));

    expect(result.stderr.split("\n")[0]).toBe(
      "afktory: このタスクは、今は再開できません。",
    );
  });

  test("keeps the usual words for an item that is not paused", async () => {
    const result = await cli(["resume", "16"], {
      ...LISTS,
      [`POST /api/work-items/${ITEM.id}/resume`]: REFUSED,
    });

    expect(result.stderr.split("\n")[0]).toBe(
      "afktory: このタスクは、今は再開できません。",
    );
  });
});

describe("resume, given an item that waits for the approval of requirements", () => {
  const PAUSED = summary({
    id: "0192ce07-0000-7000-8000-000000000031",
    number: 31,
    title: "要件を待つタスク",
    status: "paused",
  });
  const routes = (runs: Route): Record<string, Route> => ({
    "GET /api/work-items": json({
      items: [PAUSED, OTHER],
      doneCount: 0,
      doneCountByProduct: {},
    }),
    "GET /api/work-items/done?limit=1000": json({
      items: [],
      hasMore: false,
    }),
    [`POST /api/work-items/${PAUSED.id}/resume`]: json(
      { error: "Conflict", reason: "not_resumable" },
      409,
    ),
    [`GET /api/work-items/${PAUSED.id}/runs`]: runs,
  });
  const WAITING = json({
    items: [
      run({
        result: "paused",
        pauseReason: "requirements_review",
        requirements: REQUIREMENTS_SAMPLE,
        resumeRequested: false,
      }),
    ],
  });

  test("says that the requirements wait for the approval on the screen", async () => {
    const result = await cli(["resume", "31"], routes(WAITING));

    expect([result.code, result.stderr]).toEqual([
      1,
      [
        "afktory: このタスクは要件の確認を待っています。",
        "  承認は、画面の「この要件で進める」で行います",
        "",
      ].join("\n"),
    ]);
  });

  test("does not say that the requirements wait for an approval when there are no requirements to approve", async () => {
    const result = await cli(
      ["resume", "31"],
      routes(
        json({
          items: [
            run({
              result: "paused",
              pauseReason: "requirements_review",
              resumeRequested: false,
              requirements: null,
            }),
          ],
        }),
      ),
    );

    expect(result.stderr.split("\n")[0]).toBe(
      "afktory: このタスクは、今は再開できません。",
    );
  });
});

describe("resume, given an item that waits for the approval of changes to the workflow files", () => {
  const PAUSED = summary({
    id: "0192ce07-0000-7000-8000-000000000032",
    number: 32,
    title: "ワークフローを待つタスク",
    status: "paused",
  });
  const routes = (): Record<string, Route> => ({
    "GET /api/work-items": json({
      items: [PAUSED, OTHER],
      doneCount: 0,
      doneCountByProduct: {},
    }),
    "GET /api/work-items/done?limit=1000": json({
      items: [],
      hasMore: false,
    }),
    [`POST /api/work-items/${PAUSED.id}/resume`]: json(
      { error: "Conflict", reason: "not_resumable" },
      409,
    ),
    [`GET /api/work-items/${PAUSED.id}/runs`]: json({
      items: [
        run({
          result: "paused",
          pauseReason: "ci_files_changed",
          resumeRequested: false,
        }),
      ],
    }),
  });

  test("says that the changes wait for the approval on the screen", async () => {
    const result = await cli(["resume", "32"], routes());

    expect([result.code, result.stderr]).toEqual([
      1,
      [
        "afktory: このタスクはワークフローの変更の確認を待っています。",
        "  承認は、画面の「承認して進める」で行います",
        "",
      ].join("\n"),
    ]);
  });
});

describe("retry of an item split into children", () => {
  const refused = () =>
    json({ error: "Conflict", reason: "split_not_retryable" }, 409);

  test("says why it is refused and what to do instead", async () => {
    const result = await cli(["retry", "16"], {
      ...LISTS,
      [`POST /api/work-items/${ITEM.id}/retry`]: refused(),
    });

    expect([result.code, result.stdout, result.stderr]).toEqual([
      1,
      "",
      "afktory: サブタスクに分けたタスクはやり直せません。\n  サブタスクをやり直すか、新しいタスクを追加してください。\n",
    ]);
  });

  test("names the item when several items are given", async () => {
    const result = await cli(["retry", "16", "12"], {
      ...LISTS,
      [`POST /api/work-items/${ITEM.id}/retry`]: refused(),
      [`POST /api/work-items/${OTHER.id}/retry`]: noContent(),
    });

    expect(result.stderr.split("\n")[0]).toBe(
      "afktory: AFK-16 「ログインを直す」: サブタスクに分けたタスクはやり直せません。（サブタスクをやり直すか、新しいタスクを追加してください。）",
    );
  });
});

describe("the commands that change the status, given several items", () => {
  const POSTS = {
    ...LISTS,
    [`POST /api/work-items/${ITEM.id}/hold`]: noContent(),
    [`POST /api/work-items/${OTHER.id}/hold`]: noContent(),
    [`POST /api/work-items/${THIRD.id}/hold`]: noContent(),
  };

  const conflict = () =>
    json({ error: "Conflict", reason: "not_holdable" }, 409);

  test("tells each item and one next step for all of them", async () => {
    const result = await cli(["hold", "16", "12"], POSTS);

    expect([result.code, result.stdout, result.stderr]).toEqual([
      0,
      [
        "AFK-16 「ログインを直す」を保留にしました。",
        "AFK-12 「別のタスク」を保留にしました。",
        "",
      ].join("\n"),
      "保留を解くには: afktory release 16 12\n",
    ]);
  });

  test("changes the items in the order given", async () => {
    const result = await cli(["hold", "12", "16"], POSTS);

    expect(
      result.calls
        .filter((call) => call.method === "POST")
        .map((call) => call.path),
    ).toEqual([
      `/api/work-items/${OTHER.id}/hold`,
      `/api/work-items/${ITEM.id}/hold`,
    ]);
  });

  test("changes an item named twice once", async () => {
    const result = await cli(["hold", "16", "AFK-16"], POSTS);

    expect(result.calls.filter((call) => call.method === "POST")).toHaveLength(
      1,
    );
  });

  test("changes nothing when one of the items cannot be found", async () => {
    const result = await cli(["hold", "16", "12", "99"], POSTS);

    expect([
      result.code,
      result.calls.filter((call) => call.method === "POST"),
      result.stderr.split("\n")[0],
    ]).toEqual([
      1,
      [],
      "afktory: 指定を解けないタスクがあるので何も変えていません。",
    ]);
  });

  test("goes on after an item that cannot be changed and says so at the end", async () => {
    const result = await cli(["hold", "16", "12"], {
      ...POSTS,
      [`POST /api/work-items/${ITEM.id}/hold`]: conflict(),
    });

    expect([result.code, result.stdout, result.stderr]).toEqual([
      1,
      "AFK-12 「別のタスク」を保留にしました。\n",
      [
        "afktory: AFK-16 「ログインを直す」: 今は保留にできません。（今の状態: 失敗）",
        "保留を解くには: afktory release 12",
        "afktory: 2件のうち1件ができませんでした。",
        "",
      ].join("\n"),
    ]);
  });

  test("writes only the line of each item when none could be changed", async () => {
    const result = await cli(["hold", "16", "12"], {
      ...POSTS,
      [`POST /api/work-items/${ITEM.id}/hold`]: conflict(),
      [`POST /api/work-items/${OTHER.id}/hold`]: json({ error: "x" }, 404),
    });

    expect([result.code, result.stdout, result.stderr]).toEqual([
      1,
      "",
      [
        "afktory: AFK-16 「ログインを直す」: 今は保留にできません。（今の状態: 失敗）",
        "afktory: AFK-12 「別のタスク」: 見つかりません。（別の画面で削除されたかもしれません。）",
        "",
      ].join("\n"),
    ]);
  });

  test("stops and says how many were left when the server does not answer properly", async () => {
    const result = await cli(["hold", "16", "12", "20"], {
      ...POSTS,
      [`POST /api/work-items/${OTHER.id}/hold`]: json({ error: "x" }, 500),
    });

    expect([
      result.code,
      result.calls.filter((call) => call.method === "POST"),
      result.stderr,
    ]).toEqual([
      1,
      [
        expect.objectContaining({ path: `/api/work-items/${ITEM.id}/hold` }),
        expect.objectContaining({ path: `/api/work-items/${OTHER.id}/hold` }),
      ],
      expect.stringContaining(
        "ここで止めました。残りの1件には何もしていません。",
      ),
    ]);
  });

  test("still shows how to undo the items done before the server stopped answering", async () => {
    const result = await cli(["hold", "16", "12", "20"], {
      ...POSTS,
      [`POST /api/work-items/${OTHER.id}/hold`]: json({ error: "x" }, 500),
    });

    expect(result.stderr.split("\n")[0]).toBe(
      "保留を解くには: afktory release 16",
    );
  });

  test("does not mention the rest when the last item is the one that fails", async () => {
    const result = await cli(["hold", "16", "12"], {
      ...POSTS,
      [`POST /api/work-items/${OTHER.id}/hold`]: json({ error: "x" }, 500),
    });

    expect(result.stderr).not.toContain("ここで止めました");
  });
});

describe("afktory delete", () => {
  test("deletes the item and shows the command to bring it back", async () => {
    const result = await cli(["delete", "16"], {
      ...LISTS,
      [`DELETE /api/work-items/${ITEM.id}`]: noContent(),
    });

    expect([result.code, result.stdout, result.stderr]).toEqual([
      0,
      "AFK-16 「ログインを直す」を削除しました。\n",
      `30日の間は戻せます: afktory restore ${ITEM.id}\n`,
    ]);
  });

  test("deletes several items and shows one command that brings them all back", async () => {
    const result = await cli(["delete", "16", "12"], {
      ...LISTS,
      [`DELETE /api/work-items/${ITEM.id}`]: noContent(),
      [`DELETE /api/work-items/${OTHER.id}`]: noContent(),
    });

    expect([result.code, result.stdout, result.stderr]).toEqual([
      0,
      [
        "AFK-16 「ログインを直す」を削除しました。",
        "AFK-12 「別のタスク」を削除しました。",
        "",
      ].join("\n"),
      `30日の間は戻せます: afktory restore ${ITEM.id} ${OTHER.id}\n`,
    ]);
  });

  test("brings back only the items that were deleted", async () => {
    const result = await cli(["delete", "16", "12"], {
      ...LISTS,
      [`DELETE /api/work-items/${ITEM.id}`]: json({ error: "Not Found" }, 404),
      [`DELETE /api/work-items/${OTHER.id}`]: noContent(),
    });

    expect(result.stderr.split("\n")[1]).toBe(
      `30日の間は戻せます: afktory restore ${OTHER.id}`,
    );
  });

  test("still shows the command that brings back the items deleted before the server stopped answering", async () => {
    const result = await cli(["delete", "16", "12"], {
      ...LISTS,
      [`DELETE /api/work-items/${ITEM.id}`]: noContent(),
      [`DELETE /api/work-items/${OTHER.id}`]: json({ error: "x" }, 500),
    });

    expect(result.stderr.split("\n")[0]).toBe(
      `30日の間は戻せます: afktory restore ${ITEM.id}`,
    );
  });

  test("exits with 1 when the item is gone", async () => {
    const result = await cli(["delete", "16"], {
      ...LISTS,
      [`DELETE /api/work-items/${ITEM.id}`]: json({ error: "Not Found" }, 404),
    });

    expect(result.code).toBe(1);
  });
});

describe("afktory restore", () => {
  const ROUTES: Record<string, Route> = {
    [`POST /api/work-items/${ITEM.id}/restore`]: noContent(),
    [`GET /api/work-items/${ITEM.id}`]: json(
      detail({ id: ITEM.id, number: 16, title: "ログインを直す" }),
    ),
  };

  test("restores the item and names it", async () => {
    const result = await cli(["restore", ITEM.id], ROUTES);

    expect([result.code, result.stdout]).toEqual([
      0,
      "AFK-16 「ログインを直す」を元に戻しました。\n",
    ]);
  });

  test("names the item by its id when it cannot be read back", async () => {
    const result = await cli(["restore", ITEM.id], {
      ...ROUTES,
      [`GET /api/work-items/${ITEM.id}`]: json({ error: "Not Found" }, 404),
    });

    expect(result.stdout).toBe(`${ITEM.id}を元に戻しました。\n`);
  });

  test("succeeds when the server cannot be reached to read the name back", async () => {
    const result = await cli(["restore", ITEM.id], {
      ...ROUTES,
      [`GET /api/work-items/${ITEM.id}`]: () => {
        throw Object.assign(new Error("closed"), { code: "ECONNRESET" });
      },
    });

    expect([result.code, result.stdout]).toEqual([
      0,
      `${ITEM.id}を元に戻しました。\n`,
    ]);
  });

  test.each([
    ["a number", "16"],
    ["the start of an id", "0192ce07"],
  ])("asks for a full id when given %s", async (_case, text) => {
    const result = await cli(["restore", text], ROUTES);

    expect([result.code, result.calls]).toEqual([2, []]);
  });

  test("restores several items and names each", async () => {
    const result = await cli(["restore", ITEM.id, OTHER.id], {
      ...ROUTES,
      [`POST /api/work-items/${OTHER.id}/restore`]: noContent(),
      [`GET /api/work-items/${OTHER.id}`]: json(
        detail({ id: OTHER.id, number: 12, title: "別のタスク" }),
      ),
    });

    expect([result.code, result.stdout]).toEqual([
      0,
      [
        "AFK-16 「ログインを直す」を元に戻しました。",
        "AFK-12 「別のタスク」を元に戻しました。",
        "",
      ].join("\n"),
    ]);
  });

  test("names the argument that is not a full id", async () => {
    const result = await cli(["restore", ITEM.id, "0192ce07", "16"], ROUTES);

    expect(result.stderr.split("\n")[0]).toBe(
      "afktory: 完全な ID ではない指定があります: 0192ce07、16",
    );
  });

  test("restores an id once when it is named in both cases", async () => {
    const result = await cli(
      ["restore", ITEM.id, ITEM.id.toUpperCase()],
      ROUTES,
    );

    expect(result.calls.filter((call) => call.method === "POST")).toHaveLength(
      1,
    );
  });

  test("sends the id in lower case", async () => {
    const result = await cli(["restore", ITEM.id.toUpperCase()], ROUTES);

    expect(result.calls[0]?.path).toBe(`/api/work-items/${ITEM.id}/restore`);
  });

  test("restores an id named twice once", async () => {
    const result = await cli(["restore", ITEM.id, ITEM.id], ROUTES);

    expect(result.calls.filter((call) => call.method === "POST")).toHaveLength(
      1,
    );
  });

  test("restores nothing when one of several is not a full id", async () => {
    const result = await cli(["restore", ITEM.id, "16"], ROUTES);

    expect([result.code, result.calls]).toEqual([2, []]);
  });

  test("goes on after an id that cannot be restored and names it", async () => {
    const result = await cli(["restore", OTHER.id, ITEM.id], {
      ...ROUTES,
      [`POST /api/work-items/${OTHER.id}/restore`]: json(
        { error: "Not Found" },
        404,
      ),
    });

    expect([result.code, result.stdout, result.stderr]).toEqual([
      1,
      "AFK-16 「ログインを直す」を元に戻しました。\n",
      [
        `afktory: ${OTHER.id}: 見つかりません。（削除してから30日が過ぎたか、もとから削除していないタスクです。）`,
        "afktory: 2件のうち1件ができませんでした。",
        "",
      ].join("\n"),
    ]);
  });

  test("exits with 1 when the item cannot be restored", async () => {
    const result = await cli(["restore", ITEM.id], {
      [`POST /api/work-items/${ITEM.id}/restore`]: json(
        { error: "Not Found" },
        404,
      ),
    });

    expect(result.code).toBe(1);
  });
});

describe("afktory move", () => {
  test("puts the item at the top", async () => {
    const result = await cli(["move", "16", "--top"], {
      ...LISTS,
      [`POST /api/work-items/${ITEM.id}/move`]: noContent(),
    });

    expect([result.stdout, result.calls.at(-1)?.body]).toEqual([
      "AFK-16 「ログインを直す」を先頭に移しました。\n",
      { afterId: null },
    ]);
  });

  test("puts the item after another one", async () => {
    const result = await cli(["move", "16", "--after", "12"], {
      ...LISTS,
      [`POST /api/work-items/${ITEM.id}/move`]: noContent(),
    });

    expect([result.stdout, result.calls.at(-1)?.body]).toEqual([
      "AFK-16 「ログインを直す」を AFK-12 の後ろに移しました。\n",
      { afterId: OTHER.id },
    ]);
  });

  test("exits with 1 when the item to put it after is gone", async () => {
    const result = await cli(["move", "16", "--after", "12"], {
      ...LISTS,
      [`POST /api/work-items/${ITEM.id}/move`]: json(
        { error: "Conflict" },
        409,
      ),
    });

    expect(result.code).toBe(1);
  });

  test("exits with 1 when the item is gone", async () => {
    const result = await cli(["move", "16", "--top"], {
      ...LISTS,
      [`POST /api/work-items/${ITEM.id}/move`]: json(
        { error: "Not Found" },
        404,
      ),
    });

    expect(result.code).toBe(1);
  });

  test.each([
    ["neither --after nor --top", ["move", "16"]],
    ["both --after and --top", ["move", "16", "--after", "12", "--top"]],
    ["the same item", ["move", "16", "--after", "16"]],
  ])("exits with 2 for %s", async (_case, argv) => {
    const result = await cli(argv, LISTS);

    expect(result.code).toBe(2);
  });
});
