import { describe, expect, test } from "bun:test";

import { collectRegions, parseRegions } from "./regions";

describe("collectRegions", () => {
  test("is a script the page can parse", () => {
    const transpiler = new Bun.Transpiler({ loader: "js" });

    expect(() =>
      transpiler.transformSync(collectRegions(['[data-slot="x"]'])),
    ).not.toThrow();
  });

  test("passes the selectors to the page as a JSON literal", () => {
    expect(collectRegions(['a[title="q"]'])).toContain(
      JSON.stringify(['a[title="q"]']),
    );
  });
});

describe("parseRegions", () => {
  test("returns the rect of each selector", () => {
    const json = JSON.stringify([
      { x: 0, y: 0, width: 10, height: 20 },
      { x: 5, y: 6, width: 7, height: 8 },
    ]);

    expect(parseRegions(json, ["a", "b"])).toEqual(
      new Map([
        ["a", { x: 0, y: 0, width: 10, height: 20 }],
        ["b", { x: 5, y: 6, width: 7, height: 8 }],
      ]),
    );
  });

  test("names the selector that matched no element", () => {
    const json = JSON.stringify([null]);

    expect(() => parseRegions(json, [".gone"])).toThrow(
      "No element matches .gone",
    );
  });

  test("rejects a result that is not a string", () => {
    expect(() => parseRegions(undefined, ["a"])).toThrow(
      "Expected the regions as JSON",
    );
  });

  test("rejects a rect with a fractional coordinate", () => {
    const json = JSON.stringify([{ x: 0.5, y: 0, width: 1, height: 1 }]);

    expect(() => parseRegions(json, ["a"])).toThrow();
  });
});
