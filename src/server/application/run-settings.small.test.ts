import { describe, expect, test } from "bun:test";

import { readRunSettings } from "@/server/application/run-settings";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { ProductRunLimits } from "@/server/domain/product-run-limits";

function setUp(limits: ProductRunLimits | undefined) {
  const asked: string[] = [];
  const deps = {
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        timeLimitMinutes: 60,
        budgetUsd: 10,
      }),
    },
    products: {
      findRunLimits: (id: string) => {
        asked.push(id);
        return limits;
      },
    },
  };
  return { deps, asked };
}

describe("readRunSettings", () => {
  test("lays the overrides of the product over the factory settings", () => {
    const { deps } = setUp({ timeLimitMinutes: 30, budgetUsd: null });

    expect(readRunSettings(deps, "product-1")).toEqual({
      ...DEFAULT_FACTORY_SETTINGS,
      timeLimitMinutes: 30,
      budgetUsd: 10,
    });
  });

  test("uses the factory values when the product row is gone", () => {
    const { deps } = setUp(undefined);

    expect(readRunSettings(deps, "product-1")).toMatchObject({
      timeLimitMinutes: 60,
      budgetUsd: 10,
    });
  });

  test("does not read a product when the item has none", () => {
    const { deps, asked } = setUp({ timeLimitMinutes: 30, budgetUsd: 1 });

    const settings = readRunSettings(deps, null);

    expect([settings.timeLimitMinutes, settings.budgetUsd, asked]).toEqual([
      60,
      10,
      [],
    ]);
  });
});
