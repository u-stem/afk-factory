import { describe, expect, test } from "bun:test";

import type { EditOutcome } from "@/cli/editor";
import {
  cli,
  detail,
  fakeKeeper,
  json,
  jsonWithoutRecording,
  jsonWithoutStartAfter,
  noContent,
  product,
  summary,
} from "@/cli/fakes.test-support";

const ITEM = summary({
  id: "0192ce07-0000-7000-8000-000000000016",
  number: 16,
  title: "古いタイトル",
});

const CAUSE = summary({
  id: "0192ce07-0000-7000-8000-000000000012",
  number: 12,
  title: "原因のタスク",
  status: "done",
});

const ROUTES = {
  "GET /api/work-items": json({
    items: [ITEM],
    doneCount: 0,
    doneCountByProduct: {},
  }),
  "GET /api/products": json({
    items: [product({ id: "p-store", name: "ストア" })],
  }),
  [`PATCH /api/work-items/${ITEM.id}`]: noContent(),
};

// 更新の後に読み戻すタスクを、サーバーが記録した値で返す。
function recorded(over: Parameters<typeof detail>[0]) {
  return {
    ...ROUTES,
    [`GET /api/work-items/${ITEM.id}`]: json(
      detail({ id: ITEM.id, number: 16, title: "古いタイトル", ...over }),
    ),
  };
}

function patchBody(calls: readonly { method: string; body: unknown }[]) {
  return calls.find((call) => call.method === "PATCH")?.body;
}

// 端末で、エディタが決めた結果を返す入出力を作る。エディタに渡された最初の説明は、`shown` に記録する。
function withEditor(outcome: EditOutcome | ((initial: string) => EditOutcome)) {
  const shown: string[] = [];
  return {
    shown,
    overrides: {
      inIsTty: true,
      outIsTty: true,
      edit: async (initial: string) => {
        shown.push(initial);
        return typeof outcome === "function" ? outcome(initial) : outcome;
      },
    },
  };
}

const WITH_DESCRIPTION = {
  ...ROUTES,
  [`GET /api/work-items/${ITEM.id}`]: json(
    detail({ id: ITEM.id, number: 16, description: "今の説明\n" }),
  ),
};

