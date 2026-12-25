import { describe, expect, test } from "bun:test";

import type {
  FoundRepository,
  GithubAnswer,
} from "@/server/application/ports/github-repositories";
import type { ProductStageRead } from "@/server/application/ports/product-stage";
import { createProductExtensionChecks } from "@/server/application/product-extension-checks";
import { BLOCKED_RECHECK_MS } from "@/server/application/repository-configs";
import type { StageExtensions } from "@/server/domain/extension";
import { GITHUB_CACHE_MAX_AGE_MS } from "@/server/domain/github-cache";
import type { GithubRepository } from "@/server/domain/repository-access";

const SHA = "a".repeat(40);
const NEW_SHA = "b".repeat(40);
const KIT = { fullName: "acme/kit", githubId: "R_kit" };
const VIEWER = "me";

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

// 使ってよい、自分のリポジトリ。
const USABLE: GithubRepository = {
  githubId: KIT.githubId,
  fullName: KIT.fullName,
  isPrivate: true,
  isArchived: false,
  permission: "WRITE",
  owner: { kind: "user", login: VIEWER },
};

type Options = {
  readonly synced?: boolean;
  /** 同期の失敗が、コミットのない origin によること。 */
  readonly emptyOrigin?: boolean;
  readonly read?: ProductStageRead;
  /** 読み出しが投げる値。 */
  readonly readError?: unknown;
  /** GitHub が答えるリポジトリ。省くと、使ってよいもの。null は、見つからない。 */
  readonly repository?: GithubRepository | null;
  /** 名前を書き戻すときに投げる例外。 */
  readonly renameError?: Error;
  /** GitHub に問い合わせられない失敗。 */
  readonly ghFailure?: "gh_unauthenticated" | "gh_network";
};

