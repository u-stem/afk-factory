import { describe, expect, test } from "bun:test";

import {
  canReplacePostMergeCi,
  isPostMergeCi,
  judgeCancelledPostMergeCi,
  judgePostMergeCi,
  type MergeCheckState,
  POST_MERGE_CI_NONE_AFTER_MS,
  POST_MERGE_CI_PENDING_ATTENTION_AFTER_MS,
  type PostMergeCi,
  postMergeDetailStateOf,
  postMergeProblemOf,
  postMergeStateOf,
  waitsForPostMergeCi,
} from "@/server/domain/post-merge";
import type { WorkItemStatus } from "@/server/domain/work-item";

const MERGED_AT = new Date("2026-12-01T00:00:00.000Z");

function after(ms: number): Date {
  return new Date(MERGED_AT.getTime() + ms);
}

describe("the lengths of the wait", () => {
  test("gives a merge without checks ten minutes before it counts as without CI", () => {
    expect(POST_MERGE_CI_NONE_AFTER_MS).toBe(10 * 60 * 1000);
  });

  test("gives a CI three hours to finish before a person is told", () => {
    expect(POST_MERGE_CI_PENDING_ATTENTION_AFTER_MS).toBe(3 * 60 * 60 * 1000);
  });
});

describe("isPostMergeCi", () => {
  test.each(["passed", "failed", "none"])("accepts %s", (value) => {
    expect(isPostMergeCi(value)).toBe(true);
  });

  test.each(["", "PASSED", "pending", "success"])("rejects %s", (value) => {
    expect(isPostMergeCi(value)).toBe(false);
  });
});

describe("judgePostMergeCi", () => {
  test("passes a successful check", () => {
    expect(judgePostMergeCi("success", MERGED_AT, after(1000))).toBe("passed");
  });

  test("fails a failed check", () => {
    expect(judgePostMergeCi("failure", MERGED_AT, after(1000))).toBe("failed");
  });

  test("waits for a check that has not finished", () => {
    expect(judgePostMergeCi("pending", MERGED_AT, after(1000))).toBeNull();
  });

  test("waits when there is no check yet and the merge is recent", () => {
    expect(judgePostMergeCi("none", MERGED_AT, after(1000))).toBeNull();
  });

  test("waits when there is no check and the merge is exactly the limit old", () => {
    expect(
      judgePostMergeCi("none", MERGED_AT, after(POST_MERGE_CI_NONE_AFTER_MS)),
    ).toBeNull();
  });

  test("decides there is no CI when there is no check after the limit", () => {
    expect(
      judgePostMergeCi(
        "none",
        MERGED_AT,
        after(POST_MERGE_CI_NONE_AFTER_MS + 1),
      ),
    ).toBe("none");
  });

  test("does not wait for a finished check however old the merge is", () => {
    expect(
      judgePostMergeCi(
        "failure",
        MERGED_AT,
        after(POST_MERGE_CI_NONE_AFTER_MS * 3),
      ),
    ).toBe("failed");
  });
});

describe("judgePostMergeCi for a commit whose checks were cancelled", () => {
  test("waits for the head of the default branch however old the merge is", () => {
    expect(
      judgePostMergeCi(
        "cancelled",
        MERGED_AT,
        after(POST_MERGE_CI_PENDING_ATTENTION_AFTER_MS * 2),
      ),
    ).toBeNull();
  });
});

describe("judgeCancelledPostMergeCi", () => {
  test("passes the commit when the head contains it and passed", () => {
    expect(
      judgeCancelledPostMergeCi({ state: "success", containsCommit: true }),
    ).toBe("passed");
  });

  test("fails the commit when the head contains it and failed", () => {
    expect(
      judgeCancelledPostMergeCi({ state: "failure", containsCommit: true }),
    ).toBe("failed");
  });

  test.each<MergeCheckState>(["pending", "none", "cancelled"])(
    "waits when the head contains the commit and its state is %s",
    (state) => {
      expect(
        judgeCancelledPostMergeCi({ state, containsCommit: true }),
      ).toBeNull();
    },
  );

  test.each<MergeCheckState>(["success", "failure"])(
    "waits when the head does not contain the commit, even if it is %s",
    (state) => {
      expect(
        judgeCancelledPostMergeCi({ state, containsCommit: false }),
      ).toBeNull();
    },
  );

  test("waits when the head could not be read", () => {
    expect(judgeCancelledPostMergeCi(null)).toBeNull();
  });
});

