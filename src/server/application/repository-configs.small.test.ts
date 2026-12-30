import { describe, expect, test } from "bun:test";

import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import {
  BLOCKED_RECHECK_MS,
  createRepositoryConfigs,
} from "@/server/application/repository-configs";

const SHA = "a".repeat(40);
const NEW_SHA = "b".repeat(40);
const PRESENT: RepoConfigRead = {
  kind: "present",
  config: {
    setup: [],
    checks: [{ name: "test", run: "bun test" }],
    prTemplate: null,
    protectedPaths: [],
    workflowChanges: "hold",
  },
};

function setUp(
  options: {
    readonly synced?: boolean;
    readonly text?: string;
    /** 前の名前のフォルダにだけある、設定のファイルの文面。 */
    readonly formerText?: string;
  } = {},
) {
  const clock = { now: new Date("2026-12-07T09:00:00.000Z") };
  const head = { sha: SHA };
  const calls = { syncs: 0, reads: 0 };
  const errors: unknown[] = [];
  const configs = createRepositoryConfigs({
    git: {
      sync: async () => {
        calls.syncs += 1;
        return options.synced === false
          ? { ok: false, detail: "offline" }
          : { ok: true, defaultBranch: "main", sha: head.sha };
      },
      readFile: async (_repository, _sha, path) => {
        if (path.startsWith(".afk-factory/")) return options.formerText;
        calls.reads += 1;
        return options.text;
      },
    },
    parseRepoConfig: (text) =>
      text === undefined ? { kind: "missing" } : PRESENT,
    clock: { now: () => clock.now },
    onError: (error) => {
      errors.push(error);
    },
  });
  const later = (ms: number) => {
    clock.now = new Date(clock.now.getTime() + ms);
  };
  return { configs, calls, errors, head, later };
}