function setUp(options: Options = {}) {
  const clock = { now: new Date("2026-12-09T09:00:00.000Z") };
  const head = { sha: SHA };
  const calls = { syncs: 0, reads: 0, lookups: 0 };
  const synced: string[] = [];
  const renames: [string, string][] = [];
  const errors: unknown[] = [];
  const counted: unknown[] = [];
  const github = {
    repository: options.repository === undefined ? USABLE : options.repository,
    failure: options.ghFailure,
  };
  const checks = createProductExtensionChecks({
    countError: (error) => {
      counted.push(error);
    },
    git: {
      sync: async (fullName) => {
        calls.syncs += 1;
        synced.push(fullName);
        if (options.synced !== false) {
          return { ok: true, defaultBranch: "main", sha: head.sha };
        }
        return options.emptyOrigin === true
          ? { ok: false, detail: "origin has no default branch", empty: true }
          : { ok: false, detail: "offline" };
      },
    },
    github: {
      findById: async (): Promise<GithubAnswer<FoundRepository>> => {
        calls.lookups += 1;
        if (github.failure !== undefined) {
          return { ok: false, failure: github.failure };
        }
        return {
          ok: true,
          value: { viewerLogin: VIEWER, repository: github.repository },
        };
      },
    },
    renameExtension: (githubId, fullName) => {
      if (options.renameError !== undefined) throw options.renameError;
      renames.push([githubId, fullName]);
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
  return {
    checks,
    calls,
    synced,
    renames,
    errors,
    counted,
    head,
    github,
    later,
    clock,
  };
}

describe("createProductExtensionChecks", () => {
  test("judges an extension repository that layers cleanly as valid at the synced head", async () => {
    const { checks } = setUp();

    expect(await checks.beginRound().check(KIT, { throttle: false })).toEqual({
      kind: "checked",
      fullName: "acme/kit",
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
      fullName: "acme/kit",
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
      empty: false,
    });
  });

  test("tells an origin without a commit from any other sync failure", async () => {
    const { checks } = setUp({ synced: false, emptyOrigin: true });

    expect(await checks.beginRound().check(KIT, { throttle: false })).toEqual({
      kind: "unsynced",
      empty: true,
    });
  });

  test("answers unsynced and reports when reading the commit throws", async () => {
    const { checks, errors } = setUp({ readError: new Error("git broke") });

    const outcome = await checks.beginRound().check(KIT, { throttle: false });

    expect([outcome, errors.length]).toEqual([
      { kind: "unsynced", empty: false },
      1,
    ]);
  });

  test("syncs a repository once per round, whatever the throttle", async () => {
    const { checks, calls } = setUp();
    const round = checks.beginRound();

    await round.check(KIT, { throttle: false });
    await round.check(KIT, { throttle: true });

    expect(calls.syncs).toBe(1);
  });

  test("treats two links with the same GitHub id as one repository in a round", async () => {
    const { checks, calls } = setUp();
    const round = checks.beginRound();

    await round.check(KIT, { throttle: false });
    await round.check(
      { fullName: "Acme/Old-Name", githubId: KIT.githubId },
      {
        throttle: false,
      },
    );

    expect([calls.syncs, calls.lookups]).toEqual([1, 1]);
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
      {
        kind: "checked",
        fullName: "acme/kit",
        sha: NEW_SHA,
        verdict: { kind: "valid" },
      },
    ]);
  });

  test("reports a read that keeps throwing once within the recheck wait", async () => {
    const { checks, errors, later } = setUp({
      readError: new Error("git broke"),
    });
    await checks.beginRound().check(KIT, { throttle: false });
    later(1000);

    await checks.beginRound().check(KIT, { throttle: false });

    expect(errors.length).toBe(1);
  });

  test("counts a read that throws within the recheck wait, instead of reporting it", async () => {
    const { checks, errors, counted } = setUp({
      readError: new Error("git broke"),
    });
    await checks.beginRound().check(KIT, { throttle: false });

    await checks.beginRound().check(KIT, { throttle: false });

    expect([errors.length, counted.length]).toEqual([1, 1]);
  });

  test("reports a thrown value that is not an Error as an Error", async () => {
    const { checks, errors } = setUp({ readError: "plain string" });

    await checks.beginRound().check(KIT, { throttle: false });

    expect(String(errors[0])).toBe("Error: plain string");
  });

  test("reports a read that throws again after the recheck wait", async () => {
    const { checks, errors, later } = setUp({
      readError: new Error("git broke"),
    });
    await checks.beginRound().check(KIT, { throttle: false });
    later(BLOCKED_RECHECK_MS);

    await checks.beginRound().check(KIT, { throttle: false });

    expect(errors.length).toBe(2);
  });

  test("does not keep the verdict of a read that threw", async () => {
    const { checks, calls } = setUp({ readError: new Error("git broke") });
    await checks.beginRound().check(KIT, { throttle: false });

    await checks.beginRound().check(KIT, { throttle: false });

    expect(calls.reads).toBe(2);
  });

  test("does not keep a verdict that has a file it could not read", async () => {
    const { checks, calls } = setUp({
      read: {
        ok: false,
        issues: [{ file: "mcp.json", problem: "unreadable" }],
      },
    });
    await checks.beginRound().check(KIT, { throttle: false });

    await checks.beginRound().check(KIT, { throttle: false });

    expect(calls.reads).toBe(2);
  });

  test("keeps a verdict whose other files are broken", async () => {
    const { checks, calls } = setUp({
      read: { ok: false, issues: [{ file: "mcp.json", problem: "not_json" }] },
    });
    await checks.beginRound().check(KIT, { throttle: false });

    await checks.beginRound().check(KIT, { throttle: false });

    expect(calls.reads).toBe(1);
  });

  describe("the access check by GitHub id", () => {
    test("answers denied, without syncing, when the owner is outside", async () => {
      const { checks, calls } = setUp({
        repository: { ...USABLE, owner: { kind: "user", login: "someone" } },
      });

      const outcome = await checks.beginRound().check(KIT, { throttle: false });

      expect([outcome, calls.syncs]).toEqual([
        { kind: "denied", reason: "owner_outside" },
        0,
      ]);
    });

    test("answers denied when the repository is archived", async () => {
      const { checks } = setUp({
        repository: { ...USABLE, isArchived: true },
      });

      expect(await checks.beginRound().check(KIT, { throttle: false })).toEqual(
        { kind: "denied", reason: "archived" },
      );
    });

    test("answers denied when the push permission is lost", async () => {
      const { checks } = setUp({
        repository: { ...USABLE, permission: "READ" },
      });

      expect(await checks.beginRound().check(KIT, { throttle: false })).toEqual(
        { kind: "denied", reason: "no_push" },
      );
    });

    test("answers not_found when the id no longer resolves", async () => {
      const { checks, calls } = setUp({ repository: null });

      const outcome = await checks.beginRound().check(KIT, { throttle: false });

      expect([outcome, calls.syncs]).toEqual([
        { kind: "denied", reason: "not_found" },
        0,
      ]);
    });

    test("remembers the denial as the last outcome", async () => {
      const { checks } = setUp({ repository: { ...USABLE, isArchived: true } });
      await checks.beginRound().check(KIT, { throttle: false });

      expect(checks.last(KIT.githubId)).toEqual({
        kind: "denied",
        reason: "archived",
      });
    });

    test("answers a denial from the last outcome within the recheck wait when throttled", async () => {
      const { checks, calls, later } = setUp({
        repository: { ...USABLE, isArchived: true },
      });
      await checks.beginRound().check(KIT, { throttle: false });
      later(BLOCKED_RECHECK_MS - 1);

      await checks.beginRound().check(KIT, { throttle: true });

      expect(calls.lookups).toBe(1);
    });

    test("asks GitHub again after a denial, once the recheck wait has passed", async () => {
      const { checks, calls, github, later } = setUp({
        repository: { ...USABLE, isArchived: true },
      });
      await checks.beginRound().check(KIT, { throttle: false });
      later(BLOCKED_RECHECK_MS);
      github.repository = USABLE;

      const outcome = await checks.beginRound().check(KIT, { throttle: true });

      expect([calls.lookups, outcome.kind]).toEqual([2, "checked"]);
    });

    test("reuses a fresh allowed answer instead of asking GitHub again", async () => {
      const { checks, calls, later } = setUp();
      await checks.beginRound().check(KIT, { throttle: false });
      later(GITHUB_CACHE_MAX_AGE_MS - 1);

      await checks.beginRound().check(KIT, { throttle: false });

      expect(calls.lookups).toBe(1);
    });

    test("asks GitHub again once the allowed answer is ten minutes old", async () => {
      const { checks, calls, later } = setUp();
      await checks.beginRound().check(KIT, { throttle: false });
      later(GITHUB_CACHE_MAX_AGE_MS);

      await checks.beginRound().check(KIT, { throttle: false });

      expect(calls.lookups).toBe(2);
    });

    test("notices a transfer when the allowed answer has gone stale", async () => {
      const { checks, github, later } = setUp();
      await checks.beginRound().check(KIT, { throttle: false });
      github.repository = {
        ...USABLE,
        owner: { kind: "user", login: "someone" },
      };
      later(GITHUB_CACHE_MAX_AGE_MS);

      expect(await checks.beginRound().check(KIT, { throttle: false })).toEqual(
        { kind: "denied", reason: "owner_outside" },
      );
    });

    test("does not reuse an allowed answer after a denial", async () => {
      const { checks, calls, github } = setUp();
      await checks.beginRound().check(KIT, { throttle: false });
      github.repository = { ...USABLE, isArchived: true };
      checks.forget(KIT.githubId);
      await checks.beginRound().check(KIT, { throttle: false });
      github.repository = USABLE;

      await checks.beginRound().check(KIT, { throttle: false });

      expect(calls.lookups).toBe(3);
    });

    test("asks GitHub again after forget, however fresh the allowed answer is", async () => {
      const { checks, calls } = setUp();
      await checks.beginRound().check(KIT, { throttle: false });

      checks.forget(KIT.githubId);
      await checks.beginRound().check(KIT, { throttle: false });

      expect(calls.lookups).toBe(2);
    });

    test("writes the new name back when the repository was renamed", async () => {
      const { checks, renames } = setUp({
        repository: { ...USABLE, fullName: "acme/kit-renamed" },
      });

      await checks.beginRound().check(KIT, { throttle: false });

      expect(renames).toEqual([["R_kit", "acme/kit-renamed"]]);
    });

    test("does not keep the allowed answer when writing the new name back throws", async () => {
      const world = setUp({
        repository: { ...USABLE, fullName: "acme/kit-renamed" },
        renameError: new Error("database is locked"),
      });
      await world.checks
        .beginRound()
        .check(KIT, { throttle: false })
        .catch(() => undefined);

      await world.checks
        .beginRound()
        .check(KIT, { throttle: false })
        .catch(() => undefined);

      expect(world.calls.lookups).toBe(2);
    });

    test("syncs and reads under the new name after a rename", async () => {
      const { checks, synced } = setUp({
        repository: { ...USABLE, fullName: "acme/kit-renamed" },
      });

      const outcome = await checks.beginRound().check(KIT, { throttle: false });

      expect([synced, outcome]).toMatchObject([
        ["acme/kit-renamed"],
        { kind: "checked", fullName: "acme/kit-renamed" },
      ]);
    });

    test("writes nothing back when the name is the same", async () => {
      const { checks, renames } = setUp();

      await checks.beginRound().check(KIT, { throttle: false });

      expect(renames).toEqual([]);
    });

    test("writes the rename back once, not on each reuse of the allowed answer", async () => {
      const { checks, renames } = setUp({
        repository: { ...USABLE, fullName: "acme/kit-renamed" },
      });
      await checks.beginRound().check(KIT, { throttle: false });

      await checks.beginRound().check(KIT, { throttle: false });

      expect(renames.length).toBe(1);
    });

    test("resolves a link whose name now points at a different repository by its id", async () => {
      // 古い名前が、別のリポジトリのものになっても、ID の答えだけを使う。
      const { checks, synced } = setUp({
        repository: { ...USABLE, fullName: "acme/kit-renamed" },
      });

      await checks
        .beginRound()
        .check(
          { fullName: "acme/taken-by-someone-else", githubId: KIT.githubId },
          { throttle: false },
        );

      expect(synced).toEqual(["acme/kit-renamed"]);
    });
  });

  describe("when GitHub cannot be asked", () => {
    test("answers unverified, without syncing", async () => {
      const { checks, calls } = setUp({ ghFailure: "gh_network" });

      const outcome = await checks.beginRound().check(KIT, { throttle: false });

      expect([outcome, calls.syncs]).toEqual([
        { kind: "unverified", failure: "gh_network" },
        0,
      ]);
    });

    test("does not remember the failure as the last outcome", async () => {
      const { checks } = setUp({ ghFailure: "gh_unauthenticated" });
      await checks.beginRound().check(KIT, { throttle: false });

      expect(checks.last(KIT.githubId)).toBeUndefined();
    });

    test("keeps the last outcome it had", async () => {
      const { checks, github, later } = setUp();
      await checks.beginRound().check(KIT, { throttle: false });
      github.failure = "gh_network";
      later(GITHUB_CACHE_MAX_AGE_MS);
      await checks.beginRound().check(KIT, { throttle: false });

      expect(checks.last(KIT.githubId)?.kind).toBe("checked");
    });

    test("does not trust a stale allowed answer", async () => {
      const { checks, github, later } = setUp();
      await checks.beginRound().check(KIT, { throttle: false });
      github.failure = "gh_network";
      later(GITHUB_CACHE_MAX_AGE_MS);

      expect(await checks.beginRound().check(KIT, { throttle: false })).toEqual(
        { kind: "unverified", failure: "gh_network" },
      );
    });

    test("asks once per round", async () => {
      const { checks, calls } = setUp({ ghFailure: "gh_network" });
      const round = checks.beginRound();

      await round.check(KIT, { throttle: false });
      await round.check(KIT, { throttle: false });

      expect(calls.lookups).toBe(1);
    });

    test("names the repository and the reason in the report", async () => {
      const { checks, errors } = setUp({ ghFailure: "gh_network" });

      await checks.beginRound().check(KIT, { throttle: false });

      expect(String(errors[0])).toBe(
        "Error: could not check the extension repository acme/kit on GitHub: gh_network",
      );
    });

    test("reports once within the recheck wait", async () => {
      const { checks, errors, later } = setUp({ ghFailure: "gh_network" });
      await checks.beginRound().check(KIT, { throttle: false });
      later(1000);

      await checks.beginRound().check(KIT, { throttle: false });

      expect(errors.length).toBe(1);
    });

    test("reports again after the recheck wait", async () => {
      const { checks, errors, later } = setUp({ ghFailure: "gh_network" });
      await checks.beginRound().check(KIT, { throttle: false });
      later(BLOCKED_RECHECK_MS);

      await checks.beginRound().check(KIT, { throttle: false });

      expect(errors.length).toBe(2);
    });

    test("reports a failure again right after GitHub answered", async () => {
      const { checks, errors, github } = setUp({ ghFailure: "gh_network" });
      await checks.beginRound().check(KIT, { throttle: false });
      github.failure = undefined;
      await checks.beginRound().check(KIT, { throttle: false });
      checks.forget(KIT.githubId);
      github.failure = "gh_network";

      await checks.beginRound().check(KIT, { throttle: false });

      expect(errors.length).toBe(2);
    });
  });

  describe("last", () => {
    test("is undefined before the first check", () => {
      const { checks } = setUp();

      expect(checks.last(KIT.githubId)).toBeUndefined();
    });

    test("is the outcome of the latest check", async () => {
      const { checks } = setUp();
      await checks.beginRound().check(KIT, { throttle: false });

      expect(checks.last(KIT.githubId)).toEqual({
        kind: "checked",
        fullName: "acme/kit",
        sha: SHA,
        verdict: { kind: "valid" },
      });
    });

    test("remembers that the repository could not be synced", async () => {
      const { checks } = setUp({ synced: false });
      await checks.beginRound().check(KIT, { throttle: false });

      expect(checks.last(KIT.githubId)).toEqual({
        kind: "unsynced",
        empty: false,
      });
    });
  });

  describe("invalidate", () => {
    test("keeps the last outcome, so the row keeps what it shows until a new answer exists", async () => {
      const { checks } = setUp();
      await checks.beginRound().check(KIT, { throttle: false });

      checks.invalidate(KIT.githubId);

      expect(checks.last(KIT.githubId)?.kind).toBe("checked");
    });

    test("keeps the last outcome when GitHub cannot be asked afterwards", async () => {
      const { checks, github } = setUp({
        repository: { ...USABLE, isArchived: true },
      });
      await checks.beginRound().check(KIT, { throttle: false });
      checks.invalidate(KIT.githubId);
      github.failure = "gh_network";

      await checks.beginRound().check(KIT, { throttle: false });

      expect(checks.last(KIT.githubId)).toEqual({
        kind: "denied",
        reason: "archived",
      });
    });

    test("makes the next check ask GitHub and sync again, however fresh the answers are", async () => {
      const { checks, calls } = setUp();
      await checks.beginRound().check(KIT, { throttle: false });

      checks.invalidate(KIT.githubId);
      await checks.beginRound().check(KIT, { throttle: true });

      expect([calls.lookups, calls.syncs, calls.reads]).toEqual([2, 2, 2]);
    });

    test("notes when the check was asked for", () => {
      const { checks, clock } = setUp();

      checks.invalidate(KIT.githubId);

      expect(checks.requestedAt(KIT.githubId)).toBe(clock.now.getTime());
    });
  });

  describe("forget", () => {
    test("drops the outcome, so that the next check syncs and reads again", async () => {
      const { checks, calls } = setUp();
      await checks.beginRound().check(KIT, { throttle: false });

      checks.forget(KIT.githubId);
      await checks.beginRound().check(KIT, { throttle: true });

      expect([
        checks.last(KIT.githubId)?.kind,
        calls.syncs,
        calls.reads,
      ]).toEqual(["checked", 2, 2]);
    });

    test("leaves no outcome until the next check", async () => {
      const { checks } = setUp();
      await checks.beginRound().check(KIT, { throttle: false });

      checks.forget(KIT.githubId);

      expect(checks.last(KIT.githubId)).toBeUndefined();
    });

    test("notes when the check was asked for", () => {
      const { checks, clock } = setUp();

      checks.forget(KIT.githubId);

      expect(checks.requestedAt(KIT.githubId)).toBe(clock.now.getTime());
    });

    test("has no request time for a repository that was never forgotten", () => {
      const { checks } = setUp();

      expect(checks.requestedAt(KIT.githubId)).toBeUndefined();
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
