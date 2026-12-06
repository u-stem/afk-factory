import { describe, expect, test } from "bun:test";

import { parseMetricsArgs } from "./options";

describe("parseMetricsArgs", () => {
  test("reads the period and the server", () => {
    expect(
      parseMetricsArgs([
        "--since",
        "2026-12-01",
        "--until",
        "2026-12-06",
        "--url",
        "http://127.0.0.1:23501",
      ]),
    ).toEqual({
      since: "2026-12-01",
      until: "2026-12-06",
      url: "http://127.0.0.1:23501",
    });
  });

  test("leaves out what is not given", () => {
    expect(parseMetricsArgs([])).toEqual({
      since: undefined,
      until: undefined,
      url: undefined,
    });
  });

  test.each([
    ["an unknown option", ["--database", "a.db"]],
    ["a positional argument", ["2026-12-01"]],
  ])("refuses arguments it does not know (%s)", (_case, args) => {
    expect(() => parseMetricsArgs(args)).toThrow();
  });
});
