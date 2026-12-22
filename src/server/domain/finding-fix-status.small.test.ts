import { describe, expect, test } from "bun:test";

import { limitedReplyBody } from "@/server/domain/change-request";
import {
  type FindingEntryFacts,
  judgeFindingFix,
  judgeFindingFixOfOrigin,
  judgeFindingFixWait,
  judgeReviewResultWait,
} from "@/server/domain/finding-fix-status";

const AT = new Date("2026-12-12T09:00:00.000Z");
const LATER = new Date("2026-12-12T10:00:00.000Z");

function entry(overrides: Partial<FindingEntryFacts> = {}): FindingEntryFacts {
  return {
    requestId: "request-1",
    requestedAt: AT,
    request: "started",
    fixRun: { result: "succeeded", pushed: true },
    reply: { kind: "fix", body: "Fixed it." },
    ...overrides,
  };
}

describe("judgeFindingFix", () => {
  test("returns null when no entry carries the finding", () => {
    expect(judgeFindingFix([])).toBeNull();
  });

  test("is fixing while the request is queued", () => {
    const judgement = judgeFindingFix([
      entry({ request: "queued", fixRun: null, reply: null }),
    ]);

    expect(judgement).toEqual({
      requestId: "request-1",
      status: "fixing",
      phase: "queued",
    });
  });

  test("returns null for a withdrawn request", () => {
    const judgement = judgeFindingFix([
      entry({ request: "withdrawn", fixRun: null, reply: null }),
    ]);

    expect(judgement).toBeNull();
  });

  test("is fixing while the fix run is running", () => {
    const judgement = judgeFindingFix([
      entry({ fixRun: { result: "running", pushed: false }, reply: null }),
    ]);

    expect(judgement).toEqual({
      requestId: "request-1",
      status: "fixing",
      phase: "running",
    });
  });

  test("is fixing while the fix run is paused", () => {
    const judgement = judgeFindingFix([
      entry({ fixRun: { result: "paused", pushed: false }, reply: null }),
    ]);

    expect(judgement?.status).toBe("fixing");
  });

  test("returns null for a pushed run whose reply was not written at a limit", () => {
    const judgement = judgeFindingFix([
      entry({
        reply: { kind: "fix", body: limitedReplyBody("budget_exceeded") },
      }),
    ]);

    expect(judgement).toBeNull();
  });

  test("returns null when the request has no run to read", () => {
    const judgement = judgeFindingFix([entry({ fixRun: null, reply: null })]);

    expect(judgement).toBeNull();
  });

  test("failed when the fix run failed", () => {
    const judgement = judgeFindingFix([
      entry({ fixRun: { result: "failed", pushed: false }, reply: null }),
    ]);

    expect(judgement).toEqual({ requestId: "request-1", status: "failed" });
  });

  test("failed when the fix run was canceled", () => {
    const judgement = judgeFindingFix([
      entry({ fixRun: { result: "canceled", pushed: false }, reply: null }),
    ]);

    expect(judgement?.status).toBe("failed");
  });

  test("failed even when the failed run had answered the finding", () => {
    const judgement = judgeFindingFix([
      entry({
        fixRun: { result: "failed", pushed: false },
        reply: { kind: "fix", body: "Fixed it." },
      }),
    ]);

    expect(judgement?.status).toBe("failed");
  });

  test("fixed when the run succeeded with a fix reply and a pushed commit", () => {
    const judgement = judgeFindingFix([entry()]);

    expect(judgement).toEqual({ requestId: "request-1", status: "fixed" });
  });

  test("returns null for a fix reply without a pushed commit", () => {
    const judgement = judgeFindingFix([
      entry({ fixRun: { result: "succeeded", pushed: false } }),
    ]);

    expect(judgement).toBeNull();
  });

  test("returns null when a succeeded run left no reply", () => {
    const judgement = judgeFindingFix([entry({ reply: null })]);

    expect(judgement).toBeNull();
  });

  test("declined carries the reason the run wrote as the reply", () => {
    const judgement = judgeFindingFix([
      entry({
        fixRun: { result: "succeeded", pushed: false },
        reply: { kind: "decline", body: "Already fixed upstream." },
      }),
    ]);

    expect(judgement).toEqual({
      requestId: "request-1",
      status: "declined",
      reply: "Already fixed upstream.",
    });
  });

  test("answered carries the answer the run wrote as the reply", () => {
    const judgement = judgeFindingFix([
      entry({
        fixRun: { result: "succeeded", pushed: false },
        reply: { kind: "answer", body: "Not a problem." },
      }),
    ]);

    expect(judgement).toEqual({
      requestId: "request-1",
      status: "answered",
      reply: "Not a problem.",
    });
  });

  test("answered also in a run that pushed other fixes", () => {
    const judgement = judgeFindingFix([
      entry({
        fixRun: { result: "succeeded", pushed: true },
        reply: { kind: "answer", body: "Not a problem." },
      }),
    ]);

    expect(judgement?.status).toBe("answered");
  });

  test("a declined finding in a run that pushed other fixes stays declined", () => {
    const judgement = judgeFindingFix([
      entry({
        fixRun: { result: "succeeded", pushed: true },
        reply: { kind: "decline", body: "Not needed." },
      }),
    ]);

    expect(judgement?.status).toBe("declined");
  });

  test("reads the newest request when the finding was carried over", () => {
    const failed = entry({
      requestId: "request-1",
      fixRun: { result: "failed", pushed: false },
      reply: null,
    });
    const carried = entry({
      requestId: "request-2",
      requestedAt: LATER,
      request: "queued",
      fixRun: null,
      reply: null,
    });

    expect(judgeFindingFix([failed, carried])?.requestId).toBe("request-2");
  });

  test("reads the newest request whatever the order of the entries", () => {
    const failed = entry({
      requestId: "request-1",
      fixRun: { result: "failed", pushed: false },
      reply: null,
    });
    const carried = entry({
      requestId: "request-2",
      requestedAt: LATER,
      request: "queued",
      fixRun: null,
      reply: null,
    });

    expect(judgeFindingFix([carried, failed])?.status).toBe("fixing");
  });

  test("breaks a tie of the request time by the larger request id", () => {
    const first = entry({ requestId: "request-1" });
    const second = entry({
      requestId: "request-2",
      fixRun: { result: "failed", pushed: false },
      reply: null,
    });

    expect(judgeFindingFix([first, second])?.requestId).toBe("request-2");
  });

  test("breaks a tie when the larger id comes first", () => {
    const first = entry({
      requestId: "request-2",
      fixRun: { result: "failed", pushed: false },
      reply: null,
    });
    const second = entry({ requestId: "request-1" });

    expect(judgeFindingFix([first, second])?.requestId).toBe("request-2");
  });

  test("reads one of two entries that share a request", () => {
    const judgement = judgeFindingFix([entry(), entry()]);

    expect(judgement?.status).toBe("fixed");
  });
});