describe("createRepositoryConfigs", () => {
  test("tells that the last sync failed", async () => {
    const { configs } = setUp({ synced: false });
    expect(configs.syncFailed("acme/web")).toBe(false);

    await configs.beginRound().check("acme/web", { throttle: false });

    expect(configs.syncFailed("acme/web")).toBe(true);
  });

  test("does not tell that a sync that worked failed", async () => {
    const { configs } = setUp({ text: "{}" });

    await configs.beginRound().check("acme/web", { throttle: false });

    expect(configs.syncFailed("acme/web")).toBe(false);
  });

  test("forgets that the last sync failed, without reporting it again", async () => {
    const { configs, errors } = setUp({ synced: false });
    await configs.beginRound().check("acme/web", { throttle: false });

    configs.forget("Acme/Web");

    expect(configs.syncFailed("acme/web")).toBe(false);
    await configs.beginRound().check("acme/web", { throttle: false });
    expect(configs.syncFailed("acme/web")).toBe(true);
    expect(errors).toHaveLength(1);
  });

  test("reads the config at the synced head", async () => {
    const { configs } = setUp({ text: "{}" });

    expect(
      await configs.beginRound().check("acme/web", { throttle: false }),
    ).toEqual({ kind: "checked", sha: SHA, read: PRESENT });
  });

  test("syncs a repository once per round", async () => {
    const { configs, calls } = setUp();
    const round = configs.beginRound();

    await round.check("acme/web", { throttle: false });
    await round.check("acme/web", { throttle: true });

    expect(calls.syncs).toBe(1);
  });

  test("skips a sync within the recheck wait when asked to throttle", async () => {
    const { configs, later } = setUp();
    await configs.beginRound().check("acme/web", { throttle: false });
    later(BLOCKED_RECHECK_MS - 1);

    expect(
      await configs.beginRound().check("acme/web", { throttle: true }),
    ).toEqual({ kind: "throttled" });
  });

  test("syncs again once the recheck wait has passed", async () => {
    const { configs, calls, later } = setUp();
    await configs.beginRound().check("acme/web", { throttle: false });
    later(BLOCKED_RECHECK_MS);

    await configs.beginRound().check("acme/web", { throttle: true });

    expect(calls.syncs).toBe(2);
  });

  test("syncs a repository it has not synced even when asked to throttle", async () => {
    const { configs, calls } = setUp();

    await configs.beginRound().check("acme/web", { throttle: true });

    expect(calls.syncs).toBe(1);
  });

  test("returns unsynced when the sync fails", async () => {
    const { configs } = setUp({ synced: false });

    expect(
      await configs.beginRound().check("acme/web", { throttle: false }),
    ).toEqual({ kind: "unsynced" });
  });

  test("reports a failed sync once within the recheck wait", async () => {
    const { configs, errors } = setUp({ synced: false });
    await configs.beginRound().check("acme/web", { throttle: false });
    await configs.beginRound().check("acme/web", { throttle: false });

    expect(errors).toHaveLength(1);
  });

  test("reports a failed sync again once the recheck wait has passed", async () => {
    const { configs, errors, later } = setUp({ synced: false });
    await configs.beginRound().check("acme/web", { throttle: false });
    later(BLOCKED_RECHECK_MS);
    await configs.beginRound().check("acme/web", { throttle: false });

    expect(errors).toHaveLength(2);
  });

  test("reuses a present read at the same head", async () => {
    const { configs, calls } = setUp({ text: "{}" });
    await configs.beginRound().check("acme/web", { throttle: false });
    await configs.beginRound().check("acme/web", { throttle: false });

    expect(calls.reads).toBe(1);
  });

  test("reads again when the head moved", async () => {
    const { configs, calls, head } = setUp({ text: "{}" });
    await configs.beginRound().check("acme/web", { throttle: false });
    head.sha = NEW_SHA;
    await configs.beginRound().check("acme/web", { throttle: false });

    expect(calls.reads).toBe(2);
  });

  test("reads the config of the former folder", async () => {
    const { configs } = setUp({ formerText: "{}" });
    await configs.beginRound().check("acme/web", { throttle: false });

    expect(configs.last("acme/web")?.read).toEqual(PRESENT);
  });

  test("reads a missing config again at the same head", async () => {
    const { configs, calls } = setUp();
    await configs.beginRound().check("acme/web", { throttle: false });
    await configs.beginRound().check("acme/web", { throttle: false });

    expect(calls.reads).toBe(2);
  });

  test("remembers the last read, including a missing one", async () => {
    const { configs } = setUp();
    await configs.beginRound().check("acme/web", { throttle: false });

    expect(configs.last("acme/web")).toEqual({
      sha: SHA,
      read: { kind: "missing" },
    });
  });

  test("knows nothing of a repository it has not checked", () => {
    const { configs } = setUp();
    expect(configs.last("acme/web")).toBeUndefined();
  });

  test("forgets the last read", async () => {
    const { configs } = setUp();
    await configs.beginRound().check("acme/web", { throttle: false });

    configs.forget("acme/web");

    expect(configs.last("acme/web")).toBeUndefined();
  });

  test("forgets the last read of a name in another case", async () => {
    const { configs } = setUp();
    await configs.beginRound().check("acme/web", { throttle: false });

    configs.forget("Acme/Web");

    expect(configs.last("acme/web")).toBeUndefined();
  });

  test("keeps the last read of another repository", async () => {
    const { configs } = setUp();
    await configs.beginRound().check("acme/web", { throttle: false });

    configs.forget("acme/api");

    expect(configs.last("acme/web")).toEqual({
      sha: SHA,
      read: { kind: "missing" },
    });
  });

  test("syncs a repository forgotten by a name in another case within the recheck wait", async () => {
    const { configs, calls } = setUp();
    await configs.beginRound().check("acme/web", { throttle: false });
    configs.forget("Acme/Web");

    await configs.beginRound().check("acme/web", { throttle: true });

    expect(calls.syncs).toBe(2);
  });

  test("syncs a forgotten repository within the recheck wait", async () => {
    const { configs, calls } = setUp();
    await configs.beginRound().check("acme/web", { throttle: false });
    configs.forget("acme/web");

    await configs.beginRound().check("acme/web", { throttle: true });

    expect(calls.syncs).toBe(2);
  });
});
