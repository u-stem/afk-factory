import { describe, expect, test } from "bun:test";

import { createSample, STANDARD_SAMPLE } from "./sample";
import { measureSampled } from "./targets";

describe("measureSampled", () => {
  const standard = Object.fromEntries(measureSampled(STANDARD_SAMPLE));

  test.each([
    ["shorter", createSample(1, 1, 71_717)],
    ["longer", createSample(30, 30, 717_171_717)],
  ])("gives the same lengths when the data is %s", (_case, sample) => {
    expect(Object.fromEntries(measureSampled(sample))).toEqual(standard);
  });
});
