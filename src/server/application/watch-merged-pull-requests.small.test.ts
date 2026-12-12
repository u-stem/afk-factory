import { describe, expect, test } from "bun:test";

import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { WatchedMerge } from "@/server/application/ports/post-merge-watch-store";
import { createWatchMergedPullRequests } from "@/server/application/watch-merged-pull-requests";
import {
  type MergeCheckState,
  POST_MERGE_CI_NONE_AFTER_MS,
  POST_MERGE_WATCH_WINDOW_MS,
  type PostMergeCi,
} from "@/server/domain/post-merge";

const NOW = new Date("2026-12-12T00:00:00.000Z");
const RECENT = new Date(NOW.getTime() - 60 * 60 * 1000);
const OLD = new Date(NOW.getTime() - POST_MERGE_CI_NONE_AFTER_MS - 1);

function merge(
  runId: string,
  overrides: Partial<WatchedMerge> = {},
): WatchedMerge {
  return {
    runId,
    repository: "acme/web",
    prNumber: 7,
    mergeCommitSha: runId.padEnd(40, "0"),
    defaultBranch: "main",
    mergedAt: RECENT,
    postMergeCi: null,
    revertedAt: null,
    ...overrides,
  };
}

type Options = {
  merges?: readonly WatchedMerge[];
  /** 読む問い合わせごとの答え。リポジトリの名前から引く。ないリポジトリは、何も答えに入れない。 */
  answers?: Readonly<
    Record<string, GithubAnswer<Map<string, MergeCheckState>>>
  >;
  /** 登録しているリポジトリの正式な表記。省くと `acme/web` と `acme/api`。 */
  registered?: readonly string[];
  stopped?:
    | boolean
    | "after_first_read"
    | "before_turn"
    | "during_sync"
    | "during_search"
    | "after_first_write";
  /** 複製を最新にした結果。鍵は `<リポジトリ> <ブランチ>`。ないものは、ブランチの先頭 `HEAD` で成功する。 */
  syncs?: Readonly<
    Record<string, Awaited<ReturnType<GitWorkspace["sync"]>> | "throw">
  >;
  /** マージのコミットが、ブランチの先頭の祖先か。鍵はマージのコミット。ないものは祖先である。`throw` なら例外を投げる。 */
  ancestors?: Readonly<Record<string, boolean | "throw">>;
  /** マージのコミットより後のコミットのメッセージ。鍵はマージのコミット。ないものは空。 */
  messages?: Readonly<Record<string, readonly string[]>>;
};

const HEAD = "9".repeat(40);

