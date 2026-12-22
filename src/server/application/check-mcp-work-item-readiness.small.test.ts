import { describe, expect, test } from "bun:test";

import { createCheckMcpWorkItemReadiness } from "@/server/application/check-mcp-work-item-readiness";
import type {
  CheckWorkItemReadiness,
  CheckWorkItemReadinessInput,
} from "@/server/application/check-work-item-readiness";
import { READINESS_MCP_LIMIT } from "@/server/domain/work-item-readiness";

const INPUT: CheckWorkItemReadinessInput = {
  title: "Check it",
  kind: "bug",
  description: "",
  productId: null,
  repository: null,
};

const START = new Date("2026-12-11T09:00:00.000Z").getTime();
const MINUTE = 60 * 1000;

const CHECKED = { ok: true, value: { items: [], agent: "judged" } } as const;

type Answer = Awaited<ReturnType<CheckWorkItemReadiness>>;

// 時刻を動かせる時計と、答えを決められる確かめを組む。
function setUp(answer: () => Promise<Answer> = async () => CHECKED) {
  let now = START;
  const calls: {
    input: CheckWorkItemReadinessInput;
    signal: AbortSignal;
    timeoutMs: number | undefined;
  }[] = [];
  const check = createCheckMcpWorkItemReadiness({
    check: async (input, signal, timeoutMs) => {
      calls.push({ input, signal, timeoutMs });
      return answer();
    },
    clock: { now: () => new Date(now) },
  });
  return {
    check,
    calls,
    at: (time: number) => {
      now = time;
    },
  };
}

const run = (check: ReturnType<typeof setUp>["check"]) =>
  check(INPUT, new AbortController().signal);

// 上限までの確かめを、1分おきに流す。
async function useUpTheLimit(world: ReturnType<typeof setUp>) {
  for (let count = 0; count < READINESS_MCP_LIMIT.calls; count += 1) {
    world.at(START + count * MINUTE);
    await run(world.check);
  }
}

describe("createCheckMcpWorkItemReadiness", () => {
  test("passes the input, the signal and the shorter time of this entry to the check", async () => {
    const world = setUp();
    const controller = new AbortController();

    await world.check(INPUT, controller.signal);

    expect(world.calls).toEqual([
      {
        input: INPUT,
        signal: controller.signal,
        timeoutMs: READINESS_MCP_LIMIT.timeoutMs,
      },
    ]);
  });

  test("returns the answer of the check", async () => {
    const world = setUp();

    expect(await run(world.check)).toEqual(CHECKED);
  });

  test("allows as many checks as the limit in an hour", async () => {
    const world = setUp();

    await useUpTheLimit(world);

    expect(world.calls).toHaveLength(READINESS_MCP_LIMIT.calls);
  });

  test("refuses the next check with the reason and the limit", async () => {
    const world = setUp();
    await useUpTheLimit(world);
    world.at(START + 30 * MINUTE);

    expect(await run(world.check)).toEqual({
      ok: false,
      reason: "too_many_checks",
      limit: READINESS_MCP_LIMIT.calls,
      retryAfterSeconds: 30 * 60,
    });
  });

  test("does not start the check that it refuses", async () => {
    const world = setUp();
    await useUpTheLimit(world);
    world.at(START + 30 * MINUTE);

    await run(world.check);

    expect(world.calls).toHaveLength(READINESS_MCP_LIMIT.calls);
  });

  test("lets a check in once the oldest one is older than the window", async () => {
    const world = setUp();
    await useUpTheLimit(world);
    world.at(START + READINESS_MCP_LIMIT.windowMs + 1);

    expect(await run(world.check)).toEqual(CHECKED);
  });

  test("keeps counting the others after the oldest one left the window", async () => {
    const world = setUp();
    await useUpTheLimit(world);
    world.at(START + READINESS_MCP_LIMIT.windowMs + 1);
    await run(world.check);

    expect(await run(world.check)).toMatchObject({
      ok: false,
      reason: "too_many_checks",
    });
  });

  test("does not count an input that was refused as invalid", async () => {
    const world = setUp(async () => ({
      ok: false,
      reason: "invalid",
      errors: [{ field: "title", code: "required" }],
    }));
    for (let count = 0; count < READINESS_MCP_LIMIT.calls + 1; count += 1) {
      await run(world.check);
    }

    expect(world.calls).toHaveLength(READINESS_MCP_LIMIT.calls + 1);
  });

  test("does not count a check that another check kept from starting", async () => {
    const world = setUp(async () => ({
      ok: false,
      reason: "readiness_in_progress",
    }));
    for (let count = 0; count < READINESS_MCP_LIMIT.calls + 1; count += 1) {
      await run(world.check);
    }

    expect(world.calls).toHaveLength(READINESS_MCP_LIMIT.calls + 1);
  });

  test("does not count a check that the hold kept from starting the agent", async () => {
    const world = setUp(async () => ({
      ok: true,
      value: { items: [], agent: "held" },
    }));
    for (let count = 0; count < READINESS_MCP_LIMIT.calls + 1; count += 1) {
      await run(world.check);
    }

    expect(world.calls).toHaveLength(READINESS_MCP_LIMIT.calls + 1);
  });

  test("counts a check of the agent that failed for another reason", async () => {
    const world = setUp(async () => ({
      ok: true,
      value: { items: [], agent: "failed" },
    }));
    for (let count = 0; count < READINESS_MCP_LIMIT.calls; count += 1) {
      await run(world.check);
    }

    expect(await run(world.check)).toMatchObject({
      ok: false,
      reason: "too_many_checks",
    });
  });

  test("counts a check that threw, because the agent may have run", async () => {
    const world = setUp(async () => {
      throw new Error("the runner broke");
    });
    for (let count = 0; count < READINESS_MCP_LIMIT.calls; count += 1) {
      await run(world.check).catch(() => undefined);
    }

    expect(await run(world.check)).toMatchObject({ reason: "too_many_checks" });
  });

  test("treats a check that started exactly one window ago as out of the window", async () => {
    const world = setUp();
    await useUpTheLimit(world);
    // 1回目から、ちょうど窓の長さの後。1回目は、窓の外である。
    world.at(START + READINESS_MCP_LIMIT.windowMs);

    expect(await run(world.check)).toEqual(CHECKED);
  });
});