describe("canReplacePostMergeCi", () => {
  test.each<PostMergeCi>(["passed", "failed", "none"])(
    "lets %s be written while nothing is decided",
    (next) => {
      expect(canReplacePostMergeCi(null, next)).toBe(true);
    },
  );

  test("lets a failure become a pass", () => {
    expect(canReplacePostMergeCi("failed", "passed")).toBe(true);
  });

  test.each<[PostMergeCi, PostMergeCi]>([
    ["failed", "failed"],
    ["failed", "none"],
    ["passed", "failed"],
    ["none", "passed"],
  ])("does not let %s become %s", (current, next) => {
    expect(canReplacePostMergeCi(current, next)).toBe(false);
  });
});

describe("postMergeStateOf", () => {
  const waiting: {
    status: WorkItemStatus;
    ci: PostMergeCi | null;
    mergedAt: Date;
  } = { status: "merge_checking", ci: null, mergedAt: MERGED_AT };

  test("says that an item waits while the CI is not decided and the time has not passed", () => {
    expect(postMergeStateOf(waiting, after(1000))).toBe("waiting");
  });

  test("says that the CI is pending once the time to tell a person has come", () => {
    expect(
      postMergeStateOf(
        waiting,
        after(POST_MERGE_CI_PENDING_ATTENTION_AFTER_MS),
      ),
    ).toBe("pending");
  });

  test("still says waiting one millisecond before that time", () => {
    expect(
      postMergeStateOf(
        waiting,
        after(POST_MERGE_CI_PENDING_ATTENTION_AFTER_MS - 1),
      ),
    ).toBe("waiting");
  });

  test.each(["passed", "failed", "none"] satisfies PostMergeCi[])(
    "gives the decided result %s",
    (ci) => {
      expect(postMergeStateOf({ ...waiting, ci }, after(1000))).toBe(ci);
    },
  );

  test("gives a decided result also for an item that is done", () => {
    expect(
      postMergeStateOf({ ...waiting, status: "done", ci: "failed" }, after(1)),
    ).toBe("failed");
  });

  test("gives nothing for a done item whose CI was never decided", () => {
    expect(
      postMergeStateOf({ ...waiting, status: "done" }, after(1000)),
    ).toBeNull();
  });
});

describe("postMergeDetailStateOf", () => {
  const failed = {
    status: "merge_checking",
    ci: "failed",
    mergedAt: MERGED_AT,
    watched: false,
  } as const;

  test("tells a failure that nobody watches apart", () => {
    expect(postMergeDetailStateOf(failed, after(1))).toBe("failed_unwatched");
  });

  test.each([
    ["that is watched", { ...failed, watched: true }, "failed"],
    ["of a done item", { ...failed, status: "done" }, "failed"],
    ["that is not decided", { ...failed, ci: null }, "waiting"],
  ] as const)("keeps the state of a CI %s", (_case, input, expected) => {
    expect(postMergeDetailStateOf(input, after(1))).toBe(expected);
  });
});

describe("postMergeProblemOf", () => {
  const waiting: {
    status: WorkItemStatus;
    ci: PostMergeCi | null;
    mergedAt: Date;
  } = { status: "merge_checking", ci: null, mergedAt: MERGED_AT };

  test("names a failed CI", () => {
    expect(postMergeProblemOf({ ...waiting, ci: "failed" }, after(1))).toBe(
      "ci_failed",
    );
  });

  test("names a CI that is still pending after the time to tell a person", () => {
    expect(
      postMergeProblemOf(
        waiting,
        after(POST_MERGE_CI_PENDING_ATTENTION_AFTER_MS),
      ),
    ).toBe("ci_pending");
  });

  test("names nothing while the item waits", () => {
    expect(postMergeProblemOf(waiting, after(1000))).toBeNull();
  });

  test.each(["passed", "none"] satisfies PostMergeCi[])(
    "names nothing for the result %s",
    (ci) => {
      expect(postMergeProblemOf({ ...waiting, ci }, after(1000))).toBeNull();
    },
  );

  test("names nothing for an item that is not waiting for the CI", () => {
    expect(
      postMergeProblemOf(
        { ...waiting, status: "done", ci: "failed" },
        after(1),
      ),
    ).toBeNull();
  });
});

describe("waitsForPostMergeCi", () => {
  const SHA = "a".repeat(40);

  test.each(["feature", "bug", "chore"] as const)(
    "waits for a %s item with a merge commit",
    (kind) => {
      expect(waitsForPostMergeCi(kind, SHA)).toBe(true);
    },
  );

  test("does not wait when the merge commit was not recorded", () => {
    expect(waitsForPostMergeCi("feature", undefined)).toBe(false);
  });

  test.each(["setup", "investigation", "review"] as const)(
    "does not wait for a %s item",
    (kind) => {
      expect(waitsForPostMergeCi(kind, SHA)).toBe(false);
    },
  );
});
