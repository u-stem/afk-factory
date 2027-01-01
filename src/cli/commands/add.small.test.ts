import { describe, expect, test } from "bun:test";

import type { WorkItemDetail } from "@/cli/client";
import type { EditOutcome } from "@/cli/editor";
import {
  cli,
  detail,
  fakeIo,
  fakeKeeper,
  json,
  jsonWithoutRecording,
  jsonWithoutStartAfter,
  product,
  type Route,
  summary,
} from "@/cli/fakes.test-support";
import { descriptionTemplate } from "@/shared/description-template";

const NEW_ID = "0192ce07-0000-7000-8000-0000000000aa";
const STORE = product({ id: "p-store", name: "ストア" });
const CAUSE_ID = "0192ce07-0000-7000-8000-000000000012";
const BLOG = product({ id: "p-blog", name: "Blog" });

// 足したタスクを読み戻したときの答えは、頼んだとおりに足せたサーバーのものにする。`added` で、食い違うサーバーを作る。
function routes(
  products = [STORE, BLOG],
  added: Partial<WorkItemDetail> = {},
): Record<string, Route> {
  return {
    "GET /api/products": json({ items: products }),
    "POST /api/work-items": json({ id: NEW_ID }, 201),
    [`GET /api/work-items/${NEW_ID}`]: json(
      detail({
        id: NEW_ID,
        number: 27,
        title: "ログインを直す",
        source: "cli",
        ...added,
      }),
    ),
  };
}

const BODY = {
  title: "ログインを直す",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
  source: "cli",
  hold: false,
};

