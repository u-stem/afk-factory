import { describe, expect, test } from "bun:test";

import { withoutFrame } from "@/server/application/loggable-error.test-support";
import type { Updater } from "@/server/application/ports/updater";
import { createReleaseWatch } from "@/server/application/watch-release";
import {
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_RETRY_DELAY_MS,
  UPDATE_RETRY_LIMIT,
  type UpdateObservation,
} from "@/server/domain/update-status";

const COMMIT = "ab".repeat(20);

// サーバーの版と同じ位置のチェックアウトを、最新と見る確かめ。
const CURRENT: UpdateObservation = {
  kind: "current",
  head: { tag: "v0.22.0", commit: COMMIT },
};

function watchOf(
  answers: readonly (UpdateObservation | undefined | Error)[],
  options: {
    stopped?: () => boolean;
    serverCommit?: string | null;
    logs?: string[];
  } = {},
) {
  let index = 0;
  // 呼ぶたびに1日進む時計。確かめる時刻は、いつも来ている。
  let nowMs = 0;
  const everyDay = {
    now: () => {
      nowMs += 24 * 60 * 60 * 1000;
      return new Date(nowMs);
    },
  };
  const updater: Updater = {
    check: async () => {
      const answer = answers[index];
      index += 1;
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  return createReleaseWatch({
    onFailure: () => {},
    updater,
    clock: everyDay,
    serverCommit:
      options.serverCommit === undefined ? COMMIT : options.serverCommit,
    isStopped: options.stopped ?? (() => false),
    log: (message) => options.logs?.push(withoutFrame(message)),
  });
}

describe("createReleaseWatch", () => {
  test("is checking until the first check ends", () => {
    expect(watchOf([CURRENT]).status()).toEqual({
      kind: "checking",
    });
  });

  test("shows what the check found", async () => {
    const watch = watchOf([CURRENT]);
    await watch.run();

    expect(watch.status()).toEqual({ kind: "current" });
  });

  test("shows a new release with its blocker", async () => {
    const watch = watchOf([
      { kind: "available", tag: "v0.22.0", blocker: "dirty" },
    ]);
    await watch.run();

    expect(watch.status()).toEqual({
      kind: "available",
      tag: "v0.22.0",
      blocker: "dirty",
    });
  });

  test("says unknown when the first check fails", async () => {
    const watch = watchOf([undefined]);
    await watch.run();

    expect(watch.status()).toEqual({ kind: "unknown" });
  });

  test("says unknown when the check throws", async () => {
    const watch = watchOf([new Error("spawn failed")]);
    await watch.run();

    expect(watch.status()).toEqual({ kind: "unknown" });
  });

  test("keeps a new release that it knew when a later check fails", async () => {
    const watch = watchOf([
      { kind: "available", tag: "v0.22.0", blocker: null },
      undefined,
    ]);
    await watch.run();
    await watch.run();

    expect(watch.status()).toEqual({
      kind: "available",
      tag: "v0.22.0",
      blocker: null,
    });
  });

  test("forgets a release after a check that says it is current", async () => {
    const watch = watchOf([
      { kind: "available", tag: "v0.22.0", blocker: null },
      CURRENT,
    ]);
    await watch.run();
    await watch.run();

    expect(watch.status()).toEqual({ kind: "current" });
  });

  test("drops the result of a check that ends after the server was stopped", async () => {
    const watch = watchOf([CURRENT], { stopped: () => true });
    await watch.run();

    expect(watch.status()).toEqual({ kind: "checking" });
  });

  test("asks for a restart when the checkout is not the version that the server runs", async () => {
    const watch = watchOf([CURRENT], { serverCommit: "cd".repeat(20) });
    await watch.run();

    expect(watch.status()).toEqual({
      kind: "restart-needed",
      tag: "v0.22.0",
      commit: COMMIT,
    });
  });

  test("says current when the server does not know its own version", async () => {
    const watch = watchOf([CURRENT], { serverCommit: null });
    await watch.run();

    expect(watch.status()).toEqual({ kind: "current" });
  });

  test("is not the service, and checks nothing, without an updater", async () => {
    const watch = createReleaseWatch({
      onFailure: () => {},
      updater: undefined,
      clock: { now: () => new Date(0) },
      serverCommit: null,
      isStopped: () => false,
      log: () => {},
    });
    await watch.run();

    expect(watch.status()).toEqual({ kind: "not-service" });
  });
});

// 時計を進められる見張りと、確かめた回数。
function timedWatch(answers: readonly (UpdateObservation | undefined)[]) {
  let nowMs = 0;
  let checks = 0;
  const updater: Updater = {
    check: async () => {
      const answer = answers[Math.min(checks, answers.length - 1)];
      checks += 1;
      return answer;
    },
  };
  const watch = createReleaseWatch({
    onFailure: () => {},
    updater,
    clock: { now: () => new Date(nowMs) },
    serverCommit: COMMIT,
    isStopped: () => false,
    log: () => {},
  });
  return {
    watch,
    checks: () => checks,
    advance: (ms: number) => {
      nowMs += ms;
    },
  };
}

describe("when the release watch checks again", () => {
  test("does not check again before the usual interval", async () => {
    const timed = timedWatch([CURRENT]);
    await timed.watch.run();
    timed.advance(UPDATE_CHECK_INTERVAL_MS - 1);
    await timed.watch.run();

    expect(timed.checks()).toBe(1);
  });

  test("checks again at the usual interval", async () => {
    const timed = timedWatch([CURRENT]);
    await timed.watch.run();
    timed.advance(UPDATE_CHECK_INTERVAL_MS);
    await timed.watch.run();

    expect(timed.checks()).toBe(2);
  });

  test("checks again soon after a failure", async () => {
    const timed = timedWatch([undefined, CURRENT]);
    await timed.watch.run();
    timed.advance(UPDATE_RETRY_DELAY_MS);
    await timed.watch.run();

    expect(timed.checks()).toBe(2);
  });

  test("does not check again before the retry delay", async () => {
    const timed = timedWatch([undefined, CURRENT]);
    await timed.watch.run();
    timed.advance(UPDATE_RETRY_DELAY_MS - 1);
    await timed.watch.run();

    expect(timed.checks()).toBe(1);
  });

  test("shows the result of the retry", async () => {
    const timed = timedWatch([undefined, CURRENT]);
    await timed.watch.run();
    timed.advance(UPDATE_RETRY_DELAY_MS);
    await timed.watch.run();

    expect(timed.watch.status()).toEqual({ kind: "current" });
  });

  test("falls back to the usual interval after the retries all failed", async () => {
    const timed = timedWatch([undefined]);
    // 最初の失敗と、続けて取り直す回数。
    for (let attempt = 0; attempt <= UPDATE_RETRY_LIMIT; attempt += 1) {
      await timed.watch.run();
      timed.advance(UPDATE_RETRY_DELAY_MS);
    }
    await timed.watch.run();

    expect(timed.checks()).toBe(UPDATE_RETRY_LIMIT + 1);
  });

  test("starts the retries again after a check that worked", async () => {
    const timed = timedWatch([undefined, CURRENT, undefined]);
    await timed.watch.run();
    timed.advance(UPDATE_RETRY_DELAY_MS);
    await timed.watch.run();
    timed.advance(UPDATE_CHECK_INTERVAL_MS);
    await timed.watch.run();
    timed.advance(UPDATE_RETRY_DELAY_MS);
    await timed.watch.run();

    expect(timed.checks()).toBe(4);
  });

  test("checks at the next call after a recheck was asked for", async () => {
    const timed = timedWatch([CURRENT]);
    await timed.watch.run();
    timed.watch.recheck();
    await timed.watch.run();

    expect(timed.checks()).toBe(2);
  });
});

describe("when the check throws", () => {
  const LINE = "Failed to check for a new release (TypeError)";

  test("writes the name of the error, without its message", async () => {
    const logs: string[] = [];
    const watch = watchOf([new TypeError("SECRET")], { logs });

    await watch.run();

    expect(logs).toEqual([LINE]);
  });

  test("writes the line once while it goes on", async () => {
    const logs: string[] = [];
    const watch = watchOf([new TypeError("a"), new TypeError("b")], { logs });
    await watch.run();

    await watch.run();

    expect(logs).toEqual([LINE]);
  });

  test("writes the line again when it starts again", async () => {
    const logs: string[] = [];
    const watch = watchOf([new TypeError("a"), CURRENT, new TypeError("b")], {
      logs,
    });
    await watch.run();
    await watch.run();

    await watch.run();

    expect(logs).toEqual([LINE, LINE]);
  });
});
