import { describe, expect, test } from "bun:test";

import {
  attemptsAfterBegin,
  attemptsAfterPostFailure,
  attemptsAfterRelease,
  canRetryAfterFailure,
  isNotWrittenReason,
  MAX_POST_ATTEMPTS,
  POST_RETRY_DELAY_MS,
  type PostFailureReason,
  resolveFailureCount,
} from "@/server/domain/post-attempt";

describe("isNotWrittenReason", () => {
  test.each(["rejected", "rate_limited"])(
    "says %s was not written",
    (reason) => {
      expect(isNotWrittenReason(reason)).toBe(true);
    },
  );

  test("does not say that an unknown outcome was not written", () => {
    expect(isNotWrittenReason("unknown_outcome")).toBe(false);
  });

  test("does not say that no reason was not written", () => {
    expect(isNotWrittenReason(null)).toBe(false);
  });
});

describe("canRetryAfterFailure", () => {
  const at = new Date("2026-12-17T00:00:00.000Z");
  const later = new Date(at.getTime() + POST_RETRY_DELAY_MS);
  const failure = { reason: "rejected", attempts: 1, updatedAt: at };

  test("retries after the delay", () => {
    expect(canRetryAfterFailure(failure, later)).toBe(true);
  });

  test("waits for the delay", () => {
    expect(canRetryAfterFailure(failure, new Date(later.getTime() - 1))).toBe(
      false,
    );
  });

  test("stops at the limit of attempts", () => {
    expect(
      canRetryAfterFailure({ ...failure, attempts: MAX_POST_ATTEMPTS }, later),
    ).toBe(false);
  });

  test("retries a rate limit whatever the attempts", () => {
    expect(
      canRetryAfterFailure(
        { ...failure, reason: "rate_limited", attempts: MAX_POST_ATTEMPTS },
        later,
      ),
    ).toBe(true);
  });

  test("waits for the delay after a rate limit too", () => {
    expect(
      canRetryAfterFailure(
        { ...failure, reason: "rate_limited" },
        new Date(later.getTime() - 1),
      ),
    ).toBe(false);
  });
});

describe("attemptsAfterBegin", () => {
  test("counts the first call of a post with no record", () => {
    expect(attemptsAfterBegin(0)).toBe(1);
  });

  test("counts one more call than before", () => {
    expect(attemptsAfterBegin(2)).toBe(3);
  });
});

describe("attemptsAfterPostFailure", () => {
  test.each(["rejected", "unknown_outcome"] as const)(
    "keeps the attempts of a %s failure",
    (reason) => {
      expect(attemptsAfterPostFailure(2, reason)).toBe(2);
    },
  );

  test("gives back the attempt of a rate limit", () => {
    expect(attemptsAfterPostFailure(2, "rate_limited")).toBe(1);
  });

  test.each([
    "rejected",
    "rate_limited",
    "unknown_outcome",
  ] as const satisfies readonly PostFailureReason[])(
    "gives back the attempt of an uncounted %s failure",
    (reason) => {
      expect(attemptsAfterPostFailure(2, reason, { uncounted: true })).toBe(1);
    },
  );

  test("keeps the attempts when the failure is asked to be counted", () => {
    expect(attemptsAfterPostFailure(2, "rejected", { uncounted: false })).toBe(
      2,
    );
  });

  test("never goes below zero", () => {
    expect(attemptsAfterPostFailure(0, "rate_limited")).toBe(0);
  });
});

describe("attemptsAfterRelease", () => {
  test("gives back the attempt of the call that was not made", () => {
    expect(attemptsAfterRelease(2)).toBe(1);
  });

  test("never goes below zero", () => {
    expect(attemptsAfterRelease(0)).toBe(0);
  });
});

describe("resolveFailureCount", () => {
  test.each(["rejected", "unknown_outcome"] as const)(
    "counts a %s failure",
    (reason) => {
      expect(resolveFailureCount(reason)).toBe(1);
    },
  );

  test.each(["rate_limited", "unread_reply"] as const)(
    "does not count a %s failure",
    (reason) => {
      expect(resolveFailureCount(reason)).toBe(0);
    },
  );
});
