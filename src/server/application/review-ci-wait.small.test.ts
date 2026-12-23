import { describe, expect, test } from "bun:test";

import type { PullRequestTarget } from "@/server/application/ports/pull-request-intake-store";
import {
  createReadHeadChecks,
  createReviewCiWait,
  type ReadHeadChecks,
} from "@/server/application/review-ci-wait";
import {
  type CheckOutcome,
  CI_RECHECK_MS,
  CI_REGISTER_GRACE_MS,
  CI_WAIT_CAP_MS,
  type HeadChecks,
} from "@/server/domain/commit-checks";

const START = Date.parse("2026-12-19T09:00:00.000Z");
const HEAD_A = "a".repeat(40);
const HEAD_B = "b".repeat(40);

function reading(
  outcomes: readonly CheckOutcome[],
  overrides: Partial<HeadChecks> = {},
): HeadChecks {
  return {
    state: "open",
    headSha: HEAD_A,
    checks: outcomes.map((outcome, index) => ({
      name: `job-${index}`,
      outcome,
    })),
    omitted: 0,
    rollupPending: false,
    ...overrides,
  };
}

// 読む答えと時刻を、テストが動かせる。読んだ回数も数える。
function setUp(first: HeadChecks | undefined) {
  let now = START;
  let answer = first;
  let reads = 0;
  const read: ReadHeadChecks = async () => {
    reads += 1;
    return answer;
  };
  const wait = createReviewCiWait({
    clock: { now: () => new Date(now) },
    read,
  });
  return {
    wait,
    advance: (ms: number) => {
      now += ms;
    },
    answer: (next: HeadChecks | undefined) => {
      answer = next;
    },
    reads: () => reads,
  };
}

