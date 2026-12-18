import { describe, expect, test } from "bun:test";

import { parseFlowOnly } from "./flow-only";

describe("parseFlowOnly", () => {
  test("returns false when --flow-only is not given", () => {
    expect(parseFlowOnly({ theme: "dark" })).toBe(false);
  });

  test("returns true when --flow-only is given alone", () => {
    expect(parseFlowOnly({ "flow-only": true })).toBe(true);
  });

  test.each([
    ["serve", true],
    ["port", "4173"],
    ["path", "/settings"],
    ["theme", "dark"],
    ["accent", "yellow"],
    ["width", "390"],
    ["compare", ".ui-check/base"],
  ])("rejects --flow-only with --%s", (option, value) => {
    expect(() => parseFlowOnly({ "flow-only": true, [option]: value })).toThrow(
      `--flow-only cannot be combined with --${option}`,
    );
  });

  test("names every option that was given with --flow-only", () => {
    expect(() =>
      parseFlowOnly({ "flow-only": true, serve: true, width: "390" }),
    ).toThrow("--serve, --width");
  });
});