describe("afktory add", () => {
  test("indents the line of the screen under the check on a terminal", async () => {
    const result = await cli(["add", "ログインを直す"], routes(), {
      outIsTty: true,
      env: { NO_COLOR: "1" },
    });

    expect(result.stdout.split("\n").slice(0, 2)).toEqual([
      "✓ AFK-27 「ログインを直す」を追加しました（機能、着手待ち）。",
      `  画面: http://127.0.0.1:23500/items/${NEW_ID}`,
    ]);
  });

  test("adds an item and names it with its number", async () => {
    const result = await cli(["add", "ログインを直す"], routes());

    expect([result.code, result.stdout]).toEqual([
      0,
      [
        "AFK-27 「ログインを直す」を追加しました（機能、着手待ち）。",
        `画面: http://127.0.0.1:23500/items/${NEW_ID}`,
        "",
      ].join("\n"),
    ]);
  });

  test("sends the body with the CLI as the entry", async () => {
    const result = await cli(["add", "ログインを直す"], routes());

    expect(result.calls.find((call) => call.method === "POST")?.body).toEqual(
      BODY,
    );
  });

  test("joins words that are not quoted into one title", async () => {
    const result = await cli(["add", "ログインを", "直す"], routes());

    expect(result.calls.find((call) => call.method === "POST")?.body).toEqual({
      ...BODY,
      title: "ログインを 直す",
    });
  });

  test.each([
    ["the API name", "bug", "bug"],
    ["the name on the screen", "改善", "chore"],
  ])("takes the kind by %s", async (_case, text, kind) => {
    const result = await cli(["add", "t", "--kind", text], routes());

    expect(
      result.calls.find((call) => call.method === "POST")?.body,
    ).toMatchObject({ kind });
  });

  test.each([
    "implementation",
    "requirements_first",
    "design_first",
    "requirements_design_first",
  ])("takes the pattern %s by its name", async (pattern) => {
    const result = await cli(["add", "t", "--pattern", pattern], routes());

    expect(
      result.calls.find((call) => call.method === "POST")?.body,
    ).toMatchObject({ pattern });
  });

  test("does not take a name on the screen for the pattern", async () => {
    const result = await cli(
      ["add", "t", "--pattern", "設計から始める"],
      routes(),
    );

    expect(result.code).toBe(2);
  });

  test("says that the factory chooses the documents of an item that waits for its judgement", async () => {
    const result = await cli(
      ["add", "ログインを直す"],
      routes(undefined, { patternJudgementPending: true }),
    );

    expect(result.stdout).toContain(
      "実装の前に: 書く文書を、着手の前にファクトリーが選びます（自分で選ぶには: afktory edit 27 --pattern <パターン>）\n",
    );
  });

  test("says nothing about the factory's choice for an item that does not wait for it", async () => {
    const result = await cli(["add", "ログインを直す"], routes());

    expect(result.stdout).not.toContain("ファクトリーが選びます");
  });

  test("sends no pattern when none is given", async () => {
    const result = await cli(["add", "t"], routes());

    expect(
      result.calls.find((call) => call.method === "POST")?.body,
    ).not.toHaveProperty("pattern");
  });

  test("lists the error of a pattern that the kind cannot choose", async () => {
    const result = await cli(
      ["add", "t", "--kind", "setup", "--pattern", "design_first"],
      {
        ...routes(),
        "POST /api/work-items": json(
          { errors: [{ field: "pattern", code: "invalid_value" }] },
          400,
        ),
      },
    );

    expect([result.code, result.stderr]).toEqual([
      1,
      [
        "afktory: 入力に誤りがあります。",
        "  実装の前に: この種別では選べません。",
        "",
      ].join("\n"),
    ]);
  });

  test("sends the id of the cause that is given by number", async () => {
    const result = await cli(
      ["add", "t", "--kind", "bug", "--caused-by", "12"],
      {
        ...routes(),
        "GET /api/work-items": json({
          items: [],
          doneCount: 1,
          doneCountByProduct: {},
        }),
        "GET /api/work-items/done?limit=1000": json({
          items: [summary({ id: CAUSE_ID, number: 12, status: "done" })],
          hasMore: false,
        }),
      },
    );

    expect(
      result.calls.find((call) => call.method === "POST")?.body,
    ).toMatchObject({ kind: "bug", causedBy: CAUSE_ID });
  });

  test("adds nothing when the cause cannot be found", async () => {
    const result = await cli(
      ["add", "t", "--kind", "bug", "--caused-by", "99"],
      {
        ...routes(),
        "GET /api/work-items": json({
          items: [],
          doneCount: 0,
          doneCountByProduct: {},
        }),
        "GET /api/work-items/done?limit=1000": json({
          items: [],
          hasMore: false,
        }),
      },
    );

    expect([
      result.code,
      result.calls.some((call) => call.method === "POST"),
    ]).toEqual([1, false]);
  });

  test("lists the error of the cause with its name", async () => {
    const result = await cli(["add", "t", "--caused-by", CAUSE_ID], {
      ...routes(),
      [`GET /api/work-items/${CAUSE_ID}`]: json(detail({ id: CAUSE_ID })),
      "POST /api/work-items": json(
        { errors: [{ field: "causedBy", code: "invalid_value" }] },
        400,
      ),
    });

    expect(result.stderr).toContain("原因のタスク: ");
  });

  test("leaves the cause out of the body when it is not given", async () => {
    const result = await cli(["add", "t"], routes());

    expect(
      result.calls.find((call) => call.method === "POST")?.body,
    ).not.toHaveProperty("causedBy");
  });

  test("sends the start time and shows it", async () => {
    const startAfter = "2026-12-24T08:00:00.000Z";

    const result = await cli(
      ["add", "t", "--start-after", "12-24 17:00"],
      routes(undefined, { startAfter }),
    );

    expect([
      result.code,
      result.calls.find((call) => call.method === "POST")?.body,
      result.stdout.split("\n")[1],
    ]).toEqual([
      0,
      expect.objectContaining({ startAfter }),
      "開始日時: 12月24日 17:00 から",
    ]);
  });

  test("leaves the start time out of the body when it is not given", async () => {
    const result = await cli(["add", "t"], routes());

    expect(
      result.calls.find((call) => call.method === "POST")?.body,
    ).not.toHaveProperty("startAfter");
  });

  test("adds nothing when the start time cannot be read", async () => {
    const result = await cli(
      ["add", "t", "--start-after", "tomorrow"],
      routes(),
    );

    expect([
      result.code,
      result.calls.some((call) => call.method === "POST"),
      result.stderr.split("\n")[0],
    ]).toEqual([2, false, "afktory: 開始日時を読めません: tomorrow"]);
  });

  test("adds the item on hold", async () => {
    const result = await cli(
      ["add", "t", "--hold"],
      routes(undefined, { status: "on_hold" }),
    );

    expect(result.stdout).toContain("（機能、保留）");
  });

  test("sends the hold flag", async () => {
    const result = await cli(["add", "t", "--hold"], routes());

    expect(
      result.calls.find((call) => call.method === "POST")?.body,
    ).toMatchObject({ hold: true });
  });

  test("picks the only product when none is given, and says so on the standard error", async () => {
    const result = await cli(["add", "t"], routes([STORE]));

    expect(result.stderr).toBe(
      "プロダクト: ストア（プロダクトが1つだけなので選びました）\n",
    );
  });

  test("keeps the note of a product that was picked off the standard output", async () => {
    const result = await cli(["add", "t"], routes([STORE]));

    expect(result.stdout).not.toContain("プロダクト");
  });

  test("does not pick a product when there are several", async () => {
    const result = await cli(["add", "t"], routes());

    expect(
      result.calls.find((call) => call.method === "POST")?.body,
    ).toMatchObject({ productId: null });
  });

  test("takes the product by name", async () => {
    const result = await cli(["add", "t", "--product", "blog"], routes());

    expect(result.stdout.split("\n")[1]).toBe("プロダクト: Blog");
  });

  test("leaves the product undecided with --no-product", async () => {
    const result = await cli(["add", "t", "--no-product"], routes([STORE]));

    expect(
      result.calls.find((call) => call.method === "POST")?.body,
    ).toMatchObject({ productId: null });
  });

  test("sends the repository", async () => {
    const result = await cli(
      ["add", "t", "--product", "ストア", "--repo", "acme/web"],
      routes(),
    );

    expect(
      result.calls.find((call) => call.method === "POST")?.body,
    ).toMatchObject({ productId: "p-store", repository: "acme/web" });
  });

  test("sends the description given on the command line", async () => {
    const result = await cli(["add", "t", "--description", "詳しく"], routes());

    expect(
      result.calls.find((call) => call.method === "POST")?.body,
    ).toMatchObject({ description: "詳しく" });
  });

  test("reads the description from a file", async () => {
    const { io } = fakeIo();
    const result = await cli(
      ["add", "t", "--description-file", "spec.md"],
      routes(),
      {
        readFile: async (path) => ({ kind: "ok", text: `from ${path}` }),
        timeZone: io.timeZone,
      },
    );

    expect(
      result.calls.find((call) => call.method === "POST")?.body,
    ).toMatchObject({ description: "from spec.md" });
  });

  test("reads the description from the standard input with a dash", async () => {
    const result = await cli(
      ["add", "t", "--description-file", "-"],
      routes(),
      {
        readStdin: async () => ({ kind: "ok", text: "from stdin" }),
      },
    );

    expect(
      result.calls.find((call) => call.method === "POST")?.body,
    ).toMatchObject({ description: "from stdin" });
  });

  test("tells how to end the input when the standard input is a terminal", async () => {
    const result = await cli(
      ["add", "t", "--description-file", "-"],
      routes(),
      {
        inIsTty: true,
        readStdin: async () => ({ kind: "ok", text: "typed" }),
      },
    );

    expect(result.stderr).toBe(
      "標準入力から説明を読みます。終えるには Ctrl-D を押してください。\n",
    );
  });

  test("exits with 1 when the description file cannot be read", async () => {
    const result = await cli(
      ["add", "t", "--description-file", "gone.md"],
      routes(),
    );

    expect([result.code, result.stderr]).toEqual([
      1,
      [
        "afktory: 説明のファイルを読めません: gone.md",
        "  パスと読む権限を確認してください。",
        "",
      ].join("\n"),
    ]);
  });

  test("prints the id, the number and the status with --json", async () => {
    const result = await cli(["add", "t", "--json"], routes());

    expect(JSON.parse(result.stdout)).toEqual({
      id: NEW_ID,
      number: 27,
      status: "todo",
    });
  });

  test("names the item by its id when it cannot be read back", async () => {
    const result = await cli(["add", "t"], {
      ...routes(),
      [`GET /api/work-items/${NEW_ID}`]: json({ error: "Not Found" }, 404),
    });

    expect([result.code, result.stdout]).toEqual([
      0,
      [
        `「t」(${NEW_ID})を追加しました（機能）。`,
        `画面: http://127.0.0.1:23500/items/${NEW_ID}`,
        "",
      ].join("\n"),
    ]);
  });

  test("lists the errors of the rules and exits with 1", async () => {
    const result = await cli(["add", "t"], {
      ...routes(),
      "POST /api/work-items": json(
        {
          errors: [
            { field: "title", code: "too_long", max: 200 },
            { field: "repository", code: "invalid_value" },
          ],
        },
        400,
      ),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      [
        "afktory: 入力に誤りがあります。",
        "  タイトル: 200文字以内で入力してください。",
        "  リポジトリ: このリポジトリは選べません。選び直してください。",
        "",
      ].join("\n"),
    ]);
  });

  test.each([
    ["no title", ["add"]],
    ["an unknown kind", ["add", "t", "--kind", "epic"]],
    ["the review kind", ["add", "t", "--kind", "review"]],
    [
      "the review kind by its name on the screen",
      ["add", "t", "--kind", "レビュー"],
    ],
    [
      "both a description and a file",
      ["add", "t", "--description", "a", "--description-file", "b"],
    ],
    [
      "both a product and --no-product",
      ["add", "t", "--product", "ストア", "--no-product"],
    ],
    ["an unknown pattern", ["add", "t", "--pattern", "fast"]],
    ["an unknown option", ["add", "t", "--bogus"]],
  ])("exits with 2 for %s", async (_case, argv) => {
    const result = await cli(argv, routes());

    expect(result.code).toBe(2);
  });
});