describe("afktory edit --edit", () => {
  test("opens the editor on the current description and sends the new one", async () => {
    const { shown, overrides } = withEditor({
      kind: "ok",
      text: "新しい説明\n",
    });

    const result = await cli(
      ["edit", "16", "--edit"],
      WITH_DESCRIPTION,
      overrides,
    );

    expect([result.code, shown, patchBody(result.calls)]).toEqual([
      0,
      ["今の説明\n"],
      { description: "新しい説明" },
    ]);
  });

  test("says nothing changed and sends no request when the text is the same", async () => {
    const { overrides } = withEditor({ kind: "ok", text: "今の説明\n" });

    const result = await cli(
      ["edit", "16", "--edit"],
      WITH_DESCRIPTION,
      overrides,
    );

    expect([
      result.code,
      result.stdout,
      result.calls.some((call) => call.method === "PATCH"),
    ]).toEqual([0, "変更はありません。\n", false]);
  });

  test("sends the other fields when only the description is the same", async () => {
    const { overrides } = withEditor({ kind: "ok", text: "今の説明\n" });

    const result = await cli(
      ["edit", "16", "--edit", "--title", "新しいタイトル"],
      WITH_DESCRIPTION,
      overrides,
    );

    expect(patchBody(result.calls)).toEqual({ title: "新しいタイトル" });
  });

  test("clears the description when the editor saves nothing", async () => {
    const { overrides } = withEditor({ kind: "ok", text: "\n" });

    const result = await cli(
      ["edit", "16", "--edit"],
      WITH_DESCRIPTION,
      overrides,
    );

    expect(patchBody(result.calls)).toEqual({ description: "" });
  });

  test("keeps what was written when the server refuses it", async () => {
    const { overrides } = withEditor({ kind: "ok", text: "新しい説明\n" });
    const keeper = fakeKeeper("/tmp/a b/description.md");

    await cli(
      ["edit", "16", "--edit"],
      {
        ...WITH_DESCRIPTION,
        [`PATCH /api/work-items/${ITEM.id}`]: json(
          { errors: [{ field: "description", code: "too_long", max: 10000 }] },
          400,
        ),
      },
      { ...overrides, keepText: keeper.keepText },
    );

    expect(keeper.kept).toEqual(["新しい説明"]);
  });

  test("keeps nothing when the description was not changed", async () => {
    const { overrides } = withEditor({ kind: "ok", text: "今の説明\n" });
    const keeper = fakeKeeper("/tmp/a b/description.md");

    await cli(
      ["edit", "16", "--edit", "--title", "新しいタイトル"],
      {
        ...WITH_DESCRIPTION,
        [`PATCH /api/work-items/${ITEM.id}`]: json({}, 500),
      },
      { ...overrides, keepText: keeper.keepText },
    );

    expect(keeper.kept).toEqual([]);
  });

  test("gives the editor the description as it is stored, without cleaning it", async () => {
    const { shown, overrides } = withEditor((initial) => ({
      kind: "ok",
      text: initial,
    }));

    await cli(
      ["edit", "16", "--edit"],
      {
        ...ROUTES,
        [`GET /api/work-items/${ITEM.id}`]: json(
          detail({ id: ITEM.id, description: "a\u001b[2Jb" }),
        ),
      },
      overrides,
    );

    expect(shown).toEqual(["a\u001b[2Jb"]);
  });

  // 保存した説明が、洗うと変わる文字(CR、ソフトハイフン、ゼロ幅の空白、向きの分離)を持っていても、直さずに閉じれば、何も送らない。
  test.each([
    ["a carriage return", "a\r\nb"],
    ["a soft hyphen", "a\u00adb"],
    ["a zero-width space", "a\u200bb"],
    ["a bidi isolate", "a\u2066b\u2069c"],
  ])(
    "sends nothing when a description with %s is closed unchanged",
    async (_case, description) => {
      const { overrides } = withEditor((initial) => ({
        kind: "ok",
        text: initial,
      }));

      const result = await cli(
        ["edit", "16", "--edit"],
        {
          ...ROUTES,
          [`GET /api/work-items/${ITEM.id}`]: json(
            detail({ id: ITEM.id, description }),
          ),
        },
        overrides,
      );

      expect([
        result.stdout,
        result.calls.some((call) => call.method === "PATCH"),
      ]).toEqual(["変更はありません。\n", false]);
    },
  );

  test.each([
    ["no newline added", ""],
    ["an LF added by the editor", "\n"],
    ["a CRLF added by the editor", "\r\n"],
  ])(
    "takes a description with CRLF line ends as unchanged with %s",
    async (_case, added) => {
      const { overrides } = withEditor((initial) => ({
        kind: "ok",
        text: `${initial}${added}`,
      }));

      const result = await cli(
        ["edit", "16", "--edit"],
        {
          ...ROUTES,
          [`GET /api/work-items/${ITEM.id}`]: json(
            detail({ id: ITEM.id, description: "a\r\nb" }),
          ),
        },
        overrides,
      );

      expect(result.stdout).toBe("変更はありません。\n");
    },
  );

  test("keeps the characters that cleaning would remove in the lines that were not changed", async () => {
    const { overrides } = withEditor({
      kind: "ok",
      text: "a\u200bb\r\nd\n",
    });

    const result = await cli(
      ["edit", "16", "--edit"],
      {
        ...ROUTES,
        [`GET /api/work-items/${ITEM.id}`]: json(
          detail({ id: ITEM.id, description: "a\u200bb\r\nc" }),
        ),
      },
      overrides,
    );

    expect(patchBody(result.calls)).toEqual({ description: "a\u200bb\r\nd" });
  });

  test("does not open the editor on a description that changes the settings of the editor", async () => {
    const { shown, overrides } = withEditor({ kind: "ok", text: "x" });

    const result = await cli(
      ["edit", "16", "--edit"],
      {
        ...ROUTES,
        [`GET /api/work-items/${ITEM.id}`]: json(
          detail({
            id: ITEM.id,
            number: 16,
            description: "手順\n\nvim: set ts=4:\n",
          }),
        ),
      },
      overrides,
    );

    expect([
      result.code,
      shown,
      result.calls.some((call) => call.method === "PATCH"),
    ]).toEqual([1, [], false]);
  });

  test("names the lines and the other ways to read and replace the description", async () => {
    const { overrides } = withEditor({ kind: "ok", text: "x" });

    const result = await cli(
      ["edit", "16", "--edit"],
      {
        ...ROUTES,
        [`GET /api/work-items/${ITEM.id}`]: json(
          detail({
            id: ITEM.id,
            number: 16,
            description: "# -*- mode: sh -*-\n手順\nvim: set ts=4:\n",
          }),
        ),
      },
      overrides,
    );

    expect(result.stderr).toBe(
      [
        "afktory: 説明にエディタの設定を書き換える行があるので、エディタでは開きません。",
        "  該当: 1行目（Emacs のファイル変数）、3行目（vim の modeline）",
        "  別のエージェントが書いた説明かもしれません。modeline は開いたエディタの設定を書き換えます。",
        "  読むには afktory show 16、置き換えるには afktory edit 16 --description-file <パス> を使ってください。",
        "",
      ].join("\n"),
    );
  });

  test("opens the editor for an empty description of add and the like without checking", async () => {
    const { shown, overrides } = withEditor((initial) => ({
      kind: "ok",
      text: `${initial}新しい`,
    }));

    await cli(
      ["edit", "16", "--edit"],
      {
        ...ROUTES,
        [`GET /api/work-items/${ITEM.id}`]: json(
          detail({ id: ITEM.id, description: "" }),
        ),
      },
      overrides,
    );

    expect(shown).toEqual([""]);
  });

  test("exits with 1 and sends nothing when the editor returns at once", async () => {
    const { overrides } = withEditor({
      kind: "returned_early",
      command: "code",
    });

    const result = await cli(
      ["edit", "16", "--edit"],
      WITH_DESCRIPTION,
      overrides,
    );

    expect([
      result.code,
      result.stderr.split("\n").slice(0, 2),
      result.calls.some((call) => call.method === "PATCH"),
    ]).toEqual([
      1,
      [
        "afktory: エディタ code が開いてすぐに戻りました。何も送っていません。",
        '  ウィンドウを閉じるまで戻らない形で起動してください（例: EDITOR="code --wait"）。',
      ],
      false,
    ]);
  });

  test("does not open the editor for an item that cannot be found", async () => {
    const { shown, overrides } = withEditor({ kind: "ok", text: "x" });

    const result = await cli(
      ["edit", "99", "--edit"],
      WITH_DESCRIPTION,
      overrides,
    );

    expect([result.code, shown]).toEqual([1, []]);
  });

  test("exits with 1 when the item is gone before the editor opens", async () => {
    const { shown, overrides } = withEditor({ kind: "ok", text: "x" });

    const result = await cli(
      ["edit", "16", "--edit"],
      {
        ...ROUTES,
        [`GET /api/work-items/${ITEM.id}`]: json({ error: "Not Found" }, 404),
      },
      overrides,
    );

    expect([result.code, shown]).toEqual([1, []]);
  });

  test("refuses to open the editor when the input or the output is not a terminal", async () => {
    const result = await cli(["edit", "16", "--edit"], WITH_DESCRIPTION);

    expect([result.code, result.stderr.split("\n")[0], result.calls]).toEqual([
      1,
      "afktory: エディタを開けません。標準入力か標準出力が端末ではありません。",
      [],
    ]);
  });

  test.each([
    ["--description", ["--description", "x"]],
    ["--description-file", ["--description-file", "x.md"]],
  ])("exits with 2 when given with %s", async (_case, extra) => {
    const { shown, overrides } = withEditor({ kind: "ok", text: "x" });

    const result = await cli(
      ["edit", "16", "--edit", ...extra],
      WITH_DESCRIPTION,
      overrides,
    );

    expect([result.code, shown]).toEqual([2, []]);
  });
});