describe("judgeFindingFixOfOrigin", () => {
  const queued = entry({ request: "queued", fixRun: null, reply: null });

  test("keeps the fixing state while the origin item exists", () => {
    expect(judgeFindingFixOfOrigin([queued], () => true)?.status).toBe(
      "fixing",
    );
  });

  test("gives no state to a fixing finding of a deleted origin", () => {
    expect(judgeFindingFixOfOrigin([queued], () => false)).toBeNull();
  });

  test("keeps the settled state of a finding of a deleted origin", () => {
    expect(judgeFindingFixOfOrigin([entry()], () => false)?.status).toBe(
      "fixed",
    );
  });

  test("does not look for the origin of a settled finding", () => {
    let looked = false;
    judgeFindingFixOfOrigin([entry()], () => {
      looked = true;
      return false;
    });

    expect(looked).toBe(false);
  });
});

describe("judgeFindingFixWait", () => {
  const idle = {
    handedOff: true,
    handoffPending: false,
    fixing: [],
    rereviewPending: false,
  } as const;

  test("does not wait for a review that was not handed off", () => {
    const wait = judgeFindingFixWait({
      ...idle,
      handedOff: false,
      fixing: ["running"],
      rereviewPending: true,
    });

    expect(wait).toBeNull();
  });

  test("waits for the hand-off that the records say will go through", () => {
    const wait = judgeFindingFixWait({
      ...idle,
      handedOff: false,
      handoffPending: true,
    });

    expect(wait).toBe("handoff_pending");
  });

  test("does not wait for a hand-off that nothing is pending for", () => {
    const wait = judgeFindingFixWait({ ...idle, handedOff: false });

    expect(wait).toBeNull();
  });

  test("waits for a request that the usage threshold holds back", () => {
    const wait = judgeFindingFixWait({ ...idle, fixing: ["usage_threshold"] });

    expect(wait).toBe("fix_usage_threshold");
  });

  test("waits for a request that the usage limit holds back", () => {
    const wait = judgeFindingFixWait({ ...idle, fixing: ["usage_limit"] });

    expect(wait).toBe("fix_usage_limit");
  });

  test("names the queued request before the usage wait", () => {
    const wait = judgeFindingFixWait({
      ...idle,
      fixing: ["usage_limit", "queued"],
    });

    expect(wait).toBe("fix_queued");
  });

  test("names the threshold before the limit", () => {
    const wait = judgeFindingFixWait({
      ...idle,
      fixing: ["usage_limit", "usage_threshold"],
    });

    expect(wait).toBe("fix_usage_threshold");
  });

  test("waits for a fix run that is running", () => {
    const wait = judgeFindingFixWait({
      ...idle,
      fixing: ["queued", "running"],
    });

    expect(wait).toBe("fix_running");
  });

  test("waits for a queued request", () => {
    const wait = judgeFindingFixWait({ ...idle, fixing: ["queued"] });

    expect(wait).toBe("fix_queued");
  });

  test("does not wait for a request that only a person can start", () => {
    const wait = judgeFindingFixWait({ ...idle, fixing: ["held"] });

    expect(wait).toBeNull();
  });

  test("does not wait for the re-review while a held request remains", () => {
    const wait = judgeFindingFixWait({
      ...idle,
      fixing: ["held"],
      rereviewPending: true,
    });

    expect(wait).toBeNull();
  });

  test("waits for the re-review after the fix was pushed", () => {
    const wait = judgeFindingFixWait({ ...idle, rereviewPending: true });

    expect(wait).toBe("rereview_pending");
  });

  test("does not wait once every finding is settled", () => {
    const wait = judgeFindingFixWait(idle);

    expect(wait).toBeNull();
  });
});

