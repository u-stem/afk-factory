import { describe, expect, test } from "bun:test";

import {
  AUTO_UPDATE_INTERVAL_OPTIONS,
  parseAutoUpdateInterval,
} from "@/client/features/factory/lib/auto-update-interval";
import { AUTO_UPDATE_INTERVAL_HOURS } from "@/server/domain/factory-settings";

describe("AUTO_UPDATE_INTERVAL_OPTIONS", () => {
  test("lists the values of the server in its order", () => {
    expect(AUTO_UPDATE_INTERVAL_OPTIONS.map((option) => option.value)).toEqual([
      ...AUTO_UPDATE_INTERVAL_HOURS,
    ]);
  });

  test("writes each choice in hours, and 0 as no interval", () => {
    expect(AUTO_UPDATE_INTERVAL_OPTIONS.map((option) => option.label)).toEqual([
      "空けない",
      "1時間",
      "3時間",
      "6時間",
      "12時間",
      "24時間",
    ]);
  });
});

describe("parseAutoUpdateInterval", () => {
  test.each([
    ["0", 0],
    ["24", 24],
  ] as const)(
    "returns the number that the select returned (%s)",
    (raw, hours) => {
      expect(parseAutoUpdateInterval(raw)).toBe(hours);
    },
  );

  test.each(["2", "", "three"])("returns undefined for %p", (raw) => {
    expect(parseAutoUpdateInterval(raw)).toBeUndefined();
  });
});