describe("afktory edit", () => {
  test("changes the title and names the new one", async () => {
    const result = await cli(
      ["edit", "16", "--title", "新しいタイトル"],
      ROUTES,
    );

    expect([result.code, result.stdout, patchBody(result.calls)]).toEqual([
      0,
      "AFK-16 「新しいタイトル」を更新しました。\n",
      { title: "新しいタイトル" },
    ]);
  });

  test("names the old title when only another field changes", async () => {
    const result = await cli(["edit", "16", "--kind", "不具合"], ROUTES);

    expect([result.stdout, patchBody(result.calls)]).toEqual([
      "AFK-16 「古いタイトル」を更新しました。\n",
      { kind: "bug" },
    ]);
  });

  test("sends only the fields that are given", async () => {
    const result = await cli(
      ["edit", "16", "--description", "説明", "--repo", "acme/web"],
      ROUTES,
    );

    expect(patchBody(result.calls)).toEqual({
      description: "説明",
      repository: "acme/web",
    });
  });

  test.each([
    "implementation",
    "requirements_first",
    "design_first",
    "requirements_design_first",
  ])("takes the pattern %s by its name", async (pattern) => {
    const result = await cli(["edit", "16", "--pattern", pattern], ROUTES);

    expect(patchBody(result.calls)).toEqual({ pattern });
  });

  test.each(["設計から始める", "通常"])(
    "does not take the name on the screen %s for the pattern",
    async (text) => {
      const result = await cli(["edit", "16", "--pattern", text], ROUTES);

      expect(result.code).toBe(2);
    },
  );

  test("exits with 2 for a pattern that is not one", async () => {
    const result = await cli(["edit", "16", "--pattern", "fast"], ROUTES);

    expect(result.code).toBe(2);
  });

  test("lists the error when the pattern is locked", async () => {
    const result = await cli(["edit", "16", "--pattern", "design_first"], {
      ...ROUTES,
      [`PATCH /api/work-items/${ITEM.id}`]: json(
        { errors: [{ field: "pattern", code: "locked" }] },
        400,
      ),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      expect.stringContaining("実装の前に: "),
    ]);
  });

  test("returns the pattern to the factory with --no-pattern", async () => {
    const result = await cli(["edit", "16", "--no-pattern"], ROUTES);

    expect(patchBody(result.calls)).toEqual({ returnPatternToFactory: true });
  });

  test("lists the error when the item is not one that the factory chooses for", async () => {
    const result = await cli(["edit", "16", "--no-pattern"], {
      ...ROUTES,
      [`PATCH /api/work-items/${ITEM.id}`]: json(
        {
          errors: [{ field: "returnPatternToFactory", code: "invalid_value" }],
        },
        400,
      ),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      expect.stringContaining(
        "実装の前に: ファクトリーに選ばせられるのは、画面、CLI、MCP、GitHub の Issue、監査、点検から追加した、機能、不具合、改善のタスクだけです。",
      ),
    ]);
  });

  test("takes the product by name", async () => {
    const result = await cli(["edit", "16", "--product", "ストア"], ROUTES);

    expect(patchBody(result.calls)).toEqual({ productId: "p-store" });
  });

  test("makes the product undecided with --no-product", async () => {
    const result = await cli(["edit", "16", "--no-product"], ROUTES);

    expect(patchBody(result.calls)).toEqual({ productId: null });
  });

  test("clears the repository with --no-repo", async () => {
    const result = await cli(["edit", "16", "--no-repo"], ROUTES);

    expect(patchBody(result.calls)).toEqual({ repository: null });
  });

  test("sets the cause by number, looking in the finished items too", async () => {
    const result = await cli(["edit", "16", "--caused-by", "12"], {
      ...ROUTES,
      "GET /api/work-items/done?limit=1000": json({
        items: [CAUSE],
        hasMore: false,
      }),
    });

    expect(patchBody(result.calls)).toEqual({ causedBy: CAUSE.id });
  });

  test("sets the cause by its full id without reading the lists", async () => {
    const result = await cli(["edit", "16", "--caused-by", CAUSE.id], {
      ...ROUTES,
      [`GET /api/work-items/${CAUSE.id}`]: json(
        detail({ id: CAUSE.id, number: 12 }),
      ),
    });

    expect(patchBody(result.calls)).toEqual({ causedBy: CAUSE.id });
  });

  test("sets the start time and shows it", async () => {
    const result = await cli(
      ["edit", "16", "--start-after", "2026-12-24 17:00"],
      recorded({ startAfter: "2026-12-24T08:00:00.000Z" }),
    );

    expect([patchBody(result.calls), result.stdout.split("\n")[1]]).toEqual([
      { startAfter: "2026-12-24T08:00:00.000Z" },
      "開始日時: 12月24日 17:00 から",
    ]);
  });

  test("removes the start time with --no-start-after", async () => {
    const result = await cli(
      ["edit", "16", "--no-start-after"],
      recorded({ startAfter: null }),
    );

    expect([result.code, result.stderr, patchBody(result.calls)]).toEqual([
      0,
      "",
      { startAfter: null },
    ]);
  });

  test("removes the start time through an old server that does not know it", async () => {
    const result = await cli(["edit", "16", "--no-start-after"], {
      ...ROUTES,
      [`GET /api/work-items/${ITEM.id}`]: jsonWithoutStartAfter(
        detail({ id: ITEM.id, number: 16 }),
      ),
    });

    expect([result.code, result.stderr]).toEqual([0, ""]);
  });

  test.each([
    ["todo", ["  すぐ保留にするには: afktory hold 16"]],
    ["running", ["  すぐ止めるには: afktory pause 16"]],
    ["on_hold", []],
  ] as const)(
    "fails when the server did not record the start time (%s)",
    async (status, remedy) => {
      const result = await cli(
        ["edit", "16", "--title", "新", "--start-after", "2026-12-24 17:00"],
        {
          ...ROUTES,
          [`GET /api/work-items/${ITEM.id}`]: jsonWithoutStartAfter(
            detail({ id: ITEM.id, number: 16, title: "古いタイトル", status }),
          ),
        },
      );

      expect([
        result.code,
        result.stdout.includes("開始日時"),
        result.stderr,
      ]).toEqual([
        1,
        false,
        [
          "afktory: 開始日時の変更を依頼しましたが、AFK-16 「古いタイトル」に記録されませんでした。",
          ...remedy,
          "  サーバーが古いバージョンのままの可能性があります。git pull の後はサーバーを再起動してください（bun start）。",
          "",
        ].join("\n"),
      ]);
    },
  );

  test("gives no way to stop the item when the start time was not removed", async () => {
    const result = await cli(
      ["edit", "16", "--no-start-after"],
      recorded({ startAfter: "2026-12-24T08:00:00.000Z" }),
    );

    expect([result.code, result.stderr.includes("afktory hold")]).toEqual([
      1,
      false,
    ]);
  });

  test("tells that the start time is not confirmed when the item cannot be read back", async () => {
    const result = await cli(
      ["edit", "16", "--start-after", "2026-12-24 17:00"],
      {
        ...ROUTES,
        [`GET /api/work-items/${ITEM.id}`]: json({ error: "Not Found" }, 404),
      },
    );

    expect([result.code, result.stdout, result.stderr]).toEqual([
      0,
      expect.not.stringContaining("開始日時"),
      "タスクを読み戻せなかったので、開始日時が変わったかは確認していません。afktory show で確認してください。\n",
    ]);
  });

  test("removes the cause with --no-caused-by", async () => {
    const result = await cli(["edit", "16", "--no-caused-by"], ROUTES);

    expect(patchBody(result.calls)).toEqual({ causedBy: null });
  });

  test("changes the kind and removes the cause together", async () => {
    const result = await cli(
      ["edit", "16", "--kind", "feature", "--no-caused-by"],
      ROUTES,
    );

    expect(patchBody(result.calls)).toEqual({
      kind: "feature",
      causedBy: null,
    });
  });

  test("changes nothing when the cause cannot be found", async () => {
    const result = await cli(["edit", "16", "--caused-by", "99"], {
      ...ROUTES,
      "GET /api/work-items/done?limit=1000": json({
        items: [],
        hasMore: false,
      }),
    });

    expect([
      result.code,
      result.calls.some((call) => call.method === "PATCH"),
    ]).toEqual([1, false]);
  });

  test("lists the error of the cause with its name", async () => {
    const result = await cli(["edit", "16", "--caused-by", "12"], {
      ...ROUTES,
      "GET /api/work-items/done?limit=1000": json({
        items: [CAUSE],
        hasMore: false,
      }),
      [`PATCH /api/work-items/${ITEM.id}`]: json(
        { errors: [{ field: "causedBy", code: "invalid_value" }] },
        400,
      ),
    });

    expect(result.stderr).toContain("原因のタスク: ");
  });

  test("tells how to remove the cause when the kind leaves a bug with it", async () => {
    const result = await cli(["edit", "16", "--kind", "feature"], {
      ...ROUTES,
      [`PATCH /api/work-items/${ITEM.id}`]: json(
        { errors: [{ field: "causedBy", code: "locked" }] },
        400,
      ),
    });

    expect(result.stderr).toContain(
      "原因のタスク: 原因のタスクを外してから、種別を変えてください。（--no-caused-by で外せます）",
    );
  });

  test("reads the description from the standard input", async () => {
    const result = await cli(
      ["edit", "16", "--description-file", "-"],
      ROUTES,
      {
        readStdin: async () => ({ kind: "ok", text: "from stdin" }),
      },
    );

    expect(patchBody(result.calls)).toEqual({ description: "from stdin" });
  });

  test("lists the errors of the rules and exits with 1", async () => {
    const result = await cli(["edit", "16", "--product", "ストア"], {
      ...ROUTES,
      [`PATCH /api/work-items/${ITEM.id}`]: json(
        { errors: [{ field: "productId", code: "locked" }] },
        400,
      ),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      [
        "afktory: 入力に誤りがあります。",
        "  プロダクト: 進行中、一時停止、入力待ち、確認待ちの間と、調査の結果が出た後は変えられません。",
        "",
      ].join("\n"),
    ]);
  });

  test("exits with 1 when the item is gone", async () => {
    const result = await cli(["edit", "16", "--title", "x"], {
      ...ROUTES,
      [`PATCH /api/work-items/${ITEM.id}`]: json({ error: "Not Found" }, 404),
    });

    expect(result.code).toBe(1);
  });

  test.each([
    ["nothing to change", ["edit", "16"]],
    [
      "both a product and --no-product",
      ["edit", "16", "--product", "ストア", "--no-product"],
    ],
    [
      "both a repository and --no-repo",
      ["edit", "16", "--repo", "a/b", "--no-repo"],
    ],
    [
      "both a pattern and --no-pattern",
      ["edit", "16", "--pattern", "design_first", "--no-pattern"],
    ],
    [
      "both a cause and --no-caused-by",
      ["edit", "16", "--caused-by", "12", "--no-caused-by"],
    ],
    [
      "both a start time and --no-start-after",
      ["edit", "16", "--start-after", "12-24 17:00", "--no-start-after"],
    ],
    ["an unknown kind", ["edit", "16", "--kind", "epic"]],
  ])("exits with 2 for %s", async (_case, argv) => {
    const result = await cli(argv, ROUTES);

    expect(result.code).toBe(2);
  });
});

