import { describe, expect, test } from "bun:test";

import type { ExtensionRoundOutcome } from "@/server/application/product-extension-checks";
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
const VALID: ExtensionRoundOutcome = {
  kind: "checked",
  fullName: "acme/kit",
  sha: "a".repeat(40),
  verdict: { kind: "valid" },
};
const INVALID: ExtensionRoundOutcome = {
  kind: "checked",
  fullName: "acme/kit",
  sha: "a".repeat(40),
  verdict: {
    kind: "invalid",
    issues: { items: [{ file: "mcp.json", problem: "not_json" }], omitted: 0 },
  },
};

function setUp(
  options: {
    readonly product?: Product | undefined;
    readonly outcome?: ExtensionRoundOutcome;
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
      invalidate: (githubId) => {
        events.push(`invalidate ${githubId}`);
      },
      beginRound: () => ({
        check: async (link, { throttle }) => {
          events.push(
            `check ${link.fullName} ${link.githubId} throttle=${String(throttle)}`,
          );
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
  test("invalidates the last answer and checks again without the throttle, inside the git turn", async () => {
    const { recheck, events } = setUp();

    await recheck("product-a");

    expect(events).toEqual([
      "invalidate X_1",
      "turn",
      "check acme/kit X_1 throttle=false",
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
    ["invalid", INVALID, "extension_invalid"],
    ["not synced", { kind: "unsynced", empty: false }, "extension_unavailable"],
    ["denied", { kind: "denied", reason: "no_push" }, "extension_denied"],
  ] as const)(
    "gives the marks the present reason when the extension repository is %s",
    async (_case, outcome, reason) => {
      const { recheck, blocks } = setUp({ outcome });

      await recheck("product-a");

      expect(blocks.list()).toEqual([{ workItemId: "item-1", reason }]);
    },
  );

  describe("when GitHub cannot be asked", () => {
    const OFFLINE = { kind: "unverified", failure: "gh_network" } as const;

    test("tells the kind of gh failure instead of succeeding", async () => {
      const { recheck } = setUp({ outcome: OFFLINE });

      expect(await recheck("product-a")).toEqual({
        ok: false,
        reason: "unavailable",
        failure: "gh_network",
      });
    });

    test("keeps the marks, since nothing was learned", async () => {
      const { recheck, blocks } = setUp({ outcome: OFFLINE });

      await recheck("product-a");

      expect(blocks.list().length).toBe(1);
    });

    test("does not have the start checked", async () => {
      const { recheck, events } = setUp({ outcome: OFFLINE });

      await recheck("product-a");

      expect(events).not.toContain("may start");
    });
  });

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
