import { describe, expect, test } from "bun:test";

import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { PostMergeCheck } from "@/server/application/ports/post-merge-watch-store";
import { createWatchMergedPullRequests } from "@/server/application/watch-merged-pull-requests";
import {
  type DefaultBranchHead,
  type MergeCheckState,
  POST_MERGE_CI_NONE_AFTER_MS,
  type PostMergeCi,
} from "@/server/domain/post-merge";

const NOW = new Date("2026-12-12T00:00:00.000Z");
const RECENT = new Date(NOW.getTime() - 5 * 60 * 1000);
const OLD = new Date(NOW.getTime() - POST_MERGE_CI_NONE_AFTER_MS - 1);

function merge(
  runId: string,
  overrides: Partial<PostMergeCheck> = {},
): PostMergeCheck {
  return {
    runId,
    workItemId: `item-${runId}`,
    ci: null,
    repository: "acme/web",
    prNumber: 7,
    mergeCommitSha: runId.padEnd(40, "0"),
    mergedAt: RECENT,
    ...overrides,
  };
}

type Options = {
  merges?: readonly PostMergeCheck[];
  /** 読む問い合わせごとの答え。リポジトリの名前から引く。ないリポジトリは、何も答えに入れない。 */
  answers?: Readonly<
    Record<string, GithubAnswer<Map<string, MergeCheckState>>>
  >;
  /** 既定のブランチの先頭を読む問い合わせの答え。リポジトリの名前から引く。ないリポジトリは、読めない(null)。 */
  heads?: Readonly<Record<string, GithubAnswer<DefaultBranchHead | null>>>;
  /** 登録しているリポジトリの正式な表記。省くと `acme/web` と `acme/api`。 */
  registered?: readonly string[];
  stopped?:
    | boolean
    | "after_listing"
    | "after_first_read"
    | "after_first_write"
    | "after_head_read";
};

// 偽の ports で1回分を組み立て、呼び出しと書き込みを記録する。
function setUp(options: Options = {}) {
  const reads: [string, readonly string[]][] = [];
  const headReads: [string, string][] = [];
  const recorded: [string, PostMergeCi, Date][] = [];
  const released: [string, Date][] = [];
  const recovered: [string, Date][] = [];
  let listed = 0;
  const logs: string[] = [];
  const errors: unknown[] = [];
  let stopped = options.stopped === true;
  const watch = createWatchMergedPullRequests({
    store: {
      listChecking: () => {
        listed += 1;
        if (options.stopped === "after_listing") stopped = true;
        return options.merges ?? [];
      },
      recordCi: (runId, result, at) => {
        if (options.stopped === "after_first_write") stopped = true;
        recorded.push([runId, result, at]);
        return true;
      },
      releaseUnwatched: (runId, at) => {
        released.push([runId, at]);
        return true;
      },
      finishRecovered: (runId, at) => {
        recovered.push([runId, at]);
        return true;
      },
    },
    products: {
      listRegisteredRepositories: () =>
        (options.registered ?? ["acme/web", "acme/api"]).map(
          (fullName, index) => ({
            id: `repo-${index}`,
            productId: "product-1",
            fullName,
            githubId: null,
          }),
        ),
    },
    github: {
      readMergeCheckStates: async (fullName, shas) => {
        reads.push([fullName, shas]);
        if (options.stopped === "after_first_read") stopped = true;
        return options.answers?.[fullName] ?? { ok: true, value: new Map() };
      },
      readDefaultBranchHead: async (fullName, sha) => {
        headReads.push([fullName, sha]);
        if (options.stopped === "after_head_read") stopped = true;
        return options.heads?.[fullName] ?? { ok: true, value: null };
      },
    },
    clock: { now: () => NOW },
    isStopped: () => stopped,
    log: (message) => {
      logs.push(message);
    },
    onError: (error) => {
      errors.push(error);
    },
  });
  return {
    watch,
    reads,
    headReads,
    recorded,
    released,
    recovered,
    listed: () => listed,
    logs,
    errors,
  };
}

