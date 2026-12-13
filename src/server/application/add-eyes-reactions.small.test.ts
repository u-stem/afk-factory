import { describe, expect, test } from "bun:test";

import {
  addEyesReactions,
  MAX_REACTIONS_PER_ROUND,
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
  const run = (ids: readonly string[]) =>
    addEyesReactions(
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
  return { run, reacted, pauses, logs };
}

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