describe("createReviewCiWait", () => {
  test("waits while a check is still running", async () => {
    const { wait } = setUp(reading(["success", "in_progress"]));

    expect(await wait.waits("review-1")).toBe(true);
  });

  test("starts when every check has finished", async () => {
    const { wait } = setUp(reading(["success", "failure"]));

    expect(await wait.waits("review-1")).toBe(false);
  });

  test("waits when no check is reported yet, in case GitHub has not registered them", async () => {
    const { wait } = setUp(reading([]));

    expect(await wait.waits("review-1")).toBe(true);
  });

  test("starts when no check was reported until the grace has passed", async () => {
    const { wait, advance } = setUp(reading([]));
    await wait.waits("review-1");

    advance(CI_REGISTER_GRACE_MS);

    expect(await wait.waits("review-1")).toBe(false);
  });

  test("still waits just before the grace has passed", async () => {
    const { wait, advance } = setUp(reading([]));
    await wait.waits("review-1");

    advance(CI_REGISTER_GRACE_MS - 1);

    expect(await wait.waits("review-1")).toBe(true);
  });

  test("starts at the grace even within the interval of rechecking", async () => {
    const { wait, advance } = setUp(reading([]));
    await wait.waits("review-1");
    advance(CI_RECHECK_MS);
    await wait.waits("review-1");

    advance(CI_REGISTER_GRACE_MS - CI_RECHECK_MS);

    expect(await wait.waits("review-1")).toBe(false);
  });

  test("does not wait again for the same head after the grace has passed", async () => {
    const { wait, advance } = setUp(reading([]));
    await wait.waits("review-1");
    advance(CI_REGISTER_GRACE_MS);
    await wait.waits("review-1");

    advance(CI_RECHECK_MS);

    expect(await wait.waits("review-1")).toBe(false);
  });

  test("waits for a new head again, even after the grace of the old one", async () => {
    const { wait, advance, answer } = setUp(reading([]));
    await wait.waits("review-1");
    advance(CI_REGISTER_GRACE_MS);
    await wait.waits("review-1");

    answer(reading([], { headSha: HEAD_B }));
    advance(CI_RECHECK_MS);

    expect(await wait.waits("review-1")).toBe(true);
  });

  test("waits for the checks that appear during the grace", async () => {
    const { wait, advance, answer } = setUp(reading([]));
    await wait.waits("review-1");

    advance(CI_RECHECK_MS);
    answer(reading(["in_progress"]));

    expect(await wait.waits("review-1")).toBe(true);
  });

  test("keeps waiting for the checks that appeared late until the cap, counted from the first look", async () => {
    const { wait, advance, answer } = setUp(reading([]));
    await wait.waits("review-1");
    advance(CI_RECHECK_MS);
    answer(reading(["in_progress"]));
    await wait.waits("review-1");

    advance(CI_REGISTER_GRACE_MS);

    expect(await wait.waits("review-1")).toBe(true);
  });

  test("starts at the cap counted from the first look for checks that appeared late", async () => {
    const { wait, advance, answer } = setUp(reading([]));
    await wait.waits("review-1");
    advance(CI_RECHECK_MS);
    answer(reading(["in_progress"]));
    await wait.waits("review-1");

    advance(CI_WAIT_CAP_MS - CI_RECHECK_MS);

    expect(await wait.waits("review-1")).toBe(false);
  });

  test("starts when the checks that appeared during the grace have finished", async () => {
    const { wait, advance, answer } = setUp(reading([]));
    await wait.waits("review-1");

    advance(CI_RECHECK_MS);
    answer(reading(["success"]));

    expect(await wait.waits("review-1")).toBe(false);
  });

  test("starts when the checks cannot be read", async () => {
    const { wait } = setUp(undefined);

    expect(await wait.waits("review-1")).toBe(false);
  });

  test("starts when the pull request is not open", async () => {
    const { wait } = setUp(reading(["in_progress"], { state: "closed" }));

    expect(await wait.waits("review-1")).toBe(false);
  });

  test("starts once the checks finish on a later look", async () => {
    const { wait, advance, answer } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");

    advance(CI_RECHECK_MS);
    answer(reading(["success"]));

    expect(await wait.waits("review-1")).toBe(false);
  });

  test("does not read again within the interval of rechecking", async () => {
    const { wait, advance, reads } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");

    advance(CI_RECHECK_MS - 1);
    await wait.waits("review-1");

    expect(reads()).toBe(1);
  });

  test("keeps waiting within the interval even if the checks finished meanwhile", async () => {
    const { wait, advance, answer } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");

    advance(CI_RECHECK_MS - 1);
    answer(reading(["success"]));

    expect(await wait.waits("review-1")).toBe(true);
  });

  test("reads again once the interval has passed", async () => {
    const { wait, advance, reads } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");

    advance(CI_RECHECK_MS);
    await wait.waits("review-1");

    expect(reads()).toBe(2);
  });

  test("starts anyway once the cap has passed since the head was first seen", async () => {
    const { wait, advance } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");

    advance(CI_WAIT_CAP_MS);

    expect(await wait.waits("review-1")).toBe(false);
  });

  test("still waits just before the cap", async () => {
    const { wait, advance } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");

    advance(CI_WAIT_CAP_MS - 1);

    expect(await wait.waits("review-1")).toBe(true);
  });

  test("starts at the cap even within the interval of rechecking", async () => {
    const { wait, advance } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");
    advance(CI_WAIT_CAP_MS - 10);
    await wait.waits("review-1");

    advance(10);

    expect(await wait.waits("review-1")).toBe(false);
  });

  test("does not wait again for the same head after the cap passed", async () => {
    const { wait, advance } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");
    advance(CI_WAIT_CAP_MS);
    await wait.waits("review-1");

    advance(CI_RECHECK_MS);

    expect(await wait.waits("review-1")).toBe(false);
  });

  test("starts the count again when a push moves the head", async () => {
    const { wait, advance, answer } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");
    advance(CI_WAIT_CAP_MS);
    await wait.waits("review-1");

    answer(reading(["queued"], { headSha: HEAD_B }));
    advance(CI_RECHECK_MS);

    expect(await wait.waits("review-1")).toBe(true);
  });

  test("waits up to the cap for the new head", async () => {
    const { wait, advance, answer } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");
    advance(CI_WAIT_CAP_MS - CI_RECHECK_MS);
    answer(reading(["queued"], { headSha: HEAD_B }));
    await wait.waits("review-1");

    advance(CI_WAIT_CAP_MS - CI_RECHECK_MS);

    expect(await wait.waits("review-1")).toBe(true);
  });

  test("counts each item on its own", async () => {
    const { wait, advance, answer } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");
    advance(CI_WAIT_CAP_MS);

    answer(reading(["in_progress"], { headSha: HEAD_B }));

    expect(await wait.waits("review-2")).toBe(true);
  });

  test("waits again from the start after the item has settled", async () => {
    const { wait, advance } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");
    advance(CI_WAIT_CAP_MS);
    await wait.waits("review-1");

    wait.settle("review-1");

    expect(await wait.waits("review-1")).toBe(true);
  });

  test("drops the record of an item that is no longer a candidate", async () => {
    const { wait, advance } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");
    advance(CI_WAIT_CAP_MS);
    await wait.waits("review-1");

    wait.keepOnly(new Set(["review-2"]));

    expect(await wait.waits("review-1")).toBe(true);
  });

  test("keeps the record of an item that is still a candidate", async () => {
    const { wait, advance } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");
    advance(CI_WAIT_CAP_MS);
    await wait.waits("review-1");

    wait.keepOnly(new Set(["review-1"]));

    expect(await wait.waits("review-1")).toBe(false);
  });
});