function states(
  ...entries: [string, MergeCheckState][]
): GithubAnswer<Map<string, MergeCheckState>> {
  return { ok: true, value: new Map(entries) };
}

describe("createWatchMergedPullRequests", () => {
  test("reads the items that wait for the CI", async () => {
    const { watch, listed } = setUp();

    await watch();

    expect(listed()).toBe(1);
  });

  test("does not ask GitHub or read the registered repositories when nothing waits", async () => {
    const { watch, reads } = setUp();

    await watch();

    expect(reads).toEqual([]);
  });

  test("keeps reading the commit of an item whose CI failed", async () => {
    const { watch, reads } = setUp({
      merges: [merge("a", { ci: "failed" })],
    });

    await watch();

    expect(reads).toEqual([["acme/web", ["a".padEnd(40, "0")]]]);
  });

  test("records the pass of a CI that failed before", async () => {
    const { watch, recorded } = setUp({
      merges: [merge("a", { ci: "failed" })],
      answers: { "acme/web": states(["a".padEnd(40, "0"), "success"]) },
    });

    await watch();

    expect(recorded).toEqual([["a", "passed", NOW]]);
  });

  test.each<MergeCheckState>(["failure", "pending", "none"])(
    "keeps the failure when the checks are %s afterwards",
    async (state) => {
      const { watch, recorded } = setUp({
        merges: [merge("a", { ci: "failed", mergedAt: OLD })],
        answers: { "acme/web": states(["a".padEnd(40, "0"), state]) },
      });

      await watch();

      expect(recorded).toEqual([]);
    },
  );

  test("reads the commits of one repository in one call", async () => {
    const { watch, reads } = setUp({
      merges: [merge("a"), merge("b")],
    });

    await watch();

    expect(reads).toEqual([
      ["acme/web", ["a".padEnd(40, "0"), "b".padEnd(40, "0")]],
    ]);
  });

  test("reads each repository on its own", async () => {
    const { watch, reads } = setUp({
      merges: [merge("a"), merge("b", { repository: "acme/api" })],
    });

    await watch();

    expect(reads.map(([repository]) => repository)).toEqual([
      "acme/web",
      "acme/api",
    ]);
  });

  test.each([
    ["success", "passed"],
    ["failure", "failed"],
  ] satisfies [MergeCheckState, PostMergeCi][])(
    "records %s as %s",
    async (state, expected) => {
      const { watch, recorded } = setUp({
        merges: [merge("a")],
        answers: { "acme/web": states(["a".padEnd(40, "0"), state]) },
      });

      await watch();

      expect(recorded).toEqual([["a", expected, NOW]]);
    },
  );

  test("leaves a check that has not finished for the next round", async () => {
    const { watch, recorded } = setUp({
      merges: [merge("a")],
      answers: { "acme/web": states(["a".padEnd(40, "0"), "pending"]) },
    });

    await watch();

    expect(recorded).toEqual([]);
  });

  test("leaves a recent merge without checks for the next round", async () => {
    const { watch, recorded } = setUp({
      merges: [merge("a")],
      answers: { "acme/web": states(["a".padEnd(40, "0"), "none"]) },
    });

    await watch();

    expect(recorded).toEqual([]);
  });

  test("decides there is no CI for an old merge without checks", async () => {
    const { watch, recorded } = setUp({
      merges: [merge("a", { mergedAt: OLD })],
      answers: { "acme/web": states(["a".padEnd(40, "0"), "none"]) },
    });

    await watch();

    expect(recorded).toEqual([["a", "none", NOW]]);
  });

  test("changes nothing for a commit that GitHub did not answer", async () => {
    const { watch, recorded } = setUp({
      merges: [merge("a"), merge("b")],
      answers: { "acme/web": states(["b".padEnd(40, "0"), "success"]) },
    });

    await watch();

    expect(recorded).toEqual([["b", "passed", NOW]]);
  });

  test("stops the round when GitHub cannot be read", async () => {
    const { watch, reads } = setUp({
      merges: [merge("a"), merge("b", { repository: "acme/api" })],
      answers: {
        "acme/web": { ok: false, failure: "gh_rate_limited" },
      },
    });

    await watch();

    expect(reads.map(([repository]) => repository)).toEqual(["acme/web"]);
  });

  test("keeps the results of the repositories read before the failure", async () => {
    const { watch, recorded } = setUp({
      merges: [merge("a"), merge("b", { repository: "acme/api" })],
      answers: {
        "acme/web": states(["a".padEnd(40, "0"), "success"]),
        "acme/api": { ok: false, failure: "gh_network" },
      },
    });

    await watch();

    expect(recorded).toEqual([["a", "passed", NOW]]);
  });

  test("logs a fixed sentence with the repository only when GitHub cannot be read", async () => {
    const { watch, logs } = setUp({
      merges: [merge("a")],
      answers: { "acme/web": { ok: false, failure: "gh_rate_limited" } },
    });

    await watch();

    expect(logs).toEqual([
      "Could not read the check state of the merge commits of acme/web (gh_rate_limited)",
    ]);
  });

  test("logs a fixed sentence with the repository only when a merge commit cannot be found", async () => {
    const { watch, logs } = setUp({
      merges: [merge("a")],
      answers: { "acme/web": states() },
    });

    await watch();

    expect(logs).toEqual([
      "Could not find the merge commit of a pull request of acme/web",
    ]);
  });

  test("does not repeat the same log in the next round", async () => {
    const { watch, logs } = setUp({
      merges: [merge("a")],
      answers: { "acme/web": { ok: false, failure: "gh_rate_limited" } },
    });

    await watch();
    await watch();

    expect(logs).toHaveLength(1);
  });

  test("logs again when the failure comes back after a good round", async () => {
    const answers: Record<
      string,
      GithubAnswer<Map<string, MergeCheckState>>
    > = {
      "acme/web": { ok: false, failure: "gh_rate_limited" },
    };
    const { watch, logs } = setUp({ merges: [merge("a")], answers });
    await watch();
    answers["acme/web"] = states();
    await watch();
    answers["acme/web"] = { ok: false, failure: "gh_rate_limited" };

    await watch();

    expect(logs).toHaveLength(2);
  });

  test("does nothing when the server is stopped", async () => {
    const { watch, listed } = setUp({ merges: [merge("a")], stopped: true });

    await watch();

    expect(listed()).toBe(0);
  });

  test("does not read the next repository after the server is stopped", async () => {
    const { watch, reads } = setUp({
      merges: [merge("a"), merge("b", { repository: "acme/api" })],
      stopped: "after_first_read",
    });

    await watch();

    expect(reads).toHaveLength(1);
  });

  test("hands an exception to onError and ends the round", async () => {
    const failure = new Error("database is locked");
    const errors: unknown[] = [];
    const watch = createWatchMergedPullRequests({
      store: {
        listChecking: () => {
          throw failure;
        },
        recordCi: () => false,
        releaseUnwatched: () => false,
        finishRecovered: () => false,
      },
      products: { listRegisteredRepositories: () => [] },
      github: {
        readMergeCheckStates: async () => states(),
        readDefaultBranchHead: async () => ({ ok: true, value: null }),
      },
      clock: { now: () => NOW },
      isStopped: () => false,
      log: () => undefined,
      onError: (error) => {
        errors.push(error);
      },
    });

    await watch();

    expect(errors).toEqual([failure]);
  });
});

