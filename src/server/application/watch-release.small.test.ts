import { describe, expect, test } from "bun:test";

import type { Updater } from "@/server/application/ports/updater";
import { createReleaseWatch } from "@/server/application/watch-release";
import type { UpdateObservation } from "@/server/domain/update-status";

function watchOf(
  answers: readonly (UpdateObservation | undefined | Error)[],
  options: { stopped?: () => boolean } = {},
) {
  let index = 0;
  const updater: Updater = {
    check: async () => {
      const answer = answers[index];
      index += 1;
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  return createReleaseWatch({
    updater,
    isStopped: options.stopped ?? (() => false),
  });
}

describe("createReleaseWatch", () => {
  test("is checking until the first check ends", () => {
    expect(watchOf([{ kind: "current" }]).status()).toEqual({
      kind: "checking",
    });
  });

  test("shows what the check found", async () => {
    const watch = watchOf([{ kind: "current" }]);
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
      { kind: "current" },
    ]);
    await watch.run();
    await watch.run();

    expect(watch.status()).toEqual({ kind: "current" });
  });

  test("drops the result of a check that ends after the server was stopped", async () => {
    const watch = watchOf([{ kind: "current" }], { stopped: () => true });
    await watch.run();

    expect(watch.status()).toEqual({ kind: "checking" });
  });

  test("is not the service, and checks nothing, without an updater", async () => {
    const watch = createReleaseWatch({
      updater: undefined,
      isStopped: () => false,
    });
    await watch.run();

    expect(watch.status()).toEqual({ kind: "not-service" });
  });
});
