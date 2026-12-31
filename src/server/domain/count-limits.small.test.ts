import { describe, expect, test } from "bun:test";

import {
  COUNT_LIMIT_KEYS,
  COUNT_LIMIT_RULES,
  type CountLimitKey,
  DEFAULT_COUNT_LIMIT_SETTINGS,
} from "@/server/domain/count-limits";
import {
  DEFAULT_FACTORY_SETTINGS,
  validateFactorySettingsChanges,
} from "@/server/domain/factory-settings";

// 項目ごとの、既定と最大。
const EXPECTED: Readonly<Record<CountLimitKey, readonly [number, number]>> = {
  findingFixLimit: [3, 10],
  rereviewLimit: [3, 10],
  ciFixLimit: [2, 10],
  automatedRevisionLimit: [3, 10],
  gateRedoLimit: [2, 10],
  mockupRedoLimit: [2, 10],
  mcpOpenItemLimit: [20, 100],
  issueOpenItemLimit: [20, 100],
  pullRequestOpenItemLimit: [10, 100],
  reportedInvestigationLimit: [5, 20],
  improvementOpenItemLimit: [1, 5],
  auditOpenItemLimit: [1, 5],
  auditDailySampleLimit: [1, 10],
};

describe("the count limits", () => {
  test.each([...COUNT_LIMIT_KEYS])(
    "%s keeps its default and allows integers from 1",
    (key) => {
      const [value, max] = EXPECTED[key];

      expect([
        DEFAULT_COUNT_LIMIT_SETTINGS[key],
        COUNT_LIMIT_RULES.find((rule) => rule.field === key),
      ]).toEqual([value, { field: key, min: 1, max, integer: true }]);
    },
  );

  test.each(
    COUNT_LIMIT_KEYS.flatMap((key) =>
      [0, -1, 1.5, EXPECTED[key][1] + 1].map((value) => [key, value] as const),
    ),
  )("%s does not take %s", (key, value) => {
    expect(
      validateFactorySettingsChanges(
        { [key]: value },
        DEFAULT_FACTORY_SETTINGS,
      ),
    ).toEqual({
      ok: false,
      errors: [
        {
          field: key,
          code: "out_of_range",
          min: 1,
          max: EXPECTED[key][1],
          integer: true,
        },
      ],
    });
  });

  test.each([...COUNT_LIMIT_KEYS])(
    "%s takes 1 and its highest value",
    (key) => {
      expect(
        [1, EXPECTED[key][1]].map(
          (value) =>
            validateFactorySettingsChanges(
              { [key]: value },
              DEFAULT_FACTORY_SETTINGS,
            ).ok,
        ),
      ).toEqual([true, true]);
    },
  );
});
