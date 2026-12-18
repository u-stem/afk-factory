import { describe, expect, test } from "bun:test";

import { AWAITING_INPUT_COSTS } from "./stop-fixtures";

describe("AWAITING_INPUT_COSTS", () => {
  test("stays under the budget of a run after two fixes", () => {
    expect(
      AWAITING_INPUT_COSTS.implement + AWAITING_INPUT_COSTS.fix * 2,
    ).toBeLessThan(10);
  });
});
