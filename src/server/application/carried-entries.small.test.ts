import { describe, expect, test } from "bun:test";

import { carriedEntries } from "@/server/application/carried-entries";
import { marksOf } from "@/server/application/change-request-marks.test-support";
import type { Run } from "@/server/application/ports/run-repository";
import {
  AUTO_CONFLICT_ENTRY_BODY,
  type ChangeRequest,
  type ChangeRequestEntry,
  CONFLICT_ENTRY_BODY,
} from "@/server/domain/change-request";
import { REQUEST_ENTRIES_MAX } from "@/server/domain/github-comment";

const AT = new Date("2026-12-09T00:00:00.000Z");

const RUN: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-r1",
  workItemId: "item-1",
  attempt: 2,
  repository: "acme/web",
  branch: "feature/afk-1",
  startedAt: AT,
  startSha: null,
  phase: "publishing",
  fixCount: 0,
  result: "failed",
  failureKind: "no_commits",
  failureDetail: null,
  failedCheck: null,
  finishedAt: AT,
  activeMs: 0,
  costUsd: 0,
  sessionId: null,
  prNumber: 7,
  prUrl: null,
  extensions: null,
  pauseReason: null,
  pausedAt: null,
  resumeAt: null,
  resumeRequestedAt: null,
  pausedMs: 0,
  defaultBranch: null,
  heldSha: null,
  heldAt: null,
  pushAllowedSha: null,
  pushAllowedAt: null,
  pushAllowedEntry: null,
  closeReason: null,
  closeEntry: null,
  humanCommitCount: null,
  originRunId: "run-1",
  continuesRunId: null,
  baseSha: null,
  pushedSha: null,
  report: null,
  reportUnreadable: false,
  reviewReport: null,
  reviewReportUnreadable: false,
  changeSummary: null,
  autoReviewReasons: null,
  targetSha: null,
  conflictHeadSha: null,
  placeKind: null,
};

function githubEntry(
  id: string,
  overrides: Partial<ChangeRequestEntry> = {},
): ChangeRequestEntry {
  return {
    id,
    kind: "issue_comment",
    body: `Body of ${id}`,
    github: {
      nodeId: `IC_${id}`,
      databaseId: 1,
      threadNodeId: null,
      path: null,
      line: null,
      originalLine: null,
      startLine: null,
      diffHunk: null,
      commitOid: null,
      outdated: false,
      inForeignThread: false,
      commentedAt: AT,
    },
    reply: null,
    ...overrides,
  };
}

function request(
  entries: readonly ChangeRequestEntry[],
  overrides: Partial<ChangeRequest> = {},
): ChangeRequest {
  return {
    id: "req-1",
    workItemId: "item-1",
    originRunId: "run-1",
    entries,
    requestedAt: AT,
    runId: "run-r1",
    withdrawnAt: null,
    ...overrides,
  };
}

// ファクトリーが最後に push したコミット。指摘の既定のレビューした版と同じ。
const PUSHED = "a".repeat(40);

// `run` は、どの実行も同じ値で答えるか、実行の ID ごとに答える関数。
function carry(
  started: readonly ChangeRequest[],
  run: Run | null | ((runId: string) => Run) = RUN,
  originRunId = "run-1",
  lastPushed: string | null = PUSHED,
) {
  let next = 0;
  return carriedEntries(
    {
      changeRequests: {
        listMarksByPullRequest: (_workItemId, origin) =>
          marksOf(started, origin),
        findByRunId: (runId) =>
          started.find((request) => request.runId === runId),
      },
      runs: {
        findById: (runId) =>
          typeof run === "function" ? run(runId) : (run ?? undefined),
        lastPushedSha: () => lastPushed,
      },
      idGenerator: { generate: () => `new-${(next += 1)}` },
    },
    "item-1",
    originRunId,
  );
}

// レビューの指摘の中身。出どころを持つ。
function findingEntry(id: string, reviewedHeadSha: string): ChangeRequestEntry {
  return githubEntry(id, {
    kind: "review_finding",
    github: null,
    finding: {
      reviewRunId: "run-review",
      index: 0,
      reviewedHeadSha,
      label: "imo",
      depth: null,
      path: "src/a.ts",
      line: 3,
      title: "Reads twice",
    },
  });
}

// レビューの指摘だけの依頼。
function findingRequest(overrides: Partial<ChangeRequest> = {}): ChangeRequest {
  return request([{ ...findingEntry("f", PUSHED), body: "Finding." }], {
    id: "req-findings",
    ...overrides,
  });
}

