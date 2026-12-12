import { describe, expect, test } from "bun:test";

import { createIntakeRound } from "@/server/application/intake-round";

function setUp(
  steps: readonly (() => Promise<void>)[],
  stopped: () => boolean = () => false,
) {
  const errors: unknown[] = [];
  const round = createIntakeRound({
    steps,
    isStopped: stopped,
    onError: (error) => errors.push(error),
  });
  return { round, errors };
}

describe("createIntakeRound", () => {
  test("runs the steps in order", async () => {
    const seen: string[] = [];
    const { round } = setUp([
      async () => {
        seen.push("add");
      },
      async () => {
        seen.push("cancel");
      },
      async () => {
        seen.push("notice");
      },
    ]);

    await round();

    expect(seen).toEqual(["add", "cancel", "notice"]);
  });

  // 指摘を渡す段と、修正の後の再レビューを始める段と、返信の再レビューを始める段は、重ならない。
  test("does not start a step before the step before it has finished", async () => {
    const seen: string[] = [];
    const slow = Promise.withResolvers<void>();
    const { round } = setUp([
      async () => {
        seen.push("first starts");
        await slow.promise;
        seen.push("first ends");
      },
      async () => {
        seen.push("second starts");
      },
    ]);

    const running = round();
    await Promise.resolve();
    seen.push("first is still waiting");
    slow.resolve();
    await running;

    expect(seen).toEqual([
      "first starts",
      "first is still waiting",
      "first ends",
      "second starts",
    ]);
  });

  test("goes on with the next step after a step threw", async () => {
    const seen: string[] = [];
    const { round } = setUp([
      async () => {
        throw new Error("cancel failed");
      },
      async () => {
        seen.push("notice");
      },
    ]);

    await round();

    expect(seen).toEqual(["notice"]);
  });

  test("hands the error of a step to onError", async () => {
    const failure = new Error("add failed");
    const { round, errors } = setUp([
      async () => {
        throw failure;
      },
    ]);

    await round();

    expect(errors).toEqual([failure]);
  });

  test("goes on with the next step after a step threw before it awaited", async () => {
    const seen: string[] = [];
    const { round } = setUp([
      () => {
        throw new Error("sync failure");
      },
      async () => {
        seen.push("notice");
      },
    ]);

    await round();

    expect(seen).toEqual(["notice"]);
  });

  test("does not run the steps of a server that stopped", async () => {
    const seen: string[] = [];
    const { round } = setUp(
      [
        async () => {
          seen.push("add");
        },
      ],
      () => true,
    );

    await round();

    expect(seen).toEqual([]);
  });

  test("stops before the next step when the server stops during a step", async () => {
    const seen: string[] = [];
    let stopped = false;
    const { round } = setUp(
      [
        async () => {
          stopped = true;
        },
        async () => {
          seen.push("notice");
        },
      ],
      () => stopped,
    );

    await round();

    expect(seen).toEqual([]);
  });
});
