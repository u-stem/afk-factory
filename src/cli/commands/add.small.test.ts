import { describe, expect, test } from "bun:test";

import {
  cli,
  detail,
  fakeIo,
  json,
  product,
  type Route,
} from "@/cli/fakes.test-support";

const NEW_ID = "0192ce07-0000-7000-8000-0000000000aa";
const STORE = product({ id: "p-store", name: "ストア" });
const BLOG = product({ id: "p-blog", name: "Blog" });

function routes(products = [STORE, BLOG]): Record<string, Route> {
  return {
    "GET /api/products": json({ items: products }),
    "POST /api/work-items": json({ id: NEW_ID }, 201),
    [`GET /api/work-items/${NEW_ID}`]: json(
      detail({ id: NEW_ID, number: 27, title: "ログインを直す" }),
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

describe("afkctl add", () => {
  test("adds an item and names it with its number", async () => {
    const result = await cli(["add", "ログインを直す"], routes());

    expect([result.code, result.stdout]).toEqual([
      0,
      "#27 「ログインを直す」を追加しました（機能、待機中）。\n",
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

  test("adds the item on hold", async () => {
    const result = await cli(["add", "t", "--hold"], routes());

    expect(result.stdout).toContain("（機能、保留）");
  });

  test("sends the hold flag", async () => {
    const result = await cli(["add", "t", "--hold"], routes());

    expect(
      result.calls.find((call) => call.method === "POST")?.body,
    ).toMatchObject({ hold: true });
  });

  test("picks the only product when none is given, and says so", async () => {
    const result = await cli(["add", "t"], routes([STORE]));

    expect(result.stdout.split("\n")[1]).toBe(
      "プロダクト: ストア（プロダクトが1つだけなので、選びました）",
    );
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
        readFile: async (path) => `from ${path}`,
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
        readStdin: async () => "from stdin",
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
        readStdin: async () => "typed",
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
        "afkctl: 説明のファイルを読めません: gone.md",
        "  パスと読む権限を確かめてください。",
        "",
      ].join("\n"),
    ]);
  });

  test("prints only the id with --json", async () => {
    const result = await cli(["add", "t", "--json"], routes());

    expect(JSON.parse(result.stdout)).toEqual({ id: NEW_ID });
  });

  test("names the item by its id when it cannot be read back", async () => {
    const result = await cli(["add", "t"], {
      ...routes(),
      [`GET /api/work-items/${NEW_ID}`]: json({ error: "Not Found" }, 404),
    });

    expect(result.stdout).toBe(
      `「t」(${NEW_ID})を追加しました（機能、待機中）。\n`,
    );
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
        "afkctl: 入力に誤りがあります。",
        "  タイトル: 200文字以内で入力してください。",
        "  リポジトリ: このリポジトリは選べません。選び直してください。",
        "",
      ].join("\n"),
    ]);
  });

  test.each([
    ["no title", ["add"]],
    ["an unknown kind", ["add", "t", "--kind", "epic"]],
    [
      "both a description and a file",
      ["add", "t", "--description", "a", "--description-file", "b"],
    ],
    [
      "both a product and --no-product",
      ["add", "t", "--product", "ストア", "--no-product"],
    ],
    ["an unknown option", ["add", "t", "--bogus"]],
  ])("exits with 2 for %s", async (_case, argv) => {
    const result = await cli(argv, routes());

    expect(result.code).toBe(2);
  });
});