describe("createWatchMergedPullRequests for repositories that were removed", () => {
  const removed = { registered: ["acme/api"] };

  test("does not ask GitHub about a repository that is not registered any more", async () => {
    const { watch, reads } = setUp({ ...removed, merges: [merge("a")] });

    await watch();

    expect(reads).toEqual([]);
  });

  test("finishes the item of a repository that is not registered any more without a result", async () => {
    const { watch, released } = setUp({ ...removed, merges: [merge("a")] });

    await watch();

    expect(released).toEqual([["a", NOW]]);
  });

  test("does not finish the item of a repository that is still registered", async () => {
    const { watch, released } = setUp({ merges: [merge("a")] });

    await watch();

    expect(released).toEqual([]);
  });

  test("leaves the item of a repository that is not registered any more alone when its failure is decided", async () => {
    const { watch, released } = setUp({
      ...removed,
      merges: [merge("a", { ci: "failed" })],
    });

    await watch();

    expect(released).toEqual([]);
  });

  test("does not finish another item once the server is stopped", async () => {
    const { watch, released } = setUp({
      ...removed,
      merges: [merge("a")],
      stopped: "after_listing",
    });

    await watch();

    expect(released).toEqual([]);
  });

  test("keeps watching the registered repositories", async () => {
    const { watch, reads } = setUp({
      ...removed,
      merges: [merge("a"), merge("b", { repository: "acme/api" })],
    });

    await watch();

    expect(reads.map(([repository]) => repository)).toEqual(["acme/api"]);
  });

  test("matches the registered name without regard to letter case", async () => {
    const { watch, reads } = setUp({
      registered: ["Acme/Web"],
      merges: [merge("a")],
    });

    await watch();

    expect(reads).toHaveLength(1);
  });
});

