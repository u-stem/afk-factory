import { describe, expect, test } from "bun:test";

import { createPullRequestCi } from "@/server/application/pull-request-ci";
import { CI_REGISTER_GRACE_MS } from "@/server/domain/commit-checks";

const SHA = "a".repeat(40);
const OTHER_SHA = "b".repeat(40);

// 時刻を進められる置き場を作る。
function setup() {
  let now = 1_000_000;
  const ci = createPullRequestCi(() => now);
  return {
    ci,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("createPullRequestCi", () => {
  test("knows no finished head at first", () => {
    expect(setup().ci.finishedHead("run-1")).toBeUndefined();
  });

  test("tells the head whose CI finished", () => {
    const { ci } = setup();

    ci.set("run-1", SHA, "finished");

    expect(ci.finishedHead("run-1")).toBe(SHA);
  });

  test("tells the pull request it was given", () => {
    const { ci } = setup();
    const pullRequest = {
      state: "open",
      mergeable: "mergeable",
      baseRefName: "main",
      headSha: SHA,
      approved: false,
      autoMerge: false,
    } as const;
    expect(ci.seen("run-1")).toBeUndefined();

    ci.set("run-1", SHA, "finished", 0, pullRequest);

    expect(ci.seen("run-1")).toEqual(pullRequest);
  });

  test("does not tell a head whose CI still runs", () => {
    const { ci } = setup();

    ci.set("run-1", SHA, "running");

    expect(ci.finishedHead("run-1")).toBeUndefined();
  });

  test("tells whether the CI of the head runs", () => {
    const { ci } = setup();
    expect(ci.isRunning("run-1", SHA)).toBe(false);

    ci.set("run-1", SHA, "running");
    expect(ci.isRunning("run-1", SHA)).toBe(true);
    expect(ci.isRunning("run-1", OTHER_SHA)).toBe(false);
    ci.set("run-1", SHA, "finished");

    expect(ci.isRunning("run-1", SHA)).toBe(false);
  });

  test("does not tell that the CI runs before it could read the CI of the head", () => {
    const { ci } = setup();
    ci.set("run-1", SHA, undefined);
    expect(ci.isRunning("run-1", SHA)).toBe(false);
    ci.set("run-1", SHA, undefined);
    expect(ci.isRunning("run-1", SHA)).toBe(false);

    ci.set("run-1", SHA, "running");
    ci.set("run-1", SHA, undefined);
    expect(ci.isRunning("run-1", SHA)).toBe(true);

    // 前の先頭を読めたことは、替わった先頭に引き継がない。
    ci.set("run-1", OTHER_SHA, undefined);
    expect(ci.isRunning("run-1", OTHER_SHA)).toBe(false);
  });

  test("waits a short while for checks on a head without checks", () => {
    const { ci, advance } = setup();
    ci.set("run-1", SHA, "none");
    advance(CI_REGISTER_GRACE_MS - 1);

    expect(ci.finishedHead("run-1")).toBeUndefined();
  });

  test("counts a head without checks as finished after the short while", () => {
    const { ci, advance } = setup();
    ci.set("run-1", SHA, "none");
    advance(CI_REGISTER_GRACE_MS);
    ci.set("run-1", SHA, "none");

    expect(ci.finishedHead("run-1")).toBe(SHA);
  });

  test("counts the short while again from a new head", () => {
    const { ci, advance } = setup();
    ci.set("run-1", SHA, "none");
    advance(CI_REGISTER_GRACE_MS);
    ci.set("run-1", OTHER_SHA, "none");

    expect(ci.finishedHead("run-1")).toBeUndefined();
  });

  test("keeps the CI of the same head when it cannot read the CI", () => {
    const { ci } = setup();
    ci.set("run-1", SHA, "finished");

    ci.set("run-1", SHA, undefined);

    expect(ci.finishedHead("run-1")).toBe(SHA);
  });

  test("does not count a new head as finished when it cannot read the CI", () => {
    const { ci } = setup();
    ci.set("run-1", SHA, "finished");

    ci.set("run-1", OTHER_SHA, undefined);

    expect(ci.finishedHead("run-1")).toBeUndefined();
  });

  test("does not tell a head read before the given time", () => {
    const { ci } = setup();
    ci.set("run-1", SHA, "finished", 500);

    expect([
      ci.finishedHead("run-1", 501),
      ci.finishedHead("run-1", 500),
    ]).toEqual([undefined, SHA]);
  });

  test("counts the time of the last write as the time it read the head", () => {
    const { ci, advance } = setup();
    ci.set("run-1", SHA, "finished");
    advance(10);
    ci.set("run-1", SHA, "finished");

    expect(ci.finishedHead("run-1", 1_000_010)).toBe(SHA);
  });

  test("keeps only the runs that it is told to retain", () => {
    const { ci } = setup();
    ci.set("run-1", SHA, "finished");
    ci.set("run-2", OTHER_SHA, "finished");

    ci.retain(new Set(["run-2"]));

    expect([ci.finishedHead("run-1"), ci.finishedHead("run-2")]).toEqual([
      undefined,
      OTHER_SHA,
    ]);
  });
});
