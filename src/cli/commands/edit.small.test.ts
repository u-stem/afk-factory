import { describe, expect, test } from "bun:test";

import type { EditOutcome } from "@/cli/editor";
import {
  cli,
  detail,
  json,
  noContent,
  product,
  summary,
} from "@/cli/fakes.test-support";

const ITEM = summary({
  id: "0192ce07-0000-7000-8000-000000000016",
  number: 16,
  title: "古いタイトル",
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

describe("afkctl edit --edit", () => {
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
    const { overrides } = withEditor({ kind: "ok", text: "今の説明" });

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

  test("gives the editor the description without control characters", async () => {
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

    expect(shown).toEqual(["a[2Jb"]);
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
      "afkctl: エディタを開けません。標準入力か標準出力が、端末ではありません。",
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

describe("afkctl edit", () => {
  test("changes the title and names the new one", async () => {
    const result = await cli(
      ["edit", "16", "--title", "新しいタイトル"],
      ROUTES,
    );

    expect([result.code, result.stdout, patchBody(result.calls)]).toEqual([
      0,
      "#16 「新しいタイトル」を更新しました。\n",
      { title: "新しいタイトル" },
    ]);
  });

  test("names the old title when only another field changes", async () => {
    const result = await cli(["edit", "16", "--kind", "不具合"], ROUTES);

    expect([result.stdout, patchBody(result.calls)]).toEqual([
      "#16 「古いタイトル」を更新しました。\n",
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
        "afkctl: 入力に誤りがあります。",
        "  プロダクト: 進行中、一時停止、確認待ちの間は変えられません。",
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
    ["an unknown kind", ["edit", "16", "--kind", "epic"]],
  ])("exits with 2 for %s", async (_case, argv) => {
    const result = await cli(argv, ROUTES);

    expect(result.code).toBe(2);
  });
});
