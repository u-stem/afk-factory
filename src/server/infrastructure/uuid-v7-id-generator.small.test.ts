import { describe, expect, test } from "bun:test";

import { isLaunchKey } from "@/server/domain/agent-telemetry";
import { uuidV7IdGenerator } from "@/server/infrastructure/uuid-v7-id-generator";

describe("uuidV7IdGenerator", () => {
  test("makes ids that have the shape of a launch key", () => {
    expect(
      Array.from({ length: 50 }, () => uuidV7IdGenerator.generate()).every(
        isLaunchKey,
      ),
    ).toBe(true);
  });

  test("makes a different id each time", () => {
    expect(uuidV7IdGenerator.generate()).not.toBe(uuidV7IdGenerator.generate());
  });
});