describe("createWatchMergedPullRequests when GitHub fails", () => {
  test.each([
    "gh_rate_limited",
    "gh_unauthenticated",
    "gh_token_rejected",
    "gh_network",
    "gh_missing",
  ] as const)("stops reading the next repository after %s", async (failure) => {
    const { watch, reads } = setUp({
      merges: [merge("a"), merge("b", { repository: "acme/api" })],
      answers: { "acme/web": { ok: false, failure } },
    });

    await watch();

    expect(reads).toHaveLength(1);
  });

  test.each(["gh_unexpected", "gh_timeout"] as const)(
    "goes on to the next repository after %s",
    async (failure) => {
      const { watch, recorded } = setUp({
        merges: [merge("a"), merge("b", { repository: "acme/api" })],
        answers: {
          "acme/web": { ok: false, failure },
          "acme/api": states(["b".padEnd(40, "0"), "success"]),
        },
      });

      await watch();

      expect(recorded).toEqual([["b", "passed", NOW]]);
    },
  );

  test("logs the failure of each repository once", async () => {
    const { watch, logs } = setUp({
      merges: [merge("a"), merge("b", { repository: "acme/api" })],
      answers: {
        "acme/web": { ok: false, failure: "gh_unexpected" },
        "acme/api": { ok: false, failure: "gh_unexpected" },
      },
    });

    await watch();
    await watch();

    expect(logs).toHaveLength(2);
  });
});

describe("createWatchMergedPullRequests when the server stops in the middle", () => {
  test("writes no CI result when the server stopped while GitHub was read", async () => {
    const { watch, recorded } = setUp({
      merges: [merge("a")],
      answers: { "acme/web": states(["a".padEnd(40, "0"), "success"]) },
      stopped: "after_first_read",
    });

    await watch();

    expect(recorded).toEqual([]);
  });

  test("writes no more CI results once the server stopped", async () => {
    const { watch, recorded } = setUp({
      merges: [merge("a"), merge("b")],
      answers: {
        "acme/web": states(
          ["a".padEnd(40, "0"), "success"],
          ["b".padEnd(40, "0"), "success"],
        ),
      },
      stopped: "after_first_write",
    });

    await watch();

    expect(recorded).toHaveLength(1);
  });

  test("does not read the next repository once a write stopped the server", async () => {
    const { watch, reads } = setUp({
      merges: [merge("a"), merge("b", { repository: "acme/api" })],
      answers: {
        "acme/web": states(["a".padEnd(40, "0"), "success"]),
        "acme/api": states(["b".padEnd(40, "0"), "success"]),
      },
      stopped: "after_first_write",
    });

    await watch();

    expect(reads).toHaveLength(1);
  });
});

// `acme/web` の既定のブランチの先頭の答え。
function head(
  state: MergeCheckState,
  containsCommit = true,
): Record<string, GithubAnswer<DefaultBranchHead | null>> {
  return { "acme/web": { ok: true, value: { state, containsCommit } } };
}

