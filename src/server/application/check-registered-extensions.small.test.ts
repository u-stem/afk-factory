import { describe, expect, test } from "bun:test";

import { createCheckRegisteredExtensions } from "@/server/application/check-registered-extensions";
import type {
  ExtensionCheckOutcome,
  ExtensionRound,
} from "@/server/application/product-extension-checks";

const VALID: ExtensionCheckOutcome = {
  kind: "checked",
  fullName: "acme/kit",
  sha: "a".repeat(40),
  verdict: { kind: "valid" },
};

function setUp(options: {
  /** 結んだ拡張リポジトリの名前。GitHub の ID は、同じ名前に同じものを振る(大文字と小文字は区別しない)。 */
  readonly extensions: readonly string[];
  /** GitHub の ID ごとの、最後の答え。 */
  readonly last?: Readonly<Record<string, ExtensionCheckOutcome>>;
}) {
  const calls: { fullName: string; throttle: boolean }[] = [];
  const round: ExtensionRound = {
    check: async ({ fullName }, { throttle }) => {
      calls.push({ fullName, throttle });
      return VALID;
    },
  };
  const check = createCheckRegisteredExtensions({
    products: {
      listLiveExtensions: () =>
        options.extensions.map((fullName) => ({
          fullName,
          githubId: `X_${fullName.toLowerCase()}`,
        })),
    },
    checks: { last: (githubId) => options.last?.[githubId] },
  });
  return { run: () => check(round), calls };
}

describe("createCheckRegisteredExtensions", () => {
  test("checks each extension repository with the throttle on", async () => {
    const world = setUp({ extensions: ["acme/kit", "acme/other"] });

    await world.run();

    expect(world.calls).toEqual([
      { fullName: "acme/kit", throttle: true },
      { fullName: "acme/other", throttle: true },
    ]);
  });

  test("checks a repository once when several products link it", async () => {
    const world = setUp({ extensions: ["acme/kit", "Acme/Kit"] });

    await world.run();

    expect(world.calls.map((call) => call.fullName)).toEqual(["Acme/Kit"]);
  });

  test("does not check a repository that is known to be valid", async () => {
    const world = setUp({
      extensions: ["acme/kit"],
      last: { "X_acme/kit": VALID },
    });

    await world.run();

    expect(world.calls).toEqual([]);
  });

  test.each([
    ["not synced", { kind: "unsynced", empty: false }],
    ["denied", { kind: "denied", reason: "archived" }],
    [
      "invalid",
      {
        kind: "checked",
        fullName: "acme/kit",
        sha: "a".repeat(40),
        verdict: {
          kind: "invalid",
          issues: {
            items: [{ file: "mcp.json", problem: "not_json" }],
            omitted: 0,
          },
        },
      },
    ],
  ] as const)(
    "checks a repository again that is known to be %s",
    async (_case, last) => {
      const world = setUp({
        extensions: ["acme/kit"],
        last: { "X_acme/kit": last },
      });

      await world.run();

      expect(world.calls.length).toBe(1);
    },
  );

  test("checks nothing when no product links an extension repository", async () => {
    const world = setUp({ extensions: [] });

    await world.run();

    expect(world.calls).toEqual([]);
  });
});