describe("judgeReviewResultWait", () => {
  const review = {
    status: "todo",
    startsByItself: true,
    rereviewPending: false,
    findingFixWait: null,
  } as const;

  test("waits while the review is running", () => {
    const stage = judgeReviewResultWait({ ...review, status: "running" });

    expect(stage).toBe("reviewing");
  });

  test("waits for a queued review that starts without a person", () => {
    const stage = judgeReviewResultWait(review);

    expect(stage).toBe("review_queued");
  });

  test("tells a queued review that reviews again", () => {
    const stage = judgeReviewResultWait({ ...review, rereviewPending: true });

    expect(stage).toBe("rereview_pending");
  });

  test("does not wait for a queued review that a person has to unblock", () => {
    const stage = judgeReviewResultWait({ ...review, startsByItself: false });

    expect(stage).toBeNull();
  });

  test("tells what a reported review waits for", () => {
    const stage = judgeReviewResultWait({
      ...review,
      status: "reported",
      findingFixWait: "fix_running",
    });

    expect(stage).toBe("fix_running");
  });

  test("does not wait for a reported review that waits for nothing", () => {
    const stage = judgeReviewResultWait({ ...review, status: "reported" });

    expect(stage).toBeNull();
  });

  test.each([
    "on_hold",
    "paused",
    "failed",
    "awaiting_input",
    "awaiting_children",
    "in_review",
    "merge_checking",
    "done",
    "canceled",
  ] as const)("does not wait for a review that is %s", (status) => {
    const stage = judgeReviewResultWait({ ...review, status });

    expect(stage).toBeNull();
  });
});