describe("afktory edit --recording", () => {
  test("turns the choice on and shows it", async () => {
    const result = await cli(
      ["edit", "16", "--recording"],
      recorded({ recording: true }),
    );

    expect([
      result.code,
      patchBody(result.calls),
      result.stdout.split("\n")[1],
    ]).toEqual([0, { recording: true }, "録画を残す: 有効"]);
  });

  // 直していない欄を出すと、いっしょに変わったように見えるため。
  test("does not show the choice of Docker, which it did not change", async () => {
    const result = await cli(
      ["edit", "16", "--recording"],
      recorded({ kind: "setup", docker: true, recording: true }),
    );

    expect(result.stdout).not.toContain("Docker");
  });

  test("turns the choice off with --no-recording", async () => {
    const result = await cli(
      ["edit", "16", "--no-recording"],
      recorded({ recording: false }),
    );

    expect([result.code, result.stderr, patchBody(result.calls)]).toEqual([
      0,
      "",
      { recording: false },
    ]);
  });

  test("leaves the choice out of the body when it is not given", async () => {
    const result = await cli(["edit", "16", "--title", "新"], ROUTES);

    expect(patchBody(result.calls)).toEqual({ title: "新" });
  });

  test("refuses both options at once", async () => {
    const result = await cli(
      ["edit", "16", "--recording", "--no-recording"],
      ROUTES,
    );

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      2,
      "afktory: --recording と --no-recording はどちらか一方だけ付けてください。",
    ]);
  });

  test("fails with the remedy when an old server did not record the choice", async () => {
    const result = await cli(["edit", "16", "--title", "新", "--recording"], {
      ...ROUTES,
      [`GET /api/work-items/${ITEM.id}`]: jsonWithoutRecording(
        detail({ id: ITEM.id, number: 16, title: "古いタイトル" }),
      ),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      [
        "afktory: 「録画を残す」の変更を依頼しましたが、AFK-16 「古いタイトル」に記録されませんでした。",
        "  すぐ保留にするには: afktory hold 16",
        "  サーバーが古いバージョンのままの可能性があります。git pull の後はサーバーを再起動してください（bun start）。",
        "",
      ].join("\n"),
    ]);
  });

  test("turns the choice off through an old server that does not know it", async () => {
    const result = await cli(["edit", "16", "--no-recording"], {
      ...ROUTES,
      [`GET /api/work-items/${ITEM.id}`]: jsonWithoutRecording(
        detail({ id: ITEM.id, number: 16 }),
      ),
    });

    expect([result.code, result.stderr]).toEqual([0, ""]);
  });

  test("names both values when the item cannot be read back", async () => {
    const result = await cli(
      ["edit", "16", "--recording", "--no-start-after"],
      {
        ...ROUTES,
        [`GET /api/work-items/${ITEM.id}`]: json({ error: "Not Found" }, 404),
      },
    );

    expect(result.stderr).toBe(
      "タスクを読み戻せなかったので、開始日時と「録画を残す」が変わったかは確認していません。afktory show で確認してください。\n",
    );
  });

  test("tells that the choice is locked after the item started", async () => {
    const result = await cli(["edit", "16", "--recording"], {
      ...ROUTES,
      [`PATCH /api/work-items/${ITEM.id}`]: json(
        { errors: [{ field: "recording", code: "locked" }] },
        400,
      ),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      [
        "afktory: 入力に誤りがあります。",
        "  録画を残す: 変えられるのは、着手待ちと保留の間だけです。",
        "",
      ].join("\n"),
    ]);
  });
});