// 端末で、エディタが決めた結果を返す入出力を作る。エディタに渡された最初の説明は、`shown` に記録する。
function withEditor(outcome: EditOutcome) {
  const shown: string[] = [];
  return {
    shown,
    overrides: {
      inIsTty: true,
      outIsTty: true,
      edit: async (initial: string) => {
        shown.push(initial);
        return outcome;
      },
    },
  };
}

describe("afktory add --edit", () => {
  test("opens the editor on the template and sends what was written", async () => {
    const { shown, overrides } = withEditor({
      kind: "ok",
      text: "## 背景\n\n文言が分かりにくい。\n\n",
    });

    const result = await cli(["add", "t", "--edit"], routes(), overrides);

    expect([
      result.code,
      shown,
      result.calls.find((call) => call.method === "POST")?.body,
    ]).toEqual([
      0,
      [descriptionTemplate("feature")],
      { ...BODY, title: "t", description: "## 背景\n\n文言が分かりにくい。" },
    ]);
  });

  test("opens the editor on the template of the chosen kind", async () => {
    const { shown, overrides } = withEditor({ kind: "ok", text: "x" });

    await cli(["add", "t", "--kind", "bug", "--edit"], routes(), overrides);

    expect(shown).toEqual([descriptionTemplate("bug")]);
  });

  test("sends the written sections without the hints and the empty sections", async () => {
    const { overrides } = withEditor({
      kind: "ok",
      text: [
        "## 目的",
        "<!-- 何を、なぜ変えるか。 -->",
        "ログインを直す",
        "",
        "## 受け入れ条件",
        "<!-- できたと言える条件を確認できる形で1つずつ。 -->",
        "",
      ].join("\n"),
    });

    const result = await cli(["add", "t", "--edit"], routes(), overrides);

    expect(result.calls.find((call) => call.method === "POST")?.body).toEqual({
      ...BODY,
      title: "t",
      description: "## 目的\nログインを直す",
    });
  });

  test("adds the item without a description when the template is saved untouched", async () => {
    const { overrides } = withEditor({
      kind: "ok",
      text: `${descriptionTemplate("feature")}\n`,
    });

    const result = await cli(["add", "t", "--edit"], routes(), overrides);

    expect(result.calls.find((call) => call.method === "POST")?.body).toEqual({
      ...BODY,
      title: "t",
      description: "",
    });
  });

  test("adds the item without a description when the editor saves nothing", async () => {
    const { overrides } = withEditor({ kind: "ok", text: "\n" });

    const result = await cli(["add", "t", "-e"], routes(), overrides);

    expect(result.calls.find((call) => call.method === "POST")?.body).toEqual({
      ...BODY,
      title: "t",
      description: "",
    });
  });

  test("opens the editor after the product has been checked", async () => {
    const { shown, overrides } = withEditor({ kind: "ok", text: "x" });

    const result = await cli(
      ["add", "t", "--edit", "--product", "なし"],
      routes(),
      overrides,
    );

    expect([result.code, shown]).toEqual([1, []]);
  });

  test("adds nothing when the editor returns at once", async () => {
    const { overrides } = withEditor({
      kind: "returned_early",
      command: "code",
    });

    const result = await cli(["add", "t", "--edit"], routes(), overrides);

    expect([
      result.code,
      result.stderr.split("\n")[0],
      result.calls.some((call) => call.method === "POST"),
    ]).toEqual([
      1,
      "afktory: エディタ code が開いてすぐに戻りました。何も送っていません。",
      false,
    ]);
  });

  test("adds nothing when the editor fails", async () => {
    const { overrides } = withEditor({
      kind: "failed",
      command: "vi",
      exitCode: 1,
    });

    const result = await cli(["add", "t", "--edit"], routes(), overrides);

    expect([
      result.code,
      result.stderr.split("\n")[0],
      result.calls.some((call) => call.method === "POST"),
    ]).toEqual([
      1,
      "afktory: エディタ vi が終了コード 1 で終わりました。",
      false,
    ]);
  });

  test("keeps what was written when the server refuses it", async () => {
    const { overrides } = withEditor({ kind: "ok", text: "書いた説明\n" });
    const keeper = fakeKeeper("/tmp/a b/description.md");

    await cli(
      ["add", "t", "--edit"],
      {
        ...routes(),
        "POST /api/work-items": json(
          { errors: [{ field: "description", code: "too_long", max: 10000 }] },
          400,
        ),
      },
      { ...overrides, keepText: keeper.keepText },
    );

    expect(keeper.kept).toEqual(["書いた説明"]);
  });

  test.each([
    [
      "where it is and how to send it again",
      "/tmp/a b/description.md",
      "書いた説明を、ファイルに残しました。もう一度送るときは、--edit の代わりに --description-file '/tmp/a b/description.md' を付けてください。",
    ],
    [
      "that it could not be kept",
      undefined,
      "書いた説明を、ファイルに残せませんでした。",
    ],
  ])("tells %s", async (_case, path, line) => {
    const { overrides } = withEditor({ kind: "ok", text: "書いた説明\n" });

    const result = await cli(
      ["add", "t", "--edit"],
      { ...routes(), "POST /api/work-items": json({}, 500) },
      { ...overrides, keepText: fakeKeeper(path).keepText },
    );

    expect(result.stderr.split("\n")[0]).toBe(line);
  });

  test("still says to look first when the item may have been added", async () => {
    const { overrides } = withEditor({ kind: "ok", text: "書いた説明\n" });

    const result = await cli(
      ["add", "t", "--edit"],
      {
        ...routes(),
        "POST /api/work-items": () => {
          throw new Error("The socket connection was closed unexpectedly.");
        },
      },
      { ...overrides, keepText: fakeKeeper("/tmp/description.md").keepText },
    );

    expect(result.stderr).toMatch(
      /もう一度送るときは、[\s\S]*変更の操作はサーバー側で完了している可能性があります。/,
    );
  });

  test("keeps nothing when nothing was written", async () => {
    const { overrides } = withEditor({ kind: "ok", text: "\n" });
    const keeper = fakeKeeper("/tmp/a b/description.md");

    await cli(
      ["add", "t", "--edit"],
      { ...routes(), "POST /api/work-items": json({}, 500) },
      { ...overrides, keepText: keeper.keepText },
    );

    expect(keeper.kept).toEqual([]);
  });

  test("keeps nothing when the item was added", async () => {
    const { overrides } = withEditor({ kind: "ok", text: "書いた説明\n" });
    const keeper = fakeKeeper("/tmp/a b/description.md");

    await cli(["add", "t", "--edit"], routes(), {
      ...overrides,
      keepText: keeper.keepText,
    });

    expect(keeper.kept).toEqual([]);
  });

  test("refuses to open the editor when the input or the output is not a terminal", async () => {
    const result = await cli(["add", "t", "--edit"], routes());

    expect([result.code, result.calls]).toEqual([1, []]);
  });

  test.each([
    ["--description", ["--description", "x"]],
    ["--description-file", ["--description-file", "x.md"]],
  ])("exits with 2 when given with %s", async (_case, extra) => {
    const { shown, overrides } = withEditor({ kind: "ok", text: "x" });

    const result = await cli(
      ["add", "t", "--edit", ...extra],
      routes(),
      overrides,
    );

    expect([result.code, shown]).toEqual([2, []]);
  });
});

