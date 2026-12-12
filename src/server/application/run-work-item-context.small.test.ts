import { describe, expect, test } from "bun:test";

import { currentPhase } from "@/server/application/run-work-item-context";
import { fakeContext } from "@/server/application/run-work-item-context.test-support";

const NOW = new Date("2026-12-12T09:00:00.000Z");

describe("currentPhase", () => {
  test("reads the phase from the record of the run, not from the run held since the start", () => {
    const base = fakeContext(NOW);
    const context = fakeContext(NOW, {
      run: { ...base.run, phase: "preparing" },
      deps: {
        runs: {
          ...base.deps.runs,
          findById: () => ({ ...base.run, phase: "fixing" }),
        },
      },
    });

    expect(currentPhase(context)).toBe("fixing");
  });

  test("falls back to the phase of the run it holds when the record cannot be read", () => {
    const base = fakeContext(NOW);
    const context = fakeContext(NOW, {
      run: { ...base.run, phase: "verifying" },
      deps: { runs: { ...base.deps.runs, findById: () => undefined } },
    });

    expect(currentPhase(context)).toBe("verifying");
  });
});