// 偽の ports で1回分を組み立て、呼び出しと書き込みを記録する。
function setUp(options: Options = {}) {
  const reads: [string, readonly string[]][] = [];
  const recorded: [string, PostMergeCi][] = [];
  const reverted: [string, Date][] = [];
  const git: string[] = [];
  const listed: number[] = [];
  const logs: string[] = [];
  const errors: unknown[] = [];
  let stopped = options.stopped === true;
  const watch = createWatchMergedPullRequests({
    store: {
      listWatched: (sinceMs) => {
        listed.push(sinceMs);
        return options.merges ?? [];
      },
      recordCi: (runId, result) => {
        if (options.stopped === "after_first_write") stopped = true;
        recorded.push([runId, result]);
        return true;
      },
      recordRevert: (runId, at) => {
        if (options.stopped === "after_first_write") stopped = true;
        reverted.push([runId, at]);
        return true;
      },
    },
    git: {
      sync: async (fullName, branch) => {
        git.push(`sync ${fullName} ${branch}`);
        if (options.stopped === "during_sync") stopped = true;
        const planned = options.syncs?.[`${fullName} ${branch}`];
        if (planned === "throw") throw new Error("SECRET git output");
        return (
          planned ?? {
            ok: true,
            defaultBranch: "main",
            sha: HEAD,
            branchHead: HEAD,
          }
        );
      },
      isAncestor: async (fullName, ancestor, descendant) => {
        git.push(`isAncestor ${fullName} ${ancestor} ${descendant}`);
        const answer = options.ancestors?.[ancestor] ?? true;
        if (answer === "throw") throw new Error("SECRET git output");
        return answer;
      },
      commitsBetween: async (fullName, base, head) => {
        git.push(`commitsBetween ${fullName} ${base} ${head}`);
        if (options.stopped === "during_search") stopped = true;
        return (options.messages?.[base] ?? []).map((message, index) => ({
          sha: String(index).padStart(40, "0"),
          message,
        }));
      },
    },
    gitTurn: async (task) => {
      git.push("turn");
      if (options.stopped === "before_turn") stopped = true;
      return task();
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
  return { watch, reads, recorded, reverted, git, listed, logs, errors };
}

function states(
  ...entries: [string, MergeCheckState][]
): GithubAnswer<Map<string, MergeCheckState>> {
  return { ok: true, value: new Map(entries) };
}

describe("createWatchMergedPullRequests", () => {
  test("looks at the merges ingested within the window", async () => {
    const { watch, listed } = setUp();

    await watch();

    expect(listed).toEqual([NOW.getTime() - POST_MERGE_WATCH_WINDOW_MS]);
  });

  test("does not ask GitHub when there is nothing to watch", async () => {
    const { watch, reads } = setUp();

    await watch();

    expect(reads).toEqual([]);
  });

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

      expect(recorded).toEqual([["a", expected]]);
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

    expect(recorded).toEqual([["a", "none"]]);
  });

  test("changes nothing for a commit that GitHub did not answer", async () => {
    const { watch, recorded } = setUp({
      merges: [merge("a"), merge("b")],
      answers: { "acme/web": states(["b".padEnd(40, "0"), "success"]) },
    });

    await watch();

    expect(recorded).toEqual([["b", "passed"]]);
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

    expect(recorded).toEqual([["a", "passed"]]);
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

    expect(listed).toEqual([]);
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
        listWatched: () => {
          throw failure;
        },
        recordCi: () => false,
        recordRevert: () => false,
      },
      products: { listRegisteredRepositories: () => [] },
      github: { readMergeCheckStates: async () => states() },
      git: {
        sync: async () => ({ ok: false, detail: "unused" }),
        isAncestor: async () => false,
        commitsBetween: async () => [],
      },
      gitTurn: (task) => task(),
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

describe("createWatchMergedPullRequests looking for reverts", () => {
  const A = "a".padEnd(40, "0");
  const B = "b".padEnd(40, "0");
  const REVERT = `Revert "feat: add it"\n\nThis reverts commit ${A}.`;

  test("writes the time of the round when a later commit reverts the merge", async () => {
    const { watch, reverted } = setUp({
      merges: [merge("a")],
      messages: { [A]: ["fix: something else", REVERT] },
    });

    await watch();

    expect(reverted).toEqual([["a", NOW]]);
  });

  test("writes nothing when no later commit reverts the merge", async () => {
    const { watch, reverted } = setUp({
      merges: [merge("a")],
      messages: { [A]: ["fix: something else"] },
    });

    await watch();

    expect(reverted).toEqual([]);
  });

  test("writes nothing for a commit that reverts another merge", async () => {
    const { watch, reverted } = setUp({
      merges: [merge("a")],
      messages: { [A]: [`This reverts commit ${B}.`] },
    });

    await watch();

    expect(reverted).toEqual([]);
  });

  test("updates the clone of the target branch of the pull request", async () => {
    const { watch, git } = setUp({
      merges: [merge("a", { defaultBranch: "release/1.x" })],
    });

    await watch();

    expect(git.filter((call) => call.startsWith("sync"))).toEqual([
      "sync acme/web release/1.x",
    ]);
  });

  test("updates the clone once for several merges of the same repository and branch", async () => {
    const { watch, git } = setUp({ merges: [merge("a"), merge("b")] });

    await watch();

    expect(git.filter((call) => call.startsWith("sync"))).toHaveLength(1);
  });

  test("updates the clone of each repository", async () => {
    const { watch, git } = setUp({
      merges: [merge("a"), merge("b", { repository: "acme/api" })],
    });

    await watch();

    expect(git.filter((call) => call.startsWith("sync"))).toEqual([
      "sync acme/web main",
      "sync acme/api main",
    ]);
  });

  test("updates the clone of each branch of a repository", async () => {
    const { watch, git } = setUp({
      merges: [merge("a"), merge("b", { defaultBranch: "trunk" })],
    });

    await watch();

    expect(git.filter((call) => call.startsWith("sync"))).toEqual([
      "sync acme/web main",
      "sync acme/web trunk",
    ]);
  });

  test("searches the commits between the merge and the head that the update returned", async () => {
    const { watch, git } = setUp({ merges: [merge("a")] });

    await watch();

    expect(git.filter((call) => call.startsWith("commitsBetween"))).toEqual([
      `commitsBetween acme/web ${A} ${HEAD}`,
    ]);
  });

  test("takes the git turn for each group", async () => {
    const { watch, git } = setUp({
      merges: [merge("a"), merge("b", { repository: "acme/api" })],
    });

    await watch();

    expect(git.filter((call) => call === "turn")).toHaveLength(2);
  });

  test("searches nothing when the merge is not in the history of the branch", async () => {
    const { watch, git, reverted } = setUp({
      merges: [merge("a")],
      ancestors: { [A]: false },
      messages: { [A]: [REVERT] },
    });

    await watch();

    expect([
      git.some((call) => call.startsWith("commitsBetween")),
      reverted,
    ]).toEqual([false, []]);
  });

  test("does not look for a revert of a merge that has one already", async () => {
    const { watch, git } = setUp({
      merges: [merge("a", { revertedAt: RECENT })],
    });

    await watch();

    expect(git).toEqual([]);
  });

  test("does not look for a revert of a merge whose target branch is not known", async () => {
    const { watch, git } = setUp({
      merges: [merge("a", { defaultBranch: null })],
    });

    await watch();

    expect(git).toEqual([]);
  });

  test("still reads the checks of a merge that has a revert already", async () => {
    const { watch, reads } = setUp({
      merges: [merge("a", { revertedAt: RECENT })],
    });

    await watch();

    expect(reads).toEqual([["acme/web", [A]]]);
  });

  test("still looks for a revert of a merge whose CI result is decided", async () => {
    const { watch, reverted } = setUp({
      merges: [merge("a", { postMergeCi: "passed" })],
      messages: { [A]: [REVERT] },
    });

    await watch();

    expect(reverted).toEqual([["a", NOW]]);
  });

  test("does not read the checks of a merge whose CI result is decided", async () => {
    const { watch, reads } = setUp({
      merges: [merge("a", { postMergeCi: "failed" })],
    });

    await watch();

    expect(reads).toEqual([]);
  });

  test("logs a fixed sentence with the repository when the clone cannot be updated", async () => {
    const { watch, logs } = setUp({
      merges: [merge("a")],
      syncs: { "acme/web main": { ok: false, detail: "SECRET detail" } },
    });

    await watch();

    expect(logs).toEqual([
      "Could not update the clone of acme/web to look for reverts",
    ]);
  });

  test("goes on to the next repository when a clone cannot be updated", async () => {
    const { watch, reverted } = setUp({
      merges: [merge("a"), merge("b", { repository: "acme/api" })],
      syncs: { "acme/web main": { ok: false, detail: "x" } },
      messages: { [B]: [`This reverts commit ${B}.`] },
    });

    await watch();

    expect(reverted).toEqual([["b", NOW]]);
  });

  test("does not repeat the log when the clone cannot be updated in the next round", async () => {
    const { watch, logs } = setUp({
      merges: [merge("a")],
      syncs: { "acme/web main": { ok: false, detail: "x" } },
    });

    await watch();
    await watch();

    expect(logs).toHaveLength(1);
  });

  test("searches nothing when the branch is not on origin", async () => {
    const { watch, git } = setUp({
      merges: [merge("a")],
      syncs: {
        "acme/web main": { ok: true, defaultBranch: "main", sha: HEAD },
      },
    });

    await watch();

    expect(git.some((call) => call.startsWith("isAncestor"))).toBe(false);
  });

  test("logs a fixed sentence without the git output when a merge cannot be searched", async () => {
    const { watch, logs } = setUp({
      merges: [merge("a", { prNumber: 7 })],
      ancestors: { [A]: "throw" },
    });

    await watch();

    expect(logs).toEqual([
      "Could not look for a revert of the pull request acme/web#7",
    ]);
  });

  test("goes on to the next merge when one cannot be searched", async () => {
    const { watch, reverted } = setUp({
      merges: [merge("a"), merge("b")],
      ancestors: { [A]: "throw" },
      messages: { [B]: [`This reverts commit ${B}.`] },
    });

    await watch();

    expect(reverted).toEqual([["b", NOW]]);
  });

  test("does not hand a search failure to onError", async () => {
    const { watch, errors } = setUp({
      merges: [merge("a")],
      ancestors: { [A]: "throw" },
    });

    await watch();

    expect(errors).toEqual([]);
  });

  test("does not log the text of a commit message", async () => {
    const { watch, logs } = setUp({
      merges: [merge("a")],
      messages: { [A]: [`SECRET text\n\nThis reverts commit ${A}.`] },
    });

    await watch();

    expect(logs.join("\n")).not.toContain("SECRET");
  });

  test("does not update a clone when the server stopped while waiting for the turn", async () => {
    const { watch, git } = setUp({
      merges: [merge("a")],
      stopped: "before_turn",
    });

    await watch();

    expect(git.some((call) => call.startsWith("sync"))).toBe(false);
  });

  test("does not take the turn for the next group after the server is stopped", async () => {
    const { watch, git } = setUp({
      merges: [merge("a"), merge("b", { repository: "acme/api" })],
      stopped: "before_turn",
    });

    await watch();

    expect(git.filter((call) => call === "turn")).toHaveLength(1);
  });
});

describe("createWatchMergedPullRequests for repositories that were removed", () => {
  const removed = { registered: ["acme/api"] };

  test("does not ask GitHub about a repository that is not registered any more", async () => {
    const { watch, reads } = setUp({ ...removed, merges: [merge("a")] });

    await watch();

    expect(reads).toEqual([]);
  });

  test("does not touch the clone of a repository that is not registered any more", async () => {
    const { watch, git } = setUp({ ...removed, merges: [merge("a")] });

    await watch();

    expect(git).toEqual([]);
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

      expect(recorded).toEqual([["b", "passed"]]);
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

  test("does not search the history when the server stopped while the clone was updated", async () => {
    const { watch, git } = setUp({
      merges: [merge("a")],
      stopped: "during_sync",
    });

    await watch();

    expect(git.some((call) => call.startsWith("isAncestor"))).toBe(false);
  });

  test("writes no revert when the server stopped while the history was searched", async () => {
    const { watch, reverted } = setUp({
      merges: [merge("a")],
      messages: {
        ["a".padEnd(40, "0")]: [`This reverts commit ${"a".padEnd(40, "0")}.`],
      },
      stopped: "during_search",
    });

    await watch();

    expect(reverted).toEqual([]);
  });

  test("writes no more reverts once the server stopped", async () => {
    const a = "a".padEnd(40, "0");
    const b = "b".padEnd(40, "0");
    const { watch, reverted } = setUp({
      merges: [
        merge("a", { postMergeCi: "passed" }),
        merge("b", { postMergeCi: "passed" }),
      ],
      messages: {
        [a]: [`This reverts commit ${a}.`],
        [b]: [`This reverts commit ${b}.`],
      },
      stopped: "after_first_write",
    });

    await watch();

    expect(reverted).toHaveLength(1);
  });
});

describe("createWatchMergedPullRequests when git throws while the clone is updated", () => {
  const throwing = { syncs: { "acme/web main": "throw" } } as const;

  test("logs a fixed sentence with the repository only", async () => {
    const { watch, logs } = setUp({ ...throwing, merges: [merge("a")] });

    await watch();

    expect(logs).toEqual([
      "Could not update the clone of acme/web to look for reverts",
    ]);
  });

  test("does not hand the exception to onError", async () => {
    const { watch, errors } = setUp({ ...throwing, merges: [merge("a")] });

    await watch();

    expect(errors).toEqual([]);
  });

  test("goes on to the next repository", async () => {
    const b = "b".padEnd(40, "0");
    const { watch, reverted } = setUp({
      ...throwing,
      merges: [merge("a"), merge("b", { repository: "acme/api" })],
      messages: { [b]: [`This reverts commit ${b}.`] },
    });

    await watch();

    expect(reverted).toEqual([["b", NOW]]);
  });
});
