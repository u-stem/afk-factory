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
      product({ name: "Tab\there\u001b[2J", repositories: [] }),
      product({ name: "\u001b", repositories: ["acme/x"] }),
    ],
  }),
};

describe("afkctl __complete", () => {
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
      "Tab here[2J\t",
    ]);
  });

  test("leaves out a product that has no name left to offer", async () => {
    const result = await cli(["__complete", "product"], ROUTES);

    expect(
      result.stdout.split("\n").filter((line) => line !== ""),
    ).toHaveLength(2);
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
