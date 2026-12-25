import { describe, expect, test } from "bun:test";

import { DESIGN_MOCKUP_FORMAT } from "@/server/infrastructure/design-mockup-format";

describe("DESIGN_MOCKUP_FORMAT", () => {
  test("reads an answer in the asked shape", () => {
    const answer = { html: "<p>a</p>", reason: null, openPoints: [] };

    expect(DESIGN_MOCKUP_FORMAT.parse(answer)).toEqual(answer);
  });

  test("reads nothing from another shape", () => {
    expect(DESIGN_MOCKUP_FORMAT.parse({ html: 1 })).toBeUndefined();
  });
});
