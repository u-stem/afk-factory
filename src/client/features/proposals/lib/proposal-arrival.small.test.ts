import { describe, expect, test } from "bun:test";

import { arrivalPaths } from "@/client/features/proposals/lib/proposal-arrival";

function arrivals(before: readonly string[], now: readonly string[]) {
  return Object.fromEntries(arrivalPaths(before, now));
}

describe("arrivalPaths", () => {
  test("gives every row its own page", () => {
    expect(arrivals(["/1", "/2"], ["/1", "/2"])).toEqual({
      "/1": ["/1"],
      "/2": ["/2"],
    });
  });

  test("gives the row after a decided proposal its page", () => {
    expect(arrivals(["/1", "/2", "/3"], ["/1", "/3"])).toEqual({
      "/1": ["/1"],
      "/3": ["/3", "/2"],
    });
  });

  test("gives the row before it when the last one was decided", () => {
    expect(arrivals(["/1", "/2", "/3"], ["/1", "/2"])).toEqual({
      "/1": ["/1"],
      "/2": ["/2", "/3"],
    });
  });

  test("skips the neighbors that are gone too", () => {
    expect(arrivals(["/1", "/2", "/3", "/4"], ["/1", "/4"])).toEqual({
      "/1": ["/1"],
      "/4": ["/4", "/2", "/3"],
    });
  });

  test("gives nothing when no row is left", () => {
    expect(arrivals(["/1"], [])).toEqual({});
  });

  test("gives a new row only its own page", () => {
    expect(arrivals(["/1"], ["/1", "/9"])).toEqual({
      "/1": ["/1"],
      "/9": ["/9"],
    });
  });
});
