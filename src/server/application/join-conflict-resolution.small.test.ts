import { describe, expect, test } from "bun:test";

import {
  createJoinableStatus,
  isJoinedResolution,
  mergedForCi,
  type OpenPullRequestStatus,
} from "@/server/application/join-conflict-resolution";
import type { ChangeRequestMark } from "@/server/application/ports/change-request-repository";
import type { PullRequestStatus } from "@/server/application/ports/pull-request-host";
import { fakeContext } from "@/server/application/run-work-item-context.test-support";
import type { ChangeRequestEntry } from "@/server/domain/change-request";
import { AUTOMATED_REVISION_LIMIT } from "@/server/domain/comment-intake";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { WorkItemKind } from "@/server/domain/work-item";

const HEAD = "a".repeat(40);
const OTHER = "b".repeat(40);
const ORIGIN = {
  ...fakeContext(new Date("2026-12-23T08:00:00.000Z")).run,
  id: "run-1",
  defaultBranch: "main",
};

const CONFLICTING: OpenPullRequestStatus = {
  state: "open",
  mergeable: "conflicting",
  baseRefName: "main",
  headSha: HEAD,
  approved: false,
  autoMerge: false,
};

// 実行を始めた依頼の印。
function mark(runId: string, hasHumanEntry: boolean): ChangeRequestMark {
  return {
    id: `request-of-${runId}`,
    runId,
    withdrawn: false,
    hasHumanEntry,
    hasCiEntry: false,
    ciFixDeclined: false,
    countsTowardStreak: true,
    skippedForCarryOver: false,
  };
}

const COMMENT_RUNS = Array.from({ length: AUTOMATED_REVISION_LIMIT }, (_, i) =>
  mark(`comment-${i}`, false),
);

type Options = {
  readonly autoRun?: boolean;
  readonly status?: PullRequestStatus | undefined;
  readonly known?: OpenPullRequestStatus;
  readonly marked?: boolean;
  readonly head?: string;
  readonly kind?: WorkItemKind;
  readonly marks?: readonly ChangeRequestMark[];
  readonly reviewUndecided?: boolean;
  readonly withoutOrigin?: boolean;
  readonly stopped?: Error;
};

async function decide(options: Options = {}) {
  let reads = 0;
  const joinable = createJoinableStatus({
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        autoRun: options.autoRun ?? true,
      }),
    },
    pullRequests: {
      state: async () => {
        reads += 1;
        return "status" in options ? options.status : CONFLICTING;
      },
    },
    pullRequestConflicts: { has: () => options.marked ?? false },
    runs: {
      findById: () => (options.withoutOrigin === true ? undefined : ORIGIN),
      lastPushedSha: () => HEAD,
      pushedAfter: () => false,
      pushedSince: () => false,
    },
    changeRequests: {
      listMarksByPullRequest: () => options.marks ?? [mark("run-2", true)],
      lastAutomaticAttempt: () => undefined,
    },
    reviewHold: () => options.reviewUndecided ?? false,
  });
  const status = await joinable(
    {
      check: () => {
        if (options.stopped !== undefined) throw options.stopped;
      },
    },
    {
      run: { id: "run-2", repository: "acme/blog" },
      itemKind: options.kind ?? "feature",
      originRunId: "run-1",
      prNumber: 7,
      head: options.head ?? HEAD,
      known: options.known,
    },
  );
  return { status, reads };
}

