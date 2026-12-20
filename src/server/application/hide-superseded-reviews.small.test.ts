import { describe, expect, test } from "bun:test";

import { MAX_WRITES_PER_ROUND } from "@/server/application/github-write-round";
import { createHideSupersededReviews } from "@/server/application/hide-superseded-reviews";
import type { ResolveAnswer } from "@/server/application/ports/github-replies";
import type { SupersededReview } from "@/server/application/ports/superseded-review-store";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { POST_WINDOW_MS } from "@/server/domain/post-attempt";

const NOW = new Date("2026-12-20T09:00:00.000Z");

function review(overrides: Partial<SupersededReview> = {}): SupersededReview {
  return {
    postId: "post-1",
    reviewNodeId: "PRR_1",
    repository: "acme/blog",
    number: 7,
    requested: false,
    hide: null,
    ...overrides,
  };
}

function setUp(
  options: {
    reviews?: readonly SupersededReview[];
    invalid?: readonly string[];
    answer?: ResolveAnswer;
    on?: boolean;
  } = {},
) {
  const hidden: string[] = [];
  const records: unknown[][] = [];
  const logs: string[] = [];
  const windows: number[] = [];
  const hide = createHideSupersededReviews({
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        pullRequestReview: options.on ?? true,
      }),
    },
    store: {
      listSuperseded: (sinceMs, onInvalid) => {
        windows.push(sinceMs);
        for (const postId of options.invalid ?? []) onInvalid(postId);
        return options.reviews ?? [review()];
      },
      recordHide: (postId, state, at) => records.push([postId, state, at]),
    },
    replies: {
      hideReview: async ({ reviewId }) => {
        hidden.push(reviewId);
        return options.answer ?? { ok: true };
      },
    },
    clock: { now: () => NOW },
    pause: async () => undefined,
    log: (message) => logs.push(message),
  });
  return { hide, hidden, records, logs, windows };
}

const round = (
  overrides: { writes?: number; onlyRequested?: boolean } = {},
) => ({
  writes: 0,
  onlyRequested: false,
  ...overrides,
});

describe("createHideSupersededReviews", () => {
  test("hides a previous review and records it", async () => {
    const world = setUp();

    const next = await world.hide(round());

    expect([next, world.hidden, world.records]).toEqual([
      "go",
      ["PRR_1"],
      [["post-1", "hidden", NOW]],
    ]);
  });

  test("logs a stored row that is not valid and goes on", async () => {
    const world = setUp({ invalid: ["post-9"] });

    await world.hide(round());

    expect([world.logs[0], world.hidden]).toEqual([
      "Left out the review post post-9 from hiding: a stored row is not valid",
      ["PRR_1"],
    ]);
  });

  test("counts the write in the round", async () => {
    const counted = round();

    await setUp().hide(counted);

    expect(counted.writes).toBe(1);
  });

  test("looks only at the reviews sent within the window of a post", async () => {
    const world = setUp();

    await world.hide(round());

    expect(world.windows).toEqual([NOW.getTime() - POST_WINDOW_MS]);
  });

  test("records a review that is gone", async () => {
    const world = setUp({ answer: { ok: false, outcome: "gone" } });

    await world.hide(round());

    expect(world.records).toEqual([["post-1", "gone", NOW]]);
  });

  test.each(["rejected", "unknown"] as const)(
    "records a failure and goes on when the answer is %s",
    async (outcome) => {
      const world = setUp({
        reviews: [review(), review({ postId: "post-2" })],
        answer: { ok: false, outcome },
      });

      const next = await world.hide(round());

      expect([next, world.records]).toEqual([
        "go",
        [
          ["post-1", "failed", NOW],
          ["post-2", "failed", NOW],
        ],
      ]);
    },
  );

  test("ends the round at a rate limit without a record", async () => {
    const world = setUp({ answer: { ok: false, outcome: "rate_limited" } });

    const next = await world.hide(round());

    expect([next, world.records]).toEqual(["backoff", []]);
  });

  test("leaves the rest to the next round when the round is full", async () => {
    const world = setUp();

    const next = await world.hide(round({ writes: MAX_WRITES_PER_ROUND }));

    expect([next, world.hidden]).toEqual(["full", []]);
  });

  test("does not try a review that was hidden or just failed", async () => {
    const world = setUp({
      reviews: [
        review({ hide: { state: "failed", attempts: 1, updatedAt: NOW } }),
      ],
    });

    await world.hide(round());

    expect(world.hidden).toEqual([]);
  });

  test("hides only before a review that a human asked for while the posting is off", async () => {
    const world = setUp({
      reviews: [
        review(),
        review({ postId: "post-2", reviewNodeId: "PRR_2", requested: true }),
      ],
    });

    await world.hide(round({ onlyRequested: true }));

    expect(world.hidden).toEqual(["PRR_2"]);
  });

  test("stops when the review is switched off", async () => {
    const world = setUp({ on: false });

    await world.hide(round());

    expect(world.hidden).toEqual([]);
  });
});
