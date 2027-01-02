import { describe, expect, test } from "bun:test";

import {
  codexBudget,
  codexCostUsd,
  isCodexModel,
} from "@/server/domain/codex-model";

const NO_TOKENS = {
  inputTokens: 0,
  cachedInputTokens: 0,
  cacheWriteInputTokens: 0,
  outputTokens: 0,
};

describe("isCodexModel", () => {
  test("accepts a model of the list", () => {
    expect(isCodexModel("gpt-6.2-sol")).toBe(true);
  });

  test("refuses an alias of claude", () => {
    expect(isCodexModel("opus")).toBe(false);
  });
});

describe("codexCostUsd", () => {
  test("prices the input that was neither read from nor written to the cache", () => {
    expect(
      codexCostUsd("gpt-6.2-sol", { ...NO_TOKENS, inputTokens: 1_000_000 }),
    ).toBeCloseTo(2);
  });

  test("takes the cached part out of the input", () => {
    expect(
      codexCostUsd("gpt-6.2-sol", {
        ...NO_TOKENS,
        inputTokens: 1_000_000,
        cachedInputTokens: 1_000_000,
      }),
    ).toBeCloseTo(0.1);
  });

  test("takes the part written to the cache out of the input", () => {
    expect(
      codexCostUsd("gpt-6.2-sol", {
        ...NO_TOKENS,
        inputTokens: 1_000_000,
        cacheWriteInputTokens: 1_000_000,
      }),
    ).toBeCloseTo(2.5);
  });

  test("prices the output", () => {
    expect(
      codexCostUsd("gpt-6.2-sol", { ...NO_TOKENS, outputTokens: 1_000_000 }),
    ).toBeCloseTo(10);
  });
});

describe("codexBudget", () => {
  test("turns the budget into the input tokens it buys", () => {
    expect(codexBudget("gpt-6.2-sol", 4).limitTokens).toBe(2_000_000);
  });

  test("weighs an output token by its price against an input token", () => {
    expect(codexBudget("gpt-6.2-sol", 4).outputWeight).toBe(5);
  });

  test("keeps a limit that codex accepts when almost nothing is left", () => {
    expect(codexBudget("gpt-6.3-astra", 0.000001).limitTokens).toBe(2);
  });
});
