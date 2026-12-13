import { describe, expect, test } from "bun:test";

import {
  addEyesReactions,
  MAX_REACTIONS_PER_ROUND,
  newReactionRound,
  REACTION_PAUSE_MS,
} from "@/server/application/add-eyes-reactions";
import type { ReactAnswer } from "@/server/application/ports/github-reactions";

const WHERE = "acme/blog#7";

function setUp(
  answer: (subjectId: string) => ReactAnswer = () => ({ ok: true }),
) {
  const reacted: string[] = [];
  const pauses: number[] = [];
  const logs: string[] = [];
  const round = newReactionRound();
  const run = (ids: readonly string[]) =>
    addEyesReactions(
      round,
      {
        reactions: {
          addEyes: async ({ subjectId }) => {
            reacted.push(subjectId);
            return answer(subjectId);
          },
        },
        pause: async (ms) => {
          pauses.push(ms);
        },
        log: (message) => {
          logs.push(message);
        },
      },
      ids,
      WHERE,
    );
  return { run, reacted, pauses, logs, round };
}

describe("addEyesReactions across several calls of a round", () => {
  test("counts the reactions of every call against one limit", async () => {
    const { run, reacted } = setUp();
    const first = Array.from(
      { length: MAX_REACTIONS_PER_ROUND - 2 },
      (_, index) => `A_${index}`,
    );

    await run(first);
    await run(["B_0", "B_1", "B_2", "B_3"]);

    expect(reacted).toEqual([...first, "B_0", "B_1"]);
  });

  test("reacts to nothing in a call after the limit was reached", async () => {
    const { run, reacted } = setUp();
    await run(
      Array.from(
        { length: MAX_REACTIONS_PER_ROUND },
        (_, index) => `A_${index}`,
      ),
    );
    const before = reacted.length;

    await run(["B_0"]);

    expect(reacted).toHaveLength(before);
  });

  test("says how many comments of the later call it left without a reaction", async () => {
    const { run, logs } = setUp();
    await run(
      Array.from(
        { length: MAX_REACTIONS_PER_ROUND },
        (_, index) => `A_${index}`,
      ),
    );

    await run(["B_0", "B_1"]);

    expect(logs).toEqual([
      `Did not react to 2 comment(s) of ${WHERE}: more than ${MAX_REACTIONS_PER_ROUND} in a round`,
    ]);
  });

  test("pauses before the first reaction of a later call", async () => {
    const { run, pauses } = setUp();
    await run(["A_0"]);

    await run(["B_0"]);

    expect(pauses).toEqual([REACTION_PAUSE_MS]);
  });

  test("does not pause before the first reaction of the round", async () => {
    const { run, pauses } = setUp();

    await run(["A_0"]);

    expect(pauses).toEqual([]);
  });

  test("counts a reaction that failed against the limit", async () => {
    const { run, reacted } = setUp(() => ({ ok: false, outcome: "rejected" }));
    await run(
      Array.from(
        { length: MAX_REACTIONS_PER_ROUND },
        (_, index) => `A_${index}`,
      ),
    );
    const before = reacted.length;

    await run(["B_0"]);

    expect(reacted).toHaveLength(before);
  });

  test("starts a new round with a new count", async () => {
    const first = setUp();
    await first.run(
      Array.from(
        { length: MAX_REACTIONS_PER_ROUND },
        (_, index) => `A_${index}`,
      ),
    );
    const second = setUp();

    await second.run(["B_0"]);

    expect(second.reacted).toEqual(["B_0"]);
  });
});

describe("addEyesReactions", () => {
  test("reacts to every comment in the order that it was given", async () => {
    const { run, reacted } = setUp();

    await run(["IC_1", "IC_2", "IC_3"]);

    expect(reacted).toEqual(["IC_1", "IC_2", "IC_3"]);
  });

  test("answers done when every reaction was added", async () => {
    const { run } = setUp();

    expect(await run(["IC_1", "IC_2"])).toBe("done");
  });

  test("does nothing for no comment", async () => {
    const { run, reacted, pauses } = setUp();

    expect([await run([]), reacted, pauses]).toEqual(["done", [], []]);
  });

  test("pauses between two reactions but not before the first", async () => {
    const { run, pauses } = setUp();

    await run(["IC_1", "IC_2", "IC_3"]);

    expect(pauses).toEqual([REACTION_PAUSE_MS, REACTION_PAUSE_MS]);
  });

  test("does not pause for one reaction", async () => {
    const { run, pauses } = setUp();

    await run(["IC_1"]);

    expect(pauses).toEqual([]);
  });

  test("reacts to no more than the limit of a round", async () => {
    const { run, reacted } = setUp();
    const ids = Array.from(
      { length: MAX_REACTIONS_PER_ROUND + 3 },
      (_, index) => `IC_${index}`,
    );

    await run(ids);

    expect(reacted).toEqual(ids.slice(0, MAX_REACTIONS_PER_ROUND));
  });

  test("says how many comments it left without a reaction", async () => {
    const { run, logs } = setUp();
    const ids = Array.from(
      { length: MAX_REACTIONS_PER_ROUND + 3 },
      (_, index) => `IC_${index}`,
    );

    await run(ids);

    expect(logs).toEqual([
      `Did not react to 3 comment(s) of ${WHERE}: more than ${MAX_REACTIONS_PER_ROUND} in a round`,
    ]);
  });

  test("goes on with the next comment when one reaction fails", async () => {
    const { run, reacted } = setUp((id) =>
      id === "IC_1" ? { ok: false, outcome: "rejected" } : { ok: true },
    );

    await run(["IC_1", "IC_2"]);

    expect(reacted).toEqual(["IC_1", "IC_2"]);
  });

  test("answers done when a reaction fails for another reason than a rate limit", async () => {
    const { run } = setUp(() => ({ ok: false, outcome: "unknown" }));

    expect(await run(["IC_1", "IC_2"])).toBe("done");
  });

  test("writes the outcome and the place in the log, and not the ID of the comment", async () => {
    const { run, logs } = setUp(() => ({ ok: false, outcome: "rejected" }));

    await run(["IC_secret"]);

    expect(logs).toEqual([
      `Could not react to a comment of ${WHERE}: rejected`,
    ]);
  });

  test("stops at a rate limit and answers backoff", async () => {
    const { run, reacted } = setUp((id) =>
      id === "IC_2" ? { ok: false, outcome: "rate_limited" } : { ok: true },
    );

    const answer = await run(["IC_1", "IC_2", "IC_3"]);

    expect([answer, reacted]).toEqual(["backoff", ["IC_1", "IC_2"]]);
  });
});
