import { describe, expect, test } from "bun:test";

import { COMMANDS } from "@/cli/commands";
import {
  cli,
  json,
  product,
  type Route,
  summary,
} from "@/cli/fakes.test-support";
import { truncate } from "@/cli/lib/text";

const ROUTES: Record<string, Route> = {
  "GET /api/work-items": json({
    items: [
      summary({ number: 16, title: "ログインを直す" }),
      summary({ number: 3, title: "長い".repeat(40) }),
      summary({ number: 7, title: "タブ\tと\n改行\u001b[2J" }),
    ],
    doneCount: 0,
    doneCountByProduct: {},
  }),
  "GET /api/products": json({
    items: [
      product({ name: "ストア", repositories: ["acme/web", "acme/api"] }),
      product({ name: "Esc\u001b[2J", repositories: [] }),
      product({ name: "Tab\there", repositories: [] }),
      product({ name: "\u001b", repositories: ["acme/x"] }),
    ],
  }),
};

describe("afktory __complete", () => {
  test("lists the numbers of the items with their titles", async () => {
    const result = await cli(["__complete", "item"], ROUTES);

    expect(result.stdout.split("\n").slice(0, 2)).toEqual([
      "16\tログインを直す",
      `3\t${truncate("長い".repeat(40), 40)}`,
    ]);
  });

  test("puts an item whose title has a tab or a newline on one line", async () => {
    const result = await cli(["__complete", "item"], ROUTES);

    expect(result.stdout.split("\n")[2]).toBe("7\tタブ と 改行[2J");
  });

  test("lists the names of the products with their repositories", async () => {
    const result = await cli(["__complete", "product"], ROUTES);

    expect(result.stdout.split("\n").slice(0, 2)).toEqual([
      "ストア\tacme/web acme/api",
      "Esc[2J\t",
    ]);
  });

  test.each([
    ["a tab", "Tab\there"],
    ["a newline", "Line\nbreak"],
    ["a run of spaces", "a  b"],
    ["spaces around it", " padded "],
  ])(
    "leaves out a product whose name has %s, which cannot be matched back",
    async (_case, name) => {
      const result = await cli(["__complete", "product"], {
        "GET /api/products": json({
          items: [product({ name, repositories: [] }), product({ name: "ok" })],
        }),
      });

      expect(result.stdout).toBe("ok\tacme/store-web\n");
    },
  );

  test("leaves out a product that has no name left to offer", async () => {
    const result = await cli(["__complete", "product"], ROUTES);

    expect(
      result.stdout.split("\n").filter((line) => line !== ""),
    ).toHaveLength(2);
  });

  describe("the items that can be canceled back or retried", () => {
    const LIST = json({
      items: [
        summary({ number: 4, title: "失敗した", status: "failed" }),
        summary({ number: 5, title: "待つ", status: "todo" }),
        summary({ number: 7, title: "問う", status: "awaiting_input" }),
        summary({
          number: 6,
          title: "調べた",
          kind: "investigation",
          status: "reported",
        }),
      ],
      doneCount: 2,
      doneCountByProduct: {},
    });
    const DONE = json({
      items: [
        summary({ number: 9, title: "終わった", status: "done" }),
        summary({ number: 8, title: "やめた", status: "canceled" }),
      ],
      hasMore: false,
    });
    const FINISHED = "GET /api/work-items/done?limit=100";

    test("offers the canceled items for uncancel", async () => {
      const result = await cli(["__complete", "canceled-item"], {
        [FINISHED]: DONE,
      });

      expect(result.stdout).toBe("8\tやめた\n");
    });

    test("offers the failed, the awaiting input, the reported and the canceled items for retry", async () => {
      const result = await cli(["__complete", "retryable-item"], {
        "GET /api/work-items": LIST,
        [FINISHED]: DONE,
      });

      expect(result.stdout).toBe(
        "4\t失敗した\n7\t問う\n6\t調べた\n8\tやめた\n",
      );
    });

    test("leaves out the parents that were split into children for retry", async () => {
      const result = await cli(["__complete", "retryable-item"], {
        "GET /api/work-items": json({
          items: [
            summary({ number: 4, title: "失敗した", status: "failed" }),
            summary({
              number: 5,
              title: "分けた",
              status: "failed",
              splitParent: true,
            }),
          ],
          doneCount: 2,
          doneCountByProduct: {},
        }),
        [FINISHED]: json({
          items: [
            summary({ number: 8, title: "やめた", status: "canceled" }),
            summary({
              number: 9,
              title: "分けてやめた",
              status: "canceled",
              splitParent: true,
            }),
          ],
          hasMore: false,
        }),
      });

      expect(result.stdout).toBe("4\t失敗した\n8\tやめた\n");
    });

    test("still offers the canceled items when the list of unfinished items fails", async () => {
      const result = await cli(["__complete", "retryable-item"], {
        [FINISHED]: DONE,
      });

      expect(result.stdout).toBe("8\tやめた\n");
    });

    test("still offers the failed items when the finished items fail", async () => {
      const result = await cli(["__complete", "retryable-item"], {
        "GET /api/work-items": LIST,
      });

      expect(result.stdout).toBe("4\t失敗した\n7\t問う\n6\t調べた\n");
    });

    test("asks for the finished items once, within the same time", async () => {
      const result = await cli(["__complete", "retryable-item"], {
        "GET /api/work-items": LIST,
        [FINISHED]: DONE,
      });

      expect(result.calls.map((call) => call.path).toSorted()).toEqual([
        "/api/work-items",
        "/api/work-items/done?limit=100",
      ]);
    });

    test.each([
      ["retry", "retryable-item"],
      ["uncancel", "canceled-item"],
    ] as const)("completes %s with the kind %s", (name, kind) => {
      const command = COMMANDS.find((each) => each.name === name);

      expect(command?.positionals[0]?.candidates).toBe(kind);
    });
  });

  describe("the items in review", () => {
    test("lists only the items in review", async () => {
      const result = await cli(["__complete", "in-review-item"], {
        "GET /api/work-items": json({
          items: [
            summary({ number: 4, title: "確認待ち", status: "in_review" }),
            summary({ number: 5, title: "待つ", status: "todo" }),
          ],
          doneCount: 0,
          doneCountByProduct: {},
        }),
      });

      expect(result.stdout).toBe("4\t確認待ち\n");
    });

    test.each([
      ["request-changes", "in-review-item"],
      ["resolve-conflict", "in-review-item"],
      ["withdraw-change-request", "in-review-item"],
      ["close-and-retry", "in-review-item"],
      ["close-and-cancel", "in-review-item"],
    ] as const)("completes %s with the kind %s", (name, kind) => {
      const command = COMMANDS.find((each) => each.name === name);

      expect(command?.positionals[0]?.candidates).toBe(kind);
    });
  });

  describe("the items that wait for input", () => {
    test("lists only the items that wait for input", async () => {
      const result = await cli(["__complete", "awaiting-input-item"], {
        "GET /api/work-items": json({
          items: [
            summary({
              number: 4,
              title: "入力待ち",
              status: "awaiting_input",
            }),
            summary({ number: 5, title: "失敗", status: "failed" }),
          ],
          doneCount: 0,
          doneCountByProduct: {},
        }),
      });

      expect(result.stdout).toBe("4\t入力待ち\n");
    });

    test("completes continue with the kind awaiting-input-item", () => {
      const command = COMMANDS.find((each) => each.name === "continue");

      expect(command?.positionals[0]?.candidates).toBe("awaiting-input-item");
    });
  });

  describe("the done items", () => {
    test("lists only the done items among the finished ones", async () => {
      const result = await cli(["__complete", "done-item"], {
        "GET /api/work-items/done?limit=100": json({
          items: [
            summary({ number: 4, title: "完了", status: "done" }),
            summary({ number: 5, title: "中止", status: "canceled" }),
          ],
          hasMore: false,
        }),
      });

      expect(result.stdout).toBe("4\t完了\n");
    });

    test("completes request-audit with the kind done-item", () => {
      const command = COMMANDS.find((each) => each.name === "request-audit");

      expect(command?.positionals[0]?.candidates).toBe("done-item");
    });
  });

  test("prints nothing for a kind it does not know", async () => {
    const result = await cli(["__complete", "other"], ROUTES);

    expect([result.code, result.stdout]).toEqual([0, ""]);
  });

  test("prints nothing and exits with 0 when the server does not answer", async () => {
    const result = await cli(["__complete", "item"], {});

    expect([result.code, result.stdout, result.stderr]).toEqual([0, "", ""]);
  });

  test("gives up on a slow server soon", async () => {
    const result = await cli(
      ["__complete", "item"],
      {},
      {
        transport: async (_input, init) => {
          await new Promise((resolve) =>
            init?.signal?.addEventListener("abort", resolve),
          );
          throw new DOMException("timeout", "TimeoutError");
        },
      },
    );

    expect([result.code, result.stdout]).toEqual([0, ""]);
  });

  test("is not among the commands that the help and the completion offer", () => {
    expect(COMMANDS.map((command) => command.name)).not.toContain("__complete");
  });
});