describe("afktory add reading back what the server recorded", () => {
  test("shows the status the server recorded, not the one asked for", async () => {
    const result = await cli(
      ["add", "t", "--kind", "bug"],
      routes(undefined, { kind: "chore", status: "running" }),
    );

    expect(result.stdout.split("\n")[0]).toBe(
      "AFK-27 「ログインを直す」を追加しました（改善、進行中）。",
    );
  });

  test("fails with the remedy when the server did not hold the item", async () => {
    const result = await cli(["add", "t", "--hold"], routes());

    expect([result.code, result.stdout, result.stderr]).toEqual([
      1,
      [
        "AFK-27 「ログインを直す」を追加しました（機能、着手待ち）。",
        `画面: http://127.0.0.1:23500/items/${NEW_ID}`,
        "",
      ].join("\n"),
      [
        "afktory: 保留での追加を依頼しましたが、AFK-27 「ログインを直す」は「着手待ち」になりました。",
        "  自動進行が有効だと、このまま着手されることがあります。",
        "  すぐ保留にするには: afktory hold 27",
        "  サーバーが古いバージョンのままの可能性があります。git pull の後はサーバーを再起動してください（bun start）。",
        "",
      ].join("\n"),
    ]);
  });

  test("adds an item through an old server that does not know the start time", async () => {
    const result = await cli(["add", "t"], {
      ...routes(),
      [`GET /api/work-items/${NEW_ID}`]: jsonWithoutStartAfter(
        detail({ id: NEW_ID, number: 27, source: "cli" }),
      ),
    });

    expect([result.code, result.stderr]).toEqual([0, ""]);
  });

  test("fails with the remedy when the server did not record the start time", async () => {
    const result = await cli(["add", "t", "--start-after", "12-24 17:00"], {
      ...routes(),
      [`GET /api/work-items/${NEW_ID}`]: jsonWithoutStartAfter(
        detail({
          id: NEW_ID,
          number: 27,
          title: "ログインを直す",
          source: "cli",
        }),
      ),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      [
        "afktory: 開始日時の設定を依頼しましたが、AFK-27 「ログインを直す」には設定されませんでした。",
        "  すぐ保留にするには: afktory hold 27",
        "  サーバーが古いバージョンのままの可能性があります。git pull の後はサーバーを再起動してください（bun start）。",
        "",
      ].join("\n"),
    ]);
  });

  test("gives no remedy for a missing start time of an item on hold", async () => {
    const result = await cli(
      ["add", "t", "--hold", "--start-after", "12-24 17:00"],
      routes(undefined, { status: "on_hold" }),
    );

    expect(result.stderr).not.toContain("afktory hold");
  });

  test("tells how to stop an item that already started", async () => {
    const result = await cli(
      ["add", "t", "--hold"],
      routes(undefined, { status: "running" }),
    );

    expect(result.stderr).toContain("すぐ止めるには: afktory pause 27");
  });

  test("gives no remedy for a status that cannot be held or paused", async () => {
    const result = await cli(
      ["add", "t", "--hold"],
      routes(undefined, { status: "failed" }),
    );

    expect(result.stderr).not.toContain("すぐ");
  });

  test("fails when the entry was not recorded as the CLI", async () => {
    const result = await cli(["add", "t"], routes(undefined, { source: "ui" }));

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "afktory: 追加元が CLI として記録されませんでした（記録された追加元: 画面）。",
    ]);
  });

  test("tells both problems when neither the hold nor the entry was recorded", async () => {
    const result = await cli(
      ["add", "t", "--hold"],
      routes(undefined, { source: "ui" }),
    );

    expect(result.stderr.split("\n").slice(0, 3)).toEqual([
      "afktory: 保留での追加を依頼しましたが、AFK-27 「ログインを直す」は「着手待ち」になりました。",
      "  追加元が CLI として記録されませんでした（記録された追加元: 画面）。",
      "  自動進行が有効だと、このまま着手されることがあります。",
    ]);
  });

  test("prints nothing to the standard output with --json when the item was not recorded as asked", async () => {
    const result = await cli(["add", "t", "--hold", "--json"], routes());

    expect([result.code, result.stdout]).toEqual([1, ""]);
  });

  test("names the id of the added item in the failure with --json", async () => {
    const result = await cli(["add", "t", "--hold", "--json"], routes());

    expect(result.stderr).toContain(`追加したタスクの ID: ${NEW_ID}`);
  });

  test("does not repeat the id in the failure without --json", async () => {
    const result = await cli(["add", "t", "--hold"], routes());

    expect(result.stderr).not.toContain("足したタスクの ID");
  });

  test.each([
    ["the item is not found", json({ error: "Not Found" }, 404)],
    ["the answer is unexpected", json({}, 500)],
  ])("still reports the item as added when %s", async (_case, answer) => {
    const result = await cli(["add", "t"], {
      ...routes(),
      [`GET /api/work-items/${NEW_ID}`]: answer,
    });

    expect([result.code, result.stdout]).toEqual([
      0,
      [
        `「t」(${NEW_ID})を追加しました（機能）。`,
        `画面: http://127.0.0.1:23500/items/${NEW_ID}`,
        "",
      ].join("\n"),
    ]);
  });

  test("says that the hold could not be verified when the item cannot be read back", async () => {
    const result = await cli(["add", "t", "--hold"], {
      ...routes(),
      [`GET /api/work-items/${NEW_ID}`]: json({ error: "Not Found" }, 404),
    });

    expect([result.code, result.stderr]).toEqual([
      0,
      "保留での追加を依頼しましたが、追加したタスクを読み戻せなかったので、保留になったかは確認していません。afktory list で確認してください。\n",
    ]);
  });

  test("says that the start time could not be verified when the item cannot be read back", async () => {
    const result = await cli(["add", "t", "--start-after", "12-24 17:00"], {
      ...routes(),
      [`GET /api/work-items/${NEW_ID}`]: json({ error: "Not Found" }, 404),
    });

    expect([result.code, result.stderr]).toEqual([
      0,
      "追加したタスクを読み戻せなかったので、開始日時が設定されたかは確認していません。afktory list で確認してください。\n",
    ]);
  });

  test("keeps the output of --json to the id when the item cannot be read back", async () => {
    const result = await cli(["add", "t", "--json"], {
      ...routes(),
      [`GET /api/work-items/${NEW_ID}`]: json({ error: "Not Found" }, 404),
    });

    expect(JSON.parse(result.stdout)).toEqual({ id: NEW_ID });
  });
});

