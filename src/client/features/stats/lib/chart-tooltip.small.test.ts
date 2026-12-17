import { describe, expect, test } from "bun:test";

import {
  tooltipPlacement,
  tooltipStyle,
} from "@/client/features/stats/lib/chart-tooltip";

describe("tooltipPlacement", () => {
  test("puts the tooltip of the first bucket on its right", () => {
    expect(tooltipPlacement(0, 7).side).toBe("right");
  });

  test("starts the tooltip of the first bucket at the right edge of its slot", () => {
    expect(tooltipPlacement(0, 4)).toEqual({
      side: "right",
      edge: 25,
      room: 75,
    });
  });

  test("puts the tooltip of the last bucket on its left", () => {
    expect(tooltipPlacement(6, 7).side).toBe("left");
  });

  test("ends the tooltip of the last bucket at the left edge of its slot", () => {
    expect(tooltipPlacement(3, 4)).toEqual({
      side: "left",
      edge: 75,
      room: 75,
    });
  });

  test("puts a bucket just before the middle on the right", () => {
    expect(tooltipPlacement(13, 28).side).toBe("right");
  });

  test("puts a bucket just after the middle on the left", () => {
    expect(tooltipPlacement(14, 28).side).toBe("left");
  });

  test("puts the bucket in the exact middle of an odd count on the left", () => {
    expect(tooltipPlacement(3, 7).side).toBe("left");
  });

  test("leaves the room that is not covered by the selected bucket", () => {
    expect(tooltipPlacement(13, 28).room).toBe(50);
  });

  test("keeps the tooltip inside the chart for every bucket of 28", () => {
    const placements = Array.from({ length: 28 }, (_, index) =>
      tooltipPlacement(index, 28),
    );
    expect(placements.every((p) => p.room > 0 && p.room <= 100)).toBe(true);
  });

  test("starts a lone bucket's tooltip at the left edge, where nothing is free", () => {
    expect(tooltipPlacement(0, 1)).toEqual({
      side: "right",
      edge: 0,
      room: 100,
    });
  });
});

describe("tooltipStyle", () => {
  test("starts a tooltip on the right after the edge with a gap", () => {
    expect(tooltipStyle({ side: "right", edge: 25, room: 75 })).toEqual({
      left: "calc(25% + 6px)",
      maxWidth: "calc(75% - 6px)",
    });
  });

  test("ends a tooltip on the left before the edge with a gap", () => {
    expect(tooltipStyle({ side: "left", edge: 75, room: 75 })).toEqual({
      right: "calc(25% + 6px)",
      maxWidth: "calc(75% - 6px)",
    });
  });
});
