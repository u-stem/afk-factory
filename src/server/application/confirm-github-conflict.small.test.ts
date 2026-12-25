import { describe, expect, test } from "bun:test";

import {
  confirmGithubConflict,
  CONFLICT_READ_INTERVAL_MS,
  CONFLICT_READS_MAX,
} from "@/server/application/confirm-github-conflict";
import type { PullRequestStatus } from "@/server/application/ports/pull-request-host";
import { RunFailure } from "@/server/application/run-work-item-context";

const HEAD = "a".repeat(40);
const TARGET = "b".repeat(40);

function open(
  mergeable: "mergeable" | "conflicting" | "unknown",
  headSha: string | null = HEAD,
): PullRequestStatus {
  return {
    state: "open",
    mergeable,
    baseRefName: "main",
    headSha,
    approved: false,
    autoMerge: false,
  };
}

const CONFLICTING = open("conflicting");
const UNKNOWN = open("unknown");

// `answers` の1つ目は、準備が既に読んだ状態。尽きたら、最後の答えを返し続ける。
function setUp(
  answers: readonly [PullRequestStatus, ...(PullRequestStatus | undefined)[]],
  options: {
    readonly contained?: boolean | Error;
    /** この回数だけ待った後の `stop.check()` で、止まったことにする。0 なら、待つ前の確かめで止まる。 */
    readonly stopAfterWaits?: number;
    /** この回数だけ読んだ後の `stop.check()` で、止まったことにする。 */
    readonly stopAfterReads?: number;
  } = {},
) {
  const [first, ...later] = answers;
  const waits: number[] = [];
  const ancestors: unknown[] = [];
  let reads = 0;
  const run = () =>
    confirmGithubConflict(
      {
        git: {
          isAncestor: async (...asked) => {
            ancestors.push(asked);
            const contained = options.contained ?? false;
            if (contained instanceof Error) throw contained;
            return contained;
          },
        },
        pullRequests: {
          state: async () => {
            reads += 1;
            return later.length === 0
              ? first
              : later[Math.min(reads, later.length) - 1];
          },
        },
        wait: async (milliseconds) => {
          waits.push(milliseconds);
        },
      },
      {
        check: () => {
          if (
            waits.length === options.stopAfterWaits ||
            reads === options.stopAfterReads
          ) {
            throw new Error("stopped");
          }
        },
      },
      {
        repository: "acme/blog",
        prNumber: 7,
        head: HEAD,
        target: TARGET,
        first,
      },
    );
  return { run, waits, ancestors, reads: () => reads };
}

describe("confirmGithubConflict", () => {
  test("is stale, without asking GitHub, when the pull request has the tip of the default branch", async () => {
    const world = setUp([CONFLICTING], { contained: true });

    expect([await world.run(), world.ancestors, world.reads()]).toEqual([
      "stale",
      [["acme/blog", TARGET, HEAD]],
      0,
    ]);
  });

  test("is stale at once when the first answer is mergeable", async () => {
    const world = setUp([open("mergeable")]);

    expect([await world.run(), world.waits]).toEqual(["stale", []]);
  });

  test("is stale when GitHub takes the conflict back", async () => {
    const world = setUp([CONFLICTING, open("mergeable")]);

    expect(await world.run()).toBe("stale");
  });

  test("is conflicting when two answers in a row say so, with a wait between them", async () => {
    const world = setUp([CONFLICTING, CONFLICTING]);

    expect([await world.run(), world.waits]).toEqual([
      "conflicting",
      [CONFLICT_READ_INTERVAL_MS],
    ]);
  });

  test.each([
    ["an answer that is not computed", UNKNOWN],
    ["an unreadable answer", undefined],
    ["an answer about another head", open("conflicting", TARGET)],
    ["an answer without a head", open("conflicting", null)],
  ])("starts to count again after %s", async (_case, between) => {
    const world = setUp([CONFLICTING, between, CONFLICTING, CONFLICTING]);

    expect([await world.run(), world.reads()]).toEqual(["conflicting", 3]);
  });

  test("does not take a mergeable answer about another head", async () => {
    const world = setUp([open("mergeable", TARGET), CONFLICTING, CONFLICTING]);

    expect(await world.run()).toBe("conflicting");
  });

  test("takes two conflicting answers that end at the last read", async () => {
    const world = setUp([UNKNOWN, UNKNOWN, UNKNOWN, CONFLICTING, CONFLICTING]);

    expect(await world.run()).toBe("conflicting");
  });

  test("gives up as unconfirmed after the most reads, the first one included", async () => {
    const world = setUp([UNKNOWN]);

    expect([await world.run(), world.reads(), world.waits.length]).toEqual([
      "unconfirmed",
      CONFLICT_READS_MAX - 1,
      CONFLICT_READS_MAX - 1,
    ]);
  });

  test("fails with setup_failed when the pull request closes in between", async () => {
    const failure = await setUp([CONFLICTING, { state: "closed" }])
      .run()
      .catch((error: unknown) => error);

    expect(failure).toEqual(
      new RunFailure(
        "setup_failed",
        "pull request #7 is no longer open (closed)",
      ),
    );
  });

  test("fails with setup_failed when git fails", async () => {
    const cause = new Error("boom");
    const failure = await setUp([CONFLICTING], { contained: cause })
      .run()
      .catch((error: unknown) => error);

    expect(failure).toEqual(
      new RunFailure(
        "setup_failed",
        "could not find whether the pull request already has the tip of the default branch: Error: boom",
        { cause },
      ),
    );
  });

  test("does not wait or read when it is stopped while git checks the tip", async () => {
    const world = setUp([UNKNOWN], { stopAfterWaits: 0 });

    const failure = await world.run().catch((error: unknown) => error);

    expect([
      failure,
      world.ancestors.length,
      world.waits,
      world.reads(),
    ]).toEqual([new Error("stopped"), 1, [], 0]);
  });

  test("does not read again when it is stopped during a wait", async () => {
    const world = setUp([UNKNOWN], { stopAfterWaits: 1 });

    const failure = await world.run().catch((error: unknown) => error);

    expect([failure, world.reads()]).toEqual([new Error("stopped"), 0]);
  });

  test("does not take the answer, wait or read again when it is stopped during a read", async () => {
    const world = setUp([CONFLICTING, open("mergeable")], {
      stopAfterReads: 1,
    });

    const failure = await world.run().catch((error: unknown) => error);

    expect([failure, world.waits.length, world.reads()]).toEqual([
      new Error("stopped"),
      1,
      1,
    ]);
  });
});
