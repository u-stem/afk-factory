import { describe, expect, test } from "bun:test";

import { applyAll, type Outcome } from "@/cli/commands/batch";
import { CliError, failure } from "@/cli/errors";
import { fakeContext } from "@/cli/fakes.test-support";
import { createStyle } from "@/cli/lib/style";

const done = (line: string): Outcome => ({ kind: "done", line });
const rejected = (label: string, hint?: string): Outcome => ({
  kind: "rejected",
  label,
  error: failure("できません。", hint),
});

describe("applyAll", () => {
  test("writes the line of an item that was rejected without a hint", async () => {
    const { context, stderr } = fakeContext();

    await applyAll(context, ["a", "b"], async (target) =>
      target === "a" ? done("a: ok") : rejected("b"),
    ).catch(() => {});

    expect(stderr().split("\n")[0]).toBe("afktory: b: できません。");
  });

  test("starts the line of a rejected item with a red mark on a terminal", async () => {
    const { context, stderr } = fakeContext(
      {},
      { errStyle: createStyle(true) },
    );

    await applyAll(context, ["a", "b"], async (target) =>
      target === "a" ? done("a: ok") : rejected("b"),
    ).catch(() => {});

    expect(stderr().split("\n")[0]).toBe(
      "\u001b[31m✗\u001b[39m b: できません。",
    );
  });

  test("dims the hint of a rejected item and paints its command on a terminal", async () => {
    const { context, stderr } = fakeContext(
      {},
      { errStyle: createStyle(true) },
    );

    await applyAll(context, ["a", "b"], async (target) =>
      target === "a" ? done("a: ok") : rejected("b", "afktory list で確かめる"),
    ).catch(() => {});

    expect(stderr().split("\n")[0]).toBe(
      "\u001b[31m✗\u001b[39m b: できません。\u001b[2m（\u001b[22m\u001b[36mafktory list\u001b[39m\u001b[2m で確かめる）\u001b[22m",
    );
  });

  test("puts a check before the line of a done item on a terminal", async () => {
    const { context, stdout } = fakeContext(
      {},
      { style: createStyle(false, true) },
    );

    await applyAll(context, ["a"], async () => done("a: ok"));

    expect(stdout()).toBe("✓ a: ok\n");
  });

  test("writes the next step to the standard error", async () => {
    const { context, stdout, stderr } = fakeContext();

    await applyAll(
      context,
      ["a", "b"],
      async (target) => (target === "a" ? done("a: ok") : rejected("b")),
      (items) => `next ${items.join(" ")}`,
    ).catch(() => {});

    expect([stdout(), stderr()]).toEqual([
      "a: ok\n",
      "afktory: b: できません。\nnext a\n",
    ]);
  });

  test("leaves out the next step when no item was done", async () => {
    const { context, stderr } = fakeContext();

    await applyAll(
      context,
      ["a", "b"],
      async () => rejected("x"),
      () => "next",
    ).catch(() => {});

    expect(stderr()).not.toContain("next");
  });

  test("throws the reason as it is when the only item was rejected", async () => {
    const { context } = fakeContext();

    const error = await applyAll(context, ["a"], async () =>
      rejected("a", "hint"),
    ).catch((caught: unknown) => caught);

    expect(error instanceof CliError && [error.message, error.hint]).toEqual([
      "できません。",
      "hint",
    ]);
  });

  test("lets a failure that is not an expected one through", async () => {
    const { context } = fakeContext();

    const error = await applyAll(context, ["a", "b"], async () => {
      throw new TypeError("boom");
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(TypeError);
  });

  test("writes the next step for the items already done when a failure stops the rest", async () => {
    const { context, stderr } = fakeContext();

    await applyAll(
      context,
      ["a", "b", "c"],
      async (target) => {
        if (target === "b") throw failure("down");
        return done(`${target}: ok`);
      },
      (items) => `next ${items.join(" ")}`,
    ).catch(() => {});

    expect(stderr()).toBe("next a\n");
  });

  test("writes no next step when the failure comes before any item was done", async () => {
    const { context, stderr } = fakeContext();

    await applyAll(
      context,
      ["a", "b"],
      async () => {
        throw failure("down");
      },
      () => "next",
    ).catch(() => {});

    expect(stderr()).toBe("");
  });

  test("keeps the exit code of the failure that stopped it", async () => {
    const { context } = fakeContext();

    const error = await applyAll(context, ["a", "b"], async () => {
      throw failure("down", "hint");
    }).catch((caught: unknown) => caught);

    expect(error instanceof CliError && error.exitCode).toBe(1);
  });
});