describe("afktory add reading the description", () => {
  test("asks for at most what the server accepts", async () => {
    const limits: number[] = [];

    await cli(["add", "t", "--description-file", "spec.md"], routes(), {
      readFile: async (_path, maxBytes) => {
        limits.push(maxBytes);
        return { kind: "ok", text: "" };
      },
    });

    expect(limits).toEqual([512 * 1024]);
  });

  test("asks for at most what the server accepts from the standard input", async () => {
    const limits: number[] = [];

    await cli(["add", "t", "--description-file", "-"], routes(), {
      readStdin: async (maxBytes) => {
        limits.push(maxBytes);
        return { kind: "ok", text: "" };
      },
    });

    expect(limits).toEqual([512 * 1024]);
  });

  test.each([
    [
      "a file that is too large",
      ["add", "t", "--description-file", "big.md"],
      {
        readFile: async () => ({ kind: "too_large" as const }),
      },
      "afktory: 説明が大きすぎます（big.md）。512 KiB までです。",
    ],
    [
      "the standard input that is too large",
      ["add", "t", "--description-file", "-"],
      {
        readStdin: async () => ({ kind: "too_large" as const }),
      },
      "afktory: 説明が大きすぎます（標準入力）。512 KiB までです。",
    ],
    [
      "a path that is not a regular file",
      ["add", "t", "--description-file", "dir"],
      {
        readFile: async () => ({ kind: "not_file" as const }),
      },
      "afktory: 説明のファイルが通常のファイルではありません: dir",
    ],
  ])("exits with 1 for %s", async (_case, argv, overrides, firstLine) => {
    const result = await cli(argv, routes(), overrides);

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([1, firstLine]);
  });

  test("does not call the server when the description is refused", async () => {
    const result = await cli(
      ["add", "t", "--description-file", "big.md"],
      routes(),
      { readFile: async () => ({ kind: "too_large" }) },
    );

    expect(result.calls.some((call) => call.method === "POST")).toBe(false);
  });

  test("tells that the description is too large when the server refuses the body", async () => {
    const result = await cli(["add", "t"], {
      ...routes(),
      "POST /api/work-items": json({}, 413),
    });

    expect(result.stderr.split("\n")[0]).toBe(
      "afktory: 説明が大きすぎてサーバーが受け取れませんでした（HTTP 413）。要求の本文は 512 KiB までです。",
    );
  });
});

