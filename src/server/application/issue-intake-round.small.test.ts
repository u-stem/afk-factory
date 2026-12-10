import { describe, expect, test } from "bun:test";

import { createIssueIntakeRound } from "@/server/application/issue-intake-round";

function setUp(
  steps: readonly (() => Promise<void>)[],
  stopped: () => boolean = () => false,
) {
  const errors: unknown[] = [];
  const round = createIssueIntakeRound({
    steps,
    isStopped: stopped,
    onError: (error) => errors.push(error),
  });
  return { round, errors };
}

describe("createIssueIntakeRound", () => {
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