describe("createWatchMergedPullRequests for a commit whose CI failed", () => {
  const failed = merge("a", { ci: "failed" });
  const answers = { "acme/web": states([failed.mergeCommitSha, "failure"]) };

  test("finishes the item when the head contains the commit and passed", async () => {
    const { watch, recovered } = setUp({
      merges: [failed],
      answers,
      heads: head("success"),
    });

    await watch();

    expect(recovered).toEqual([["a", NOW]]);
  });

  test("keeps the failure as the result", async () => {
    const { watch, recorded } = setUp({
      merges: [failed],
      answers,
      heads: head("success"),
    });

    await watch();

    expect(recorded).toEqual([]);
  });

  test("finishes the item while its own CI runs again", async () => {
    const { watch, recovered } = setUp({
      merges: [failed],
      answers: { "acme/web": states([failed.mergeCommitSha, "pending"]) },
      heads: head("success"),
    });

    await watch();

    expect(recovered).toEqual([["a", NOW]]);
  });

  test("records the pass of its own CI without reading the head", async () => {
    const { watch, recorded, headReads } = setUp({
      merges: [failed],
      answers: { "acme/web": states([failed.mergeCommitSha, "success"]) },
      heads: head("success"),
    });

    await watch();

    expect([recorded, headReads]).toEqual([[["a", "passed", NOW]], []]);
  });

  test("tells the failure first, before it looks at the head", async () => {
    const { watch, recorded, recovered } = setUp({
      merges: [merge("a")],
      answers,
      heads: head("success"),
    });

    await watch();

    expect([recorded, recovered]).toEqual([[["a", "failed", NOW]], []]);
  });

  test.each<[string, MergeCheckState, boolean]>([
    ["failed too", "failure", true],
    ["has not finished", "pending", true],
    ["was cancelled", "cancelled", true],
    ["has no checks", "none", true],
    ["does not contain the commit", "success", false],
  ])("leaves the item waiting when the head %s", async (_case, state, has) => {
    const { watch, recovered } = setUp({
      merges: [failed],
      answers,
      heads: head(state, has),
    });

    await watch();

    expect(recovered).toEqual([]);
  });

  test("leaves the item waiting when the head could not be read", async () => {
    const { watch, recovered } = setUp({ merges: [failed], answers });

    await watch();

    expect(recovered).toEqual([]);
  });

  test("does not finish the item after the server is stopped", async () => {
    const { watch, recovered } = setUp({
      merges: [failed],
      answers,
      heads: head("success"),
      stopped: "after_head_read",
    });

    await watch();

    expect(recovered).toEqual([]);
  });
});

