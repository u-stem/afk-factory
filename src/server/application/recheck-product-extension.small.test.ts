import { describe, expect, test } from "bun:test";

import type { ExtensionCheckOutcome } from "@/server/application/product-extension-checks";
import { createRecheckProductExtension } from "@/server/application/recheck-product-extension";
import { createStartBlocks } from "@/server/application/start-blocks";
import type { Product } from "@/server/domain/product";

const EXTENSION = { fullName: "acme/kit", githubId: "X_1" };
const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: new Date("2026-12-01T09:00:00.000Z"),
  updatedAt: new Date("2026-12-01T09:00:00.000Z"),
  repositories: [],
  extension: EXTENSION,
  workItemCount: 0,
};
const VALID: ExtensionCheckOutcome = {
  kind: "checked",
  sha: "a".repeat(40),
  verdict: { kind: "valid" },
};
const INVALID: ExtensionCheckOutcome = {
  kind: "checked",
  sha: "a".repeat(40),
  verdict: {
    kind: "invalid",
    issues: { items: [{ file: "mcp.json", problem: "not_json" }], omitted: 0 },
  },
};

function setUp(
  options: {
    readonly product?: Product | undefined;
    readonly outcome?: ExtensionCheckOutcome;
  } = {},
) {
  const events: string[] = [];
  const blocks = createStartBlocks();
  blocks.set("item-1", {
    reason: "extension_unavailable",
    repository: "acme/kit",
  });
  const recheck = createRecheckProductExtension({
    products: {
      findById: () => ("product" in options ? options.product : PRODUCT),
    },
    extensionChecks: {
      forget: (name) => {
        events.push(`forget ${name}`);
      },
      beginRound: () => ({
        check: async (name, { throttle }) => {
          events.push(`check ${name} throttle=${String(throttle)}`);
          return options.outcome ?? VALID;
        },
      }),
    },
    blocks,
    gitTurn: async (task) => {
      events.push("turn");
      return task();
    },
    onMayStart: () => {
      events.push("may start");
    },
  });
  return { recheck, events, blocks };
}

describe("createRecheckProductExtension", () => {
  test("forgets the last answer and checks again without the throttle, inside the git turn", async () => {
    const { recheck, events } = setUp();

    await recheck("product-a");

    expect(events).toEqual([
      "forget acme/kit",
      "turn",
      "check acme/kit throttle=false",
      "may start",
    ]);
  });

  test("succeeds", async () => {
    expect(await setUp().recheck("product-a")).toEqual({ ok: true });
  });

  test("clears the marks of the extension repository when its contents are valid", async () => {
    const { recheck, blocks } = setUp();

    await recheck("product-a");

    expect(blocks.list()).toEqual([]);
  });

  test.each([
    ["invalid", INVALID],
    ["not synced", { kind: "unsynced" }],
  ] as const)(
    "keeps the marks when the extension repository is still %s",
    async (_case, outcome) => {
      const { recheck, blocks } = setUp({ outcome });

      await recheck("product-a");

      expect(blocks.list().length).toBe(1);
    },
  );

  test("still succeeds and has the start checked when it is still wrong", async () => {
    const { recheck, events } = setUp({ outcome: INVALID });

    const result = await recheck("product-a");

    expect([result, events.at(-1)]).toEqual([{ ok: true }, "may start"]);
  });

  test("reports not found for a product that does not exist", async () => {
    const { recheck, events } = setUp({ product: undefined });

    expect([await recheck("product-a"), events]).toEqual([
      { ok: false, reason: "not_found" },
      [],
    ]);
  });

  test("reports not found for a product without an extension repository", async () => {
    const { recheck } = setUp({ product: { ...PRODUCT, extension: null } });

    expect(await recheck("product-a")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
});
