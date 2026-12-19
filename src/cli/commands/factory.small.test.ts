import { describe, expect, test } from "bun:test";

import {
  cli,
  factory,
  json,
  noContent,
  product,
} from "@/cli/fakes.test-support";

describe("afkctl products", () => {
  test("lists the products", async () => {
    const result = await cli(["products"], {
      "GET /api/products": json({
        items: [product({ id: "p-1", name: "ストア", repositories: ["a/b"] })],
      }),
    });

    expect(result.stdout).toBe("ストア  a/b  p-1\n");
  });

  test("prints the response as it is with --json", async () => {
    const items = [product()];

    const result = await cli(["products", "--json"], {
      "GET /api/products": json({ items }),
    });

    expect(JSON.parse(result.stdout)).toEqual({ items });
  });
});

describe("afkctl status", () => {
  test("shows the state of the factory", async () => {
    const result = await cli(["status"], {
      "GET /api/factory": json(factory({ inReviewCount: 2 })),
    });

    expect(result.stdout.split("\n")).toEqual([
      "  AFK Factory  v0.2.0",
      "",
      "  休んでいます  自動進行が切れているため着手されません",
      "",
      "    自動進行       切",
      "    ログイン       ログインしています（期限: 12月27日）",
      "    PR の確認待ち  2件",
      "",
    ]);
  });

  test("names only the factory for a server that does not send the version", async () => {
    const { version: _version, ...older } = factory();

    const result = await cli(["status"], {
      "GET /api/factory": json(older),
    });

    expect(result.stdout.split("\n")[0]).toBe("  AFK Factory");
  });

  test("shows the name alone for a server that does not send the number of an item", async () => {
    const result = await cli(["status"], {
      "GET /api/factory": json({
        ...factory(),
        attention: [
          {
            key: "input:input-1",
            kind: "input_needed",
            workItemId: "w1",
            title: "ログインを直す",
          },
        ],
      }),
    });

    expect(result.stdout).toContain("\n    ログインを直す\n");
  });

  test("prints the response as it is with --json", async () => {
    const state = factory();

    const result = await cli(["status", "--json"], {
      "GET /api/factory": json(state),
    });

    expect(JSON.parse(result.stdout)).toEqual(state);
  });
});

describe("afkctl auto", () => {
  test.each([
    ["on", true, "自動進行を始めました。\n"],
    ["off", false, "自動進行を止めました。\n"],
  ])("turns auto-run %s and sends nothing else", async (word, on, stdout) => {
    const result = await cli(["auto", word], {
      "PATCH /api/factory/settings": noContent(),
    });

    expect([result.stdout, result.calls[0]?.body]).toEqual([
      stdout,
      { autoRun: on },
    ]);
  });

  test.each([
    ["a word that is not on or off", ["auto", "maybe"]],
    ["no word", ["auto"]],
  ])("exits with 2 for %s", async (_case, argv) => {
    const result = await cli(argv, {});

    expect([result.code, result.calls]).toEqual([2, []]);
  });
});
