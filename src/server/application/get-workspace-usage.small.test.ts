import { describe, expect, test } from "bun:test";

import {
  createGetWorkspaceUsage,
  WORKSPACE_USAGE_FAILURE_REUSE_MS,
  WORKSPACE_USAGE_REUSE_MS,
} from "@/server/application/get-workspace-usage";
import type { WorkspaceMeter } from "@/server/application/ports/data-location";

function setup(answers: (number | null)[]) {
  const state = { nowMs: Date.parse("2026-12-20T00:00:00.000Z"), calls: 0 };
  const release: (() => void)[] = [];
  const written: number[] = [];
  const meter: WorkspaceMeter = {
    measure: () => {
      state.calls += 1;
      const answer = answers.shift() ?? null;
      return new Promise((resolve) => {
        release.push(() => resolve(answer));
      });
    },
  };
  const getWorkspaceUsage = createGetWorkspaceUsage({
    meter,
    store: {
      write: async (bytes) => {
        written.push(bytes);
      },
    },
    clock: { now: () => new Date(state.nowMs) },
  });
  // 測り終えるまで答えを返さない偽物なので、呼んだ後に1つずつ終わらせる。
  const finish = () => release.shift()?.();
  return { state, written, getWorkspaceUsage, finish };
}

describe("createGetWorkspaceUsage", () => {
  test("answers with the measured bytes", async () => {
    const { getWorkspaceUsage, finish } = setup([4_400_000_000]);

    const answer = getWorkspaceUsage();
    finish();

    expect(await answer).toEqual({ workspaceBytes: 4_400_000_000 });
  });

  test("keeps the measured bytes for the next time the page is opened", async () => {
    const { written, getWorkspaceUsage, finish } = setup([10]);

    const answer = getWorkspaceUsage();
    finish();
    await answer;

    expect(written).toEqual([10]);
  });

  test("keeps nothing when it could not measure", async () => {
    const { written, getWorkspaceUsage, finish } = setup([null]);

    const answer = getWorkspaceUsage();
    finish();
    await answer;

    expect(written).toEqual([]);
  });

  test("does not measure again while a measurement is running", async () => {
    const { state, getWorkspaceUsage, finish } = setup([10]);

    const first = getWorkspaceUsage();
    const second = getWorkspaceUsage();
    finish();
    await Promise.all([first, second]);

    expect(state.calls).toBe(1);
  });

  test("gives the same answer to the calls that overlap", async () => {
    const { getWorkspaceUsage, finish } = setup([10]);

    const first = getWorkspaceUsage();
    const second = getWorkspaceUsage();
    finish();

    expect(await second).toEqual(await first);
  });

  test("reuses the answer within the reuse time", async () => {
    const { state, getWorkspaceUsage, finish } = setup([10, 20]);
    const first = getWorkspaceUsage();
    finish();
    await first;

    state.nowMs += WORKSPACE_USAGE_REUSE_MS - 1;
    const second = await getWorkspaceUsage();

    expect(second).toEqual({ workspaceBytes: 10 });
  });

  test("measures again after the reuse time", async () => {
    const { state, getWorkspaceUsage, finish } = setup([10, 20]);
    const first = getWorkspaceUsage();
    finish();
    await first;

    state.nowMs += WORKSPACE_USAGE_REUSE_MS;
    const second = getWorkspaceUsage();
    finish();

    expect(await second).toEqual({ workspaceBytes: 20 });
  });

  test("reuses a failure only for a short time", async () => {
    const { state, getWorkspaceUsage, finish } = setup([null, 20]);
    const first = getWorkspaceUsage();
    finish();
    await first;

    state.nowMs += WORKSPACE_USAGE_FAILURE_REUSE_MS;
    const second = getWorkspaceUsage();
    finish();

    expect(await second).toEqual({ workspaceBytes: 20 });
  });

  test("reuses a failure within the short time", async () => {
    const { state, getWorkspaceUsage, finish } = setup([null, 20]);
    const first = getWorkspaceUsage();
    finish();
    await first;

    state.nowMs += WORKSPACE_USAGE_FAILURE_REUSE_MS - 1;

    expect(await getWorkspaceUsage()).toEqual({ workspaceBytes: null });
  });
});
