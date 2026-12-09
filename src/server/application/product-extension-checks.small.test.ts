import { describe, expect, test } from "bun:test";

import type { ProductStageRead } from "@/server/application/ports/product-stage";
import { createProductExtensionChecks } from "@/server/application/product-extension-checks";
import { BLOCKED_RECHECK_MS } from "@/server/application/repository-configs";
import type { StageExtensions } from "@/server/domain/extension";

const SHA = "a".repeat(40);
const NEW_SHA = "b".repeat(40);
const KIT = "acme/kit";

const FACTORY_SETUP: StageExtensions = {
  stage: "factory",
  sha: null,
  instructions: [],
  skills: [{ name: "initial-setup", source: "/bundled/initial-setup" }],
  agents: [],
  mcpServers: {},
  allow: [],
  deny: [],
  reserved: ["initial-setup"],
  skipped: [],
};

function productStage(
  overrides: Partial<StageExtensions> = {},
): ProductStageRead {
  return {
    ok: true,
    stage: {
      stage: "product",
      sha: SHA,
      instructions: [],
      skills: [],
      agents: [],
      mcpServers: {},
      allow: [],
      deny: [],
      reserved: [],
      skipped: [],
      ...overrides,
    },
  };
}

function setUp(
  options: {
    readonly synced?: boolean;
    readonly read?: ProductStageRead;
    readonly readError?: Error;
  } = {},
) {
  const clock = { now: new Date("2026-12-09T09:00:00.000Z") };
  const head = { sha: SHA };
  const calls = { syncs: 0, reads: 0 };
  const errors: unknown[] = [];
  const checks = createProductExtensionChecks({
    git: {
      sync: async () => {
        calls.syncs += 1;
        return options.synced === false
          ? { ok: false, detail: "offline" }
          : { ok: true, defaultBranch: "main", sha: head.sha };
      },
    },
    readStage: async () => {
      calls.reads += 1;
      if (options.readError !== undefined) throw options.readError;
      return options.read ?? productStage();
    },
    factorySetupStage: FACTORY_SETUP,
    clock: { now: () => clock.now },
    onError: (error) => {
      errors.push(error);
    },
  });
  const later = (ms: number) => {
    clock.now = new Date(clock.now.getTime() + ms);
  };
  return { checks, calls, errors, head, later, clock };
}

