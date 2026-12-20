import { describe, expect, test } from "bun:test";

import { formatByteSize } from "@/shared/byte-size";

describe("formatByteSize", () => {
  test.each([
    ["zero", 0, "0 B"],
    ["just under a kilobyte", 999, "999 B"],
    ["exactly a kilobyte", 1000, "1.0 KB"],
    ["one decimal under 100", 2_200_000, "2.2 MB"],
    ["gigabytes", 4_400_000_000, "4.4 GB"],
    ["no decimal from 100", 418_000_000_000, "418 GB"],
    ["rounding up to 100 drops the decimal", 99_960, "100 KB"],
    ["rounding up to 1000 moves to the next unit", 999_600, "1.0 MB"],
    ["terabytes", 1_500_000_000_000, "1.5 TB"],
    ["petabytes", 2_000_000_000_000_000, "2.0 PB"],
    ["no unit beyond petabytes", 1_000_000_000_000_000_000, "1000 PB"],
  ])("writes the size in units of 1000 (%s)", (_case, bytes, expected) => {
    expect(formatByteSize(bytes)).toBe(expected);
  });
});