describe("createReviewCiWait when reads fail or checks come and go", () => {
  test("keeps waiting when a read fails while it is still within the cap", async () => {
    const { wait, advance, answer } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");

    advance(CI_RECHECK_MS);
    answer(undefined);

    expect(await wait.waits("review-1")).toBe(true);
  });

  test("starts when a read fails after the cap has passed", async () => {
    const { wait, advance, answer } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");

    advance(CI_WAIT_CAP_MS);
    answer(undefined);

    expect(await wait.waits("review-1")).toBe(false);
  });

  test("does not count the cap again after a failed read once it has passed", async () => {
    const { wait, advance, answer } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");
    advance(CI_WAIT_CAP_MS);
    answer(undefined);
    await wait.waits("review-1");

    advance(CI_RECHECK_MS);
    answer(reading(["in_progress"]));

    expect(await wait.waits("review-1")).toBe(false);
  });

  test("does not wait when a read fails for an item that was not waiting", async () => {
    const { wait } = setUp(undefined);

    expect(await wait.waits("review-1")).toBe(false);
  });

  test("does not wait when a read fails after the checks finished", async () => {
    const { wait, advance, answer } = setUp(reading(["success"]));
    await wait.waits("review-1");

    advance(CI_RECHECK_MS);
    answer(undefined);

    expect(await wait.waits("review-1")).toBe(false);
  });

  test("does not wait again for checks that run again after the cap has passed", async () => {
    const { wait, advance, answer } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");
    advance(CI_WAIT_CAP_MS);
    await wait.waits("review-1");
    advance(CI_RECHECK_MS);
    answer(reading(["success"]));
    await wait.waits("review-1");

    advance(CI_RECHECK_MS);
    answer(reading(["in_progress"]));

    expect(await wait.waits("review-1")).toBe(false);
  });

  test("waits for checks that run again on the same head within the cap", async () => {
    const { wait, advance, answer } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");
    advance(CI_RECHECK_MS);
    answer(reading(["success"]));
    await wait.waits("review-1");

    advance(CI_RECHECK_MS);
    answer(reading(["queued"]));

    expect(await wait.waits("review-1")).toBe(true);
  });

  test("does not stretch the cap when checks run again on the same head", async () => {
    const { wait, advance, answer } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");
    advance(CI_WAIT_CAP_MS - CI_RECHECK_MS);
    answer(reading(["success"]));
    await wait.waits("review-1");
    advance(CI_RECHECK_MS / 2);
    answer(reading(["queued"]));
    await wait.waits("review-1");

    advance(CI_RECHECK_MS);

    expect(await wait.waits("review-1")).toBe(false);
  });

  test("starts the count again for a new head after a read that failed", async () => {
    const { wait, advance, answer } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");
    advance(CI_WAIT_CAP_MS);
    answer(undefined);
    await wait.waits("review-1");

    advance(CI_RECHECK_MS);
    answer(reading(["queued"], { headSha: HEAD_B }));

    expect(await wait.waits("review-1")).toBe(true);
  });

  test("forgets an item whose pull request is no longer open", async () => {
    const { wait, advance, answer } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");
    advance(CI_WAIT_CAP_MS);
    answer(reading(["in_progress"], { state: "merged" }));
    await wait.waits("review-1");

    advance(CI_RECHECK_MS);
    answer(reading(["in_progress"]));

    expect(await wait.waits("review-1")).toBe(true);
  });
});