describe("createProductExtensionChecks", () => {
  test("judges an extension repository that layers cleanly as valid at the synced head", async () => {
    const { checks } = setUp();

    expect(await checks.beginRound().check(KIT, { throttle: false })).toEqual({
      kind: "checked",
      sha: SHA,
      verdict: { kind: "valid" },
    });
  });

  test("judges a broken extension repository as invalid with the issues", async () => {
    const { checks } = setUp({
      read: { ok: false, issues: [{ file: "mcp.json", problem: "not_json" }] },
    });

    expect(await checks.beginRound().check(KIT, { throttle: false })).toEqual({
      kind: "checked",
      sha: SHA,
      verdict: {
        kind: "invalid",
        issues: {
          items: [{ file: "mcp.json", problem: "not_json" }],
          omitted: 0,
        },
      },
    });
  });

  test("bounds the issues to the cap and counts the rest", async () => {
    const { checks } = setUp({
      read: {
        ok: false,
        issues: Array.from({ length: 8 }, (_, index) => ({
          file: `skills/s${index}`,
          problem: "missing_skill_file" as const,
        })),
      },
    });

    const outcome = await checks.beginRound().check(KIT, { throttle: false });

    expect(
      outcome.kind === "checked" &&
        outcome.verdict.kind === "invalid" &&
        outcome.verdict.issues.omitted,
    ).toBe(3);
  });

  test("judges a skill that takes the reserved name of the setup skill as invalid", async () => {
    const { checks } = setUp({
      read: productStage({
        skills: [{ name: "Initial-Setup", source: "skills/Initial-Setup" }],
      }),
    });

    expect(
      await checks.beginRound().check(KIT, { throttle: false }),
    ).toMatchObject({
      verdict: {
        kind: "invalid",
        issues: {
          items: [{ file: "skills/Initial-Setup", problem: "reserved_name" }],
        },
      },
    });
  });

  test("judges parts that differ only in case as invalid, naming both files", async () => {
    const { checks } = setUp({
      read: productStage({
        skills: [
          { name: "Foo", source: "skills/Foo" },
          { name: "foo", source: "skills/foo" },
        ],
      }),
    });

    expect(
      await checks.beginRound().check(KIT, { throttle: false }),
    ).toMatchObject({
      verdict: {
        issues: {
          items: [
            { file: "skills/Foo", problem: "colliding_name" },
            { file: "skills/foo", problem: "colliding_name" },
          ],
        },
      },
    });
  });

  test("answers unsynced when the extension repository cannot be synced", async () => {
    const { checks } = setUp({ synced: false });

    expect(await checks.beginRound().check(KIT, { throttle: false })).toEqual({
      kind: "unsynced",
    });
  });

  test("answers unsynced and reports when reading the commit throws", async () => {
    const { checks, errors } = setUp({ readError: new Error("git broke") });

    const outcome = await checks.beginRound().check(KIT, { throttle: false });

    expect([outcome, errors.length]).toEqual([{ kind: "unsynced" }, 1]);
  });

  test("syncs a repository once per round, whatever the throttle", async () => {
    const { checks, calls } = setUp();
    const round = checks.beginRound();

    await round.check(KIT, { throttle: false });
    await round.check(KIT, { throttle: true });

    expect(calls.syncs).toBe(1);
  });

  test("treats names that differ only in case as the same repository in a round", async () => {
    const { checks, calls } = setUp();
    const round = checks.beginRound();

    await round.check("acme/kit", { throttle: false });
    await round.check("Acme/Kit", { throttle: false });

    expect(calls.syncs).toBe(1);
  });

  test("syncs again in the next round when not throttled", async () => {
    const { checks, calls } = setUp();
    await checks.beginRound().check(KIT, { throttle: false });

    await checks.beginRound().check(KIT, { throttle: false });

    expect(calls.syncs).toBe(2);
  });

  test("answers from the last outcome within the recheck wait when throttled", async () => {
    const { checks, calls, later } = setUp({
      read: { ok: false, issues: [{ file: "mcp.json", problem: "not_json" }] },
    });
    await checks.beginRound().check(KIT, { throttle: false });
    later(BLOCKED_RECHECK_MS - 1);

    const outcome = await checks.beginRound().check(KIT, { throttle: true });

    expect([calls.syncs, outcome.kind]).toEqual([1, "checked"]);
  });

  test("syncs again once the recheck wait has passed", async () => {
    const { checks, calls, later } = setUp();
    await checks.beginRound().check(KIT, { throttle: false });
    later(BLOCKED_RECHECK_MS);

    await checks.beginRound().check(KIT, { throttle: true });

    expect(calls.syncs).toBe(2);
  });

  test("syncs a repository it has never synced even when throttled", async () => {
    const { checks, calls } = setUp();

    await checks.beginRound().check(KIT, { throttle: true });

    expect(calls.syncs).toBe(1);
  });

  test("keeps the verdict of a commit and reads it only once", async () => {
    const { checks, calls } = setUp();
    await checks.beginRound().check(KIT, { throttle: false });

    await checks.beginRound().check(KIT, { throttle: false });

    expect(calls.reads).toBe(1);
  });

  test("reads again when the head moved", async () => {
    const { checks, calls, head } = setUp();
    await checks.beginRound().check(KIT, { throttle: false });
    head.sha = NEW_SHA;

    const outcome = await checks.beginRound().check(KIT, { throttle: false });

    expect([calls.reads, outcome]).toEqual([
      2,
      { kind: "checked", sha: NEW_SHA, verdict: { kind: "valid" } },
    ]);
  });

  test("does not keep the verdict of a read that threw", async () => {
    const { checks, calls } = setUp({ readError: new Error("git broke") });
    await checks.beginRound().check(KIT, { throttle: false });

    await checks.beginRound().check(KIT, { throttle: false });

    expect(calls.reads).toBe(2);
  });

  describe("last", () => {
    test("is undefined before the first check", () => {
      const { checks } = setUp();

      expect(checks.last(KIT)).toBeUndefined();
    });

    test("is the outcome of the latest check", async () => {
      const { checks } = setUp();
      await checks.beginRound().check(KIT, { throttle: false });

      expect(checks.last(KIT)).toEqual({
        kind: "checked",
        sha: SHA,
        verdict: { kind: "valid" },
      });
    });

    test("remembers that the repository could not be synced", async () => {
      const { checks } = setUp({ synced: false });
      await checks.beginRound().check(KIT, { throttle: false });

      expect(checks.last(KIT)).toEqual({ kind: "unsynced" });
    });

    test("ignores the case of the name", async () => {
      const { checks } = setUp();
      await checks.beginRound().check("acme/kit", { throttle: false });

      expect(checks.last("ACME/KIT")?.kind).toBe("checked");
    });
  });

  describe("forget", () => {
    test("drops the outcome, so that the next check syncs and reads again", async () => {
      const { checks, calls } = setUp();
      await checks.beginRound().check(KIT, { throttle: false });

      checks.forget("Acme/Kit");
      await checks.beginRound().check(KIT, { throttle: true });

      expect([checks.last(KIT)?.kind, calls.syncs, calls.reads]).toEqual([
        "checked",
        2,
        2,
      ]);
    });

    test("leaves no outcome until the next check", async () => {
      const { checks } = setUp();
      await checks.beginRound().check(KIT, { throttle: false });

      checks.forget(KIT);

      expect(checks.last(KIT)).toBeUndefined();
    });

    test("notes when the check was asked for", () => {
      const { checks, clock } = setUp();

      checks.forget(KIT);

      expect(checks.requestedAt("ACME/kit")).toBe(clock.now.getTime());
    });

    test("has no request time for a repository that was never forgotten", () => {
      const { checks } = setUp();

      expect(checks.requestedAt(KIT)).toBeUndefined();
    });
  });

  describe("the report of a repository that cannot be synced", () => {
    test("reports once within the recheck wait", async () => {
      const { checks, errors, later } = setUp({ synced: false });
      await checks.beginRound().check(KIT, { throttle: false });
      later(1000);

      await checks.beginRound().check(KIT, { throttle: false });

      expect(errors.length).toBe(1);
    });

    test("reports again after the recheck wait", async () => {
      const { checks, errors, later } = setUp({ synced: false });
      await checks.beginRound().check(KIT, { throttle: false });
      later(BLOCKED_RECHECK_MS);

      await checks.beginRound().check(KIT, { throttle: false });

      expect(errors.length).toBe(2);
    });

    test("names the repository and the reason", async () => {
      const { checks, errors } = setUp({ synced: false });

      await checks.beginRound().check(KIT, { throttle: false });

      expect(String(errors[0])).toBe(
        "Error: could not sync the extension repository acme/kit: offline",
      );
    });
  });
});