describe("createWatchMergedPullRequests for a commit whose checks were cancelled", () => {
  const cancelled = merge("a");
  const answers = {
    "acme/web": states([cancelled.mergeCommitSha, "cancelled"]),
  };

  test("reads the head of the default branch with the commit", async () => {
    const { watch, headReads } = setUp({ merges: [cancelled], answers });

    await watch();

    expect(headReads).toEqual([["acme/web", cancelled.mergeCommitSha]]);
  });

  test("does not read the head when no commit was cancelled", async () => {
    const { watch, headReads } = setUp({
      merges: [cancelled],
      answers: { "acme/web": states([cancelled.mergeCommitSha, "failure"]) },
    });

    await watch();

    expect(headReads).toEqual([]);
  });

  test("passes the commit when the head contains it and passed", async () => {
    const { watch, recorded } = setUp({
      merges: [cancelled],
      answers,
      heads: head("success"),
    });

    await watch();

    expect(recorded).toEqual([["a", "passed", NOW]]);
  });

  test("fails the commit when the head contains it and failed", async () => {
    const { watch, recorded } = setUp({
      merges: [cancelled],
      answers,
      heads: head("failure"),
    });

    await watch();

    expect(recorded).toEqual([["a", "failed", NOW]]);
  });

  test("passes a commit that failed before when the head contains it and passed", async () => {
    const { watch, recorded } = setUp({
      merges: [merge("a", { ci: "failed" })],
      answers,
      heads: head("success"),
    });

    await watch();

    expect(recorded).toEqual([["a", "passed", NOW]]);
  });

  test("does not record the failure again when the head still fails", async () => {
    const { watch, recorded } = setUp({
      merges: [merge("a", { ci: "failed" })],
      answers,
      heads: head("failure"),
    });

    await watch();

    expect(recorded).toEqual([]);
  });

  test.each<[string, MergeCheckState]>([
    ["pending", "pending"],
    ["without checks", "none"],
    ["cancelled too", "cancelled"],
  ])("decides nothing when the head is %s", async (_case, state) => {
    const { watch, recorded } = setUp({
      merges: [cancelled],
      answers,
      heads: head(state),
    });

    await watch();

    expect(recorded).toEqual([]);
  });

  test("decides nothing when the head does not contain the commit", async () => {
    const { watch, recorded } = setUp({
      merges: [cancelled],
      answers,
      heads: head("success", false),
    });

    await watch();

    expect(recorded).toEqual([]);
  });

  test("decides nothing when the head could not be read, and logs it", async () => {
    const { watch, recorded, logs } = setUp({ merges: [cancelled], answers });

    await watch();

    expect([recorded, logs]).toEqual([
      [],
      ["Could not read the head of the default branch of acme/web"],
    ]);
  });

  test("keeps the answers of the other commits when the head query fails", async () => {
    const other = merge("b");
    const { watch, recorded } = setUp({
      merges: [cancelled, other],
      answers: {
        "acme/web": states(
          [cancelled.mergeCommitSha, "cancelled"],
          [other.mergeCommitSha, "success"],
        ),
      },
      heads: { "acme/web": { ok: false, failure: "gh_timeout" } },
    });

    await watch();

    expect(recorded).toEqual([["b", "passed", NOW]]);
  });

  test("logs the failure of the head query with its kind", async () => {
    const { watch, logs } = setUp({
      merges: [cancelled],
      answers,
      heads: { "acme/web": { ok: false, failure: "gh_timeout" } },
    });

    await watch();

    expect(logs).toEqual([
      "Could not read the head of the default branch of acme/web (gh_timeout)",
    ]);
  });

  test("goes on to the next repository after a failure that is not for all", async () => {
    const other = merge("b", { repository: "acme/api" });
    const { watch, reads } = setUp({
      merges: [cancelled, other],
      answers: {
        "acme/web": states([cancelled.mergeCommitSha, "cancelled"]),
        "acme/api": states([other.mergeCommitSha, "success"]),
      },
      heads: { "acme/web": { ok: false, failure: "gh_timeout" } },
    });

    await watch();

    expect(reads.map(([repository]) => repository)).toEqual([
      "acme/web",
      "acme/api",
    ]);
  });

  test("stops the round after a failure that is for all repositories", async () => {
    const other = merge("b", { repository: "acme/api" });
    const { watch, reads } = setUp({
      merges: [cancelled, other],
      answers: {
        "acme/web": states([cancelled.mergeCommitSha, "cancelled"]),
        "acme/api": states([other.mergeCommitSha, "success"]),
      },
      heads: { "acme/web": { ok: false, failure: "gh_rate_limited" } },
    });

    await watch();

    expect(reads.map(([repository]) => repository)).toEqual(["acme/web"]);
  });

  test("does not read the head again for the next cancelled commit after a failure", async () => {
    const second = merge("b");
    const { watch, headReads } = setUp({
      merges: [cancelled, second],
      answers: {
        "acme/web": states(
          [cancelled.mergeCommitSha, "cancelled"],
          [second.mergeCommitSha, "cancelled"],
        ),
      },
      heads: { "acme/web": { ok: false, failure: "gh_timeout" } },
    });

    await watch();

    expect(headReads).toHaveLength(1);
  });

  test("does not write a result after the server is stopped", async () => {
    const { watch, recorded } = setUp({
      merges: [cancelled],
      answers,
      heads: head("success"),
      stopped: "after_head_read",
    });

    await watch();

    expect(recorded).toEqual([]);
  });
});