describe("createReviewCiWait and the interval of rechecking", () => {
  test("does not read again within the interval after the checks finished", async () => {
    const { wait, advance, reads } = setUp(reading(["success"]));
    await wait.waits("review-1");

    advance(CI_RECHECK_MS - 1);
    await wait.waits("review-1");

    expect(reads()).toBe(1);
  });

  test("does not read again within the interval after the pull request was found closed", async () => {
    const { wait, advance, reads } = setUp(
      reading(["in_progress"], { state: "closed" }),
    );
    await wait.waits("review-1");

    advance(CI_RECHECK_MS - 1);

    expect(await wait.waits("review-1")).toBe(false);
    expect(reads()).toBe(1);
  });

  test("does not read again within the interval after a failed read", async () => {
    const { wait, advance, reads } = setUp(undefined);
    await wait.waits("review-1");

    advance(CI_RECHECK_MS - 1);
    await wait.waits("review-1");

    expect(reads()).toBe(1);
  });

  test("does not read again within the interval after the cap has passed", async () => {
    const { wait, advance, reads } = setUp(reading(["in_progress"]));
    await wait.waits("review-1");
    advance(CI_WAIT_CAP_MS);
    await wait.waits("review-1");

    advance(CI_RECHECK_MS - 1);
    await wait.waits("review-1");

    expect(reads()).toBe(2);
  });

  test("answers from the last read for a finished item within the interval", async () => {
    const { wait, advance, answer } = setUp(reading(["success"]));
    await wait.waits("review-1");

    advance(CI_RECHECK_MS - 1);
    answer(reading(["in_progress"]));

    expect(await wait.waits("review-1")).toBe(false);
  });
});

describe("createReadHeadChecks", () => {
  const LOCATION: PullRequestTarget = {
    id: "PR_1",
    repository: "acme/web",
    repositoryId: "R_1",
    number: 3,
    url: "https://github.com/acme/web/pull/3",
    headShaAtLabel: HEAD_A,
    superseded: false,
    rereviewPending: null,
    relabelKept: false,
  };

  function reader(options: {
    location?: PullRequestTarget | undefined;
    answer?: Awaited<
      ReturnType<
        Parameters<
          typeof createReadHeadChecks
        >[0]["reviewPullRequests"]["readHeadChecks"]
      >
    >;
  }) {
    const asked: string[] = [];
    const read = createReadHeadChecks({
      pullRequestIntake: { findByWorkItem: () => options.location },
      reviewPullRequests: {
        readHeadChecks: async (id) => {
          asked.push(id);
          return options.answer ?? { ok: true, value: reading(["success"]) };
        },
      },
    });
    return { read, asked };
  }

  test("reads the checks of the pull request that the item is tied to", async () => {
    const { read, asked } = reader({ location: LOCATION });

    await read("review-1");

    expect(asked).toEqual(["PR_1"]);
  });

  test("returns what GitHub answered", async () => {
    const { read } = reader({ location: LOCATION });

    expect(await read("review-1")).toEqual(reading(["success"]));
  });

  test("returns nothing for an item without a pull request", async () => {
    const { read, asked } = reader({ location: undefined });

    expect([await read("review-1"), asked]).toEqual([undefined, []]);
  });

  test("returns nothing for an item that another item took over", async () => {
    const { read, asked } = reader({
      location: { ...LOCATION, superseded: true },
    });

    expect([await read("review-1"), asked]).toEqual([undefined, []]);
  });

  test("returns nothing when gh fails", async () => {
    const { read } = reader({
      location: LOCATION,
      answer: { ok: false, failure: "gh_timeout" },
    });

    expect(await read("review-1")).toBeUndefined();
  });

  test("returns nothing for a pull request that GitHub cannot find", async () => {
    const { read } = reader({
      location: LOCATION,
      answer: { ok: true, value: null },
    });

    expect(await read("review-1")).toBeUndefined();
  });
});