describe("carriedEntries", () => {
  describe("a request of findings of a review that failed", () => {
    test("copies the findings", () => {
      expect(carry([findingRequest()]).map((entry) => entry.body)).toEqual([
        "Finding.",
      ]);
    });

    test("copies the origin of the findings", () => {
      expect(carry([findingRequest()])[0]?.finding?.title).toBe("Reads twice");
    });

    test("copies the findings with new IDs", () => {
      expect(carry([findingRequest()])[0]?.id).toBe("new-1");
    });

    test("copies the findings after a run that was canceled", () => {
      expect(
        carry([findingRequest()], { ...RUN, result: "canceled" }),
      ).toHaveLength(1);
    });

    test("copies nothing when the run succeeded", () => {
      expect(
        carry([findingRequest()], { ...RUN, result: "succeeded" }),
      ).toEqual([]);
    });

    describe("when the factory pushed after the review", () => {
      const MOVED = "b".repeat(40);

      test("drops the findings of the review of another head", () => {
        expect(carry([findingRequest()], RUN, "run-1", MOVED)).toEqual([]);
      });

      test("drops the findings when the last push is not known", () => {
        expect(carry([findingRequest()], RUN, "run-1", null)).toEqual([]);
      });

      test("keeps the comments of GitHub next to the findings that it drops", () => {
        const mixed = request([...findingRequest().entries, githubEntry("c")], {
          id: "req-mixed",
        });

        expect(
          carry([mixed], RUN, "run-1", MOVED).map((entry) => entry.body),
        ).toEqual(["Body of c"]);
      });

      test("keeps the findings of the review of the head and drops the others", () => {
        const mixed = request(
          [findingEntry("fresh", PUSHED), findingEntry("stale", MOVED)],
          { id: "req-two" },
        );

        expect(carry([mixed]).map((entry) => entry.body)).toEqual([
          "Body of fresh",
        ]);
      });
    });
  });

  test("copies the comments of a run that failed", () => {
    expect(carry([request([githubEntry("a"), githubEntry("b")])])).toEqual([
      {
        id: "new-1",
        kind: "issue_comment",
        body: "Body of a",
        github: githubEntry("a").github,
      },
      {
        id: "new-2",
        kind: "issue_comment",
        body: "Body of b",
        github: githubEntry("b").github,
      },
    ]);
  });

  test("copies the comments of a run that was canceled", () => {
    expect(
      carry([request([githubEntry("a")])], { ...RUN, result: "canceled" }),
    ).toHaveLength(1);
  });

  test("copies a comment that has a reply, so that a run that answered some and failed loses none", () => {
    expect(
      carry([
        request([
          githubEntry("a", {
            reply: { kind: "fix", body: "Done.", repliedAt: AT },
          }),
        ]),
      ]).map((entry) => entry.body),
    ).toEqual(["Body of a"]);
  });

  test("copies a comment that has a reply without the reply", () => {
    expect(
      carry([
        request([
          githubEntry("a", {
            reply: { kind: "fix", body: "Done.", repliedAt: AT },
          }),
        ]),
      ])[0],
    ).not.toHaveProperty("reply");
  });

  test("skips an entry that a person typed", () => {
    expect(
      carry([
        request([githubEntry("typed", { kind: "screen", github: null })]),
      ]),
    ).toEqual([]);
  });

  test("skips an entry that asks to resolve the conflict, so that a failed resolution is asked for again", () => {
    expect(
      carry([
        request([
          githubEntry("conflict", {
            kind: "conflict",
            github: null,
            body: CONFLICT_ENTRY_BODY,
          }),
        ]),
      ]),
    ).toEqual([]);
  });

  test("skips an entry that the factory queued, so that a failed resolution is not asked for again by itself", () => {
    expect(
      carry([
        request([
          githubEntry("auto", {
            kind: "auto_conflict",
            github: null,
            body: AUTO_CONFLICT_ENTRY_BODY,
          }),
        ]),
      ]),
    ).toEqual([]);
  });

  test("copies the comments next to an entry that asks to resolve the conflict, and not the entry", () => {
    expect(
      carry([
        request([
          githubEntry("conflict", {
            kind: "conflict",
            github: null,
            body: CONFLICT_ENTRY_BODY,
          }),
          githubEntry("a"),
        ]),
      ]).map((entry) => entry.kind),
    ).toEqual(["issue_comment"]);
  });

  test.each(["succeeded", "running", "paused"] as const)(
    "copies nothing after a run that is %s",
    (result) => {
      expect(carry([request([githubEntry("a")])], { ...RUN, result })).toEqual(
        [],
      );
    },
  );

  test("copies nothing when the run cannot be found", () => {
    expect(carry([request([githubEntry("a")])], null)).toEqual([]);
  });

  test("copies nothing when the request that started the run cannot be read", () => {
    expect(
      carriedEntries(
        {
          changeRequests: {
            listMarksByPullRequest: () => [
              {
                id: "req-1",
                runId: "run-r1",
                withdrawn: false,
                hasHumanEntry: false,
                hasCiEntry: false,
                ciFixDeclined: false,
                countsTowardStreak: true,
                skippedForCarryOver: false,
              },
            ],
            findByRunId: () => undefined,
          },
          runs: { findById: () => RUN, lastPushedSha: () => null },
          idGenerator: { generate: () => "new" },
        },
        "item-1",
        "run-1",
      ),
    ).toEqual([]);
  });

  test("copies nothing when no request started a run", () => {
    expect(carry([])).toEqual([]);
  });

  test("copies nothing from a request that has no run", () => {
    expect(carry([request([githubEntry("a")], { runId: null })])).toEqual([]);
  });

  test("copies nothing from the request of another pull request", () => {
    expect(carry([request([githubEntry("a")])], RUN, "run-other")).toEqual([]);
  });

  describe("a request that came after the run that failed", () => {
    const failed = request([githubEntry("a")], { id: "req-a" });
    const LATER = new Date(AT.getTime() + 1000);

    test("copies nothing after a request that was withdrawn", () => {
      expect(
        carry([
          request([githubEntry("b")], {
            id: "req-b",
            runId: null,
            withdrawnAt: LATER,
            requestedAt: LATER,
          }),
          failed,
        ]),
      ).toEqual([]);
    });

    test("copies nothing after a request that is queued", () => {
      expect(
        carry([
          request([githubEntry("b")], {
            id: "req-b",
            runId: null,
            requestedAt: LATER,
          }),
          failed,
        ]),
      ).toEqual([]);
    });

    test("copies nothing of the run before when the run after it did not fail", () => {
      expect(
        carry(
          [
            request([githubEntry("b")], {
              id: "req-b",
              runId: "run-r2",
              requestedAt: LATER,
            }),
            failed,
          ],
          { ...RUN, id: "run-r2", result: "succeeded" },
        ),
      ).toEqual([]);
    });

    test("copies the comments of a withdrawn request of another pull request nowhere", () => {
      expect(
        carry([
          request([githubEntry("b")], {
            id: "req-b",
            originRunId: "run-other",
            runId: null,
            withdrawnAt: LATER,
            requestedAt: LATER,
          }),
          failed,
        ]).map((entry) => entry.body),
      ).toEqual(["Body of a"]);
    });
  });

  describe("a request that holds only entries that the factory queued, after the run that failed", () => {
    const failed = request([githubEntry("a")], { id: "req-a" });
    const LATER = new Date(AT.getTime() + 1000);
    const auto = (overrides: Partial<ChangeRequest>) =>
      request(
        [
          githubEntry("auto", {
            kind: "auto_conflict",
            github: null,
            body: AUTO_CONFLICT_ENTRY_BODY,
          }),
        ],
        { id: "req-auto", requestedAt: LATER, ...overrides },
      );

    test.each<[string, Partial<ChangeRequest>, Run["result"]]>([
      ["queued", { runId: null }, "failed"],
      ["withdrawn", { runId: null, withdrawnAt: LATER }, "failed"],
      ["started and succeeded", { runId: "run-auto" }, "succeeded"],
      ["started and failed", { runId: "run-auto" }, "failed"],
      ["started and canceled", { runId: "run-auto" }, "canceled"],
    ])(
      "still copies the comments of the run before it when it is %s",
      (_case, overrides, result) => {
        expect(
          carry([auto(overrides), failed], (runId) =>
            runId === "run-auto" ? { ...RUN, id: "run-auto", result } : RUN,
          ).map((entry) => entry.body),
        ).toEqual(["Body of a"]);
      },
    );

    test("copies nothing from the request of the factory itself, when nothing is before it", () => {
      expect(
        carry([auto({ runId: "run-auto" })], (runId) => ({
          ...RUN,
          id: runId,
        })),
      ).toEqual([]);
    });

    test("copies nothing after a request that a human upgraded, as it holds an entry that a human asked for", () => {
      expect(
        carry([
          request(
            [
              githubEntry("conflict", {
                kind: "conflict",
                github: null,
                body: CONFLICT_ENTRY_BODY,
              }),
            ],
            { id: "req-up", runId: null, requestedAt: LATER },
          ),
          failed,
        ]),
      ).toEqual([]);
    });

    test("copies nothing of the run before when a request of a comment came after it and the factory's request after that", () => {
      expect(
        carry(
          [
            auto({ runId: null, requestedAt: new Date(LATER.getTime() + 1) }),
            request([githubEntry("b")], {
              id: "req-b",
              runId: "run-r2",
              requestedAt: LATER,
            }),
            failed,
          ],
          { ...RUN, id: "run-r2", result: "succeeded" },
        ),
      ).toEqual([]);
    });
  });

  test("uses only the latest request of the pull request", () => {
    expect(
      carry([
        request([githubEntry("new")], { id: "req-2" }),
        request([githubEntry("old")], { id: "req-1" }),
      ]).map((entry) => entry.body),
    ).toEqual(["Body of new"]);
  });

  test("copies no more than the cap of a request", () => {
    expect(
      carry([
        request(
          Array.from({ length: REQUEST_ENTRIES_MAX + 3 }, (_, index) =>
            githubEntry(`g-${index}`),
          ),
        ),
      ]),
    ).toHaveLength(REQUEST_ENTRIES_MAX);
  });
});