describe("afktory add --recording", () => {
  test("sends the choice and shows it", async () => {
    const result = await cli(
      ["add", "t", "--recording"],
      routes(undefined, { recording: true }),
    );

    expect([
      result.code,
      result.calls.find((call) => call.method === "POST")?.body,
      result.stdout.split("\n")[1],
    ]).toEqual([
      0,
      expect.objectContaining({ recording: true }),
      "録画を残す: 有効",
    ]);
  });

  test("leaves the choice out of the body when it is not given", async () => {
    const result = await cli(["add", "t"], routes());

    expect([
      result.calls.find((call) => call.method === "POST")?.body,
      result.stdout,
    ]).toEqual([
      expect.not.objectContaining({ recording: expect.anything() }),
      expect.not.stringContaining("録画"),
    ]);
  });

  test("fails with the remedy when an old server did not record the choice", async () => {
    const result = await cli(["add", "t", "--recording"], {
      ...routes(),
      [`GET /api/work-items/${NEW_ID}`]: jsonWithoutRecording(
        detail({
          id: NEW_ID,
          number: 27,
          title: "ログインを直す",
          source: "cli",
        }),
      ),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      [
        "afktory: 「録画を残す」を有効にするよう依頼しましたが、AFK-27 「ログインを直す」に記録されませんでした。",
        "  すぐ保留にするには: afktory hold 27",
        "  サーバーが古いバージョンのままの可能性があります。git pull の後はサーバーを再起動してください（bun start）。",
        "",
      ].join("\n"),
    ]);
  });

  test("gives the remedy once when neither the start time nor the choice was recorded", async () => {
    const result = await cli(
      ["add", "t", "--recording", "--start-after", "12-24 17:00"],
      routes(),
    );

    expect(result.stderr.split("afktory hold 27")).toHaveLength(2);
  });

  test("adds an item through an old server that does not know the choice", async () => {
    const result = await cli(["add", "t"], {
      ...routes(),
      [`GET /api/work-items/${NEW_ID}`]: jsonWithoutRecording(
        detail({ id: NEW_ID, number: 27, source: "cli" }),
      ),
    });

    expect([result.code, result.stderr]).toEqual([0, ""]);
  });

  test("says that the choice could not be verified when the item cannot be read back", async () => {
    const result = await cli(["add", "t", "--recording"], {
      ...routes(),
      [`GET /api/work-items/${NEW_ID}`]: json({ error: "Not Found" }, 404),
    });

    expect([result.code, result.stderr]).toEqual([
      0,
      `追加したタスクを読み戻せなかったので、「録画を残す」が有効になったかは確認していません。afktory show ${NEW_ID} で確認してください。\n`,
    ]);
  });
});

describe("afktory add --docker", () => {
  test("sends the choice and shows it", async () => {
    const result = await cli(
      ["add", "t", "--kind", "setup", "--docker"],
      routes(undefined, { kind: "setup", docker: true }),
    );

    expect([
      result.code,
      result.calls.find((call) => call.method === "POST")?.body,
      result.stdout.split("\n")[1],
    ]).toEqual([
      0,
      expect.objectContaining({ kind: "setup", docker: true }),
      "Docker を使う: 有効",
    ]);
  });

  test("fails when an old server did not record the choice", async () => {
    const result = await cli(
      ["add", "t", "--kind", "setup", "--docker"],
      routes(undefined, { kind: "setup" }),
    );

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "afktory: 「Docker を使う」を有効にするよう依頼しましたが、AFK-27 「ログインを直す」に記録されませんでした。",
    ]);
  });
});