describe("createJoinableStatus", () => {
  test("returns the status that it read when the factory may resolve the conflict by itself", async () => {
    expect(await decide()).toEqual({ status: CONFLICTING, reads: 1 });
  });

  test("does not read the pull request again when the caller has read it", async () => {
    expect(await decide({ known: CONFLICTING })).toEqual({
      status: CONFLICTING,
      reads: 0,
    });
  });

  test("reads nothing from GitHub while auto run is off", async () => {
    expect(await decide({ autoRun: false })).toEqual({
      status: undefined,
      reads: 0,
    });
  });

  test.each([
    ["the state cannot be read", { status: undefined }],
    ["the pull request is closed", { status: { state: "closed" as const } }],
    [
      "there is no conflict",
      { status: { ...CONFLICTING, mergeable: "mergeable" as const } },
    ],
    [
      "GitHub has not computed it and there is no mark",
      { status: { ...CONFLICTING, mergeable: "unknown" as const } },
    ],
    [
      "the pull request is approved",
      { status: { ...CONFLICTING, approved: true } },
    ],
    ["auto-merge is set", { status: { ...CONFLICTING, autoMerge: true } }],
    ["the fetched head is not the pushed commit", { head: OTHER }],
    ["the work item is a setup", { kind: "setup" as const }],
    ["the findings of the review are undecided", { reviewUndecided: true }],
    ["the run that made the pull request is gone", { withoutOrigin: true }],
  ] as const)("returns nothing when %s", async (_name, options) => {
    expect((await decide(options)).status).toBeUndefined();
  });

  test("uses the mark of the sync while GitHub has not computed the conflict", async () => {
    const status = { ...CONFLICTING, mergeable: "unknown" as const };

    expect((await decide({ status, marked: true })).status).toEqual(status);
  });

  test("compares the fetched head, not the head that GitHub answers", async () => {
    const status = { ...CONFLICTING, headSha: OTHER };

    expect((await decide({ status })).status).toEqual(status);
  });

  test("does not count the run itself, so the last run that comments may start joins", async () => {
    const marks = [mark("run-2", false), ...COMMENT_RUNS.slice(1)];

    expect((await decide({ marks })).status).toEqual(CONFLICTING);
  });

  test("returns nothing when the runs before it already reached the limit", async () => {
    const marks = [mark("run-2", false), ...COMMENT_RUNS];

    expect((await decide({ marks })).status).toBeUndefined();
  });

  test("starts the count again for a run that a person asked for", async () => {
    const marks = [mark("run-2", true), ...COMMENT_RUNS];

    expect((await decide({ marks })).status).toEqual(CONFLICTING);
  });

  test("throws the stop that came while it read the pull request", async () => {
    const stopped = new Error("stopped");

    await expect(decide({ stopped })).rejects.toBe(stopped);
  });
});

const MERGED = { headSha: "head" };

const entryOf = (
  kind: ChangeRequestEntry["kind"],
  ci?: ChangeRequestEntry["ci"],
): ChangeRequestEntry => ({
  id: "entry-1",
  kind,
  github: null,
  body: "",
  reply: null,
  ...(ci === undefined ? {} : { ci }),
});

describe("isJoinedResolution", () => {
  test.each([
    [null, "screen", false],
    [MERGED, "screen", true],
    [MERGED, "review_finding", true],
    [MERGED, "conflict", false],
    [MERGED, "auto_conflict", false],
  ] as const)(
    "for the resolution %p and a %s entry, it is %p",
    (resolution, kind, joined) => {
      expect(isJoinedResolution(resolution, { entries: [entryOf(kind)] })).toBe(
        joined,
      );
    },
  );
});

describe("mergedForCi", () => {
  const combination = { headSha: "head", baseCombination: true };

  test.each<
    [
      string,
      typeof MERGED | null,
      ChangeRequestEntry["ci"],
      { forCi: boolean; joined: boolean },
    ]
  >([
    [
      "a combination with the default branch",
      MERGED,
      combination,
      { forCi: true, joined: false },
    ],
    [
      "a run without a merge",
      null,
      combination,
      { forCi: false, joined: false },
    ],
    [
      "a cause in the pull request",
      MERGED,
      { headSha: "head", baseCombination: false },
      { forCi: false, joined: true },
    ],
    [
      "a failure of an earlier head",
      MERGED,
      { headSha: "old", baseCombination: true },
      { forCi: false, joined: true },
    ],
    ["a missing record", MERGED, null, { forCi: false, joined: true }],
  ])("tells the merge for %s", (_name, resolution, ci, expected) => {
    const request = {
      entries: [entryOf("screen"), entryOf("auto_ci", ci)],
    };

    expect({
      forCi: mergedForCi(resolution, request),
      joined: isJoinedResolution(resolution, request),
    }).toEqual(expected);
  });
});
