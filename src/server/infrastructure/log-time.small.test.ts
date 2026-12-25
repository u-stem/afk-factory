import { describe, expect, test } from "bun:test";

import { stampConsole, stampLines } from "@/server/infrastructure/log-time";

const AT = new Date("2026-12-24T06:04:05.123Z");
const TIME = "2026-12-24 15:04:05.123";

describe("stampLines", () => {
  test.each([
    ["one line", "Started", `${TIME} Started`],
    ["several lines", "a\nb\n  c", `${TIME} a\n${TIME}   b\n${TIME}     c`],
    ["an empty line in between", "a\n\nb", `${TIME} a\n${TIME}\n${TIME}   b`],
    ["a line break at the end", "a\n", `${TIME} a`],
    ["several line breaks at the end", "a\n\n", `${TIME} a`],
    ["several CRLF at the end", "a\r\n\r\n", `${TIME} a`],
    ["CRLF and CR", "a\r\nb\rc", `${TIME} a\n${TIME}   b\n${TIME}   c`],
    ["an empty text", "", TIME],
  ])("puts the time on %s", (_case, text, expected) => {
    expect(stampLines(text, AT)).toBe(expected);
  });

  test("uses the day of Japan", () => {
    expect(stampLines("a", new Date("2026-12-31T15:00:00.000Z"))).toBe(
      "2027-01-01 00:00:00.000 a",
    );
  });
});

describe("stampConsole", () => {
  function fakeConsole() {
    const written: [string, ...unknown[]][] = [];
    const writer =
      (method: string) =>
      (...values: unknown[]) => {
        written.push([method, ...values]);
      };
    return {
      written,
      target: {
        log: writer("log"),
        info: writer("info"),
        warn: writer("warn"),
        error: writer("error"),
      },
    };
  }
  const clock = { now: () => AT };

  test.each(["log", "info", "warn", "error"] as const)(
    "puts the time on what %s writes",
    (method) => {
      const { target, written } = fakeConsole();
      stampConsole(target, {}, clock);
      target[method]("100%s", "done", { a: 1 });

      expect(written).toEqual([
        [method, `${TIME} 100%s done {\n${TIME}     a: 1,\n${TIME}   }`],
      ]);
    },
  );

  test("puts the time on every line of an error with its cause", () => {
    const { target, written } = fakeConsole();
    stampConsole(target, {}, clock);
    target.error(
      "Failed:",
      new Error("outer", { cause: new Error("inner\nmore") }),
    );
    const lines = String(written[0]?.[1]).split("\n");

    expect([
      lines.every((line) => line.startsWith(TIME)),
      lines.some((line) => line.endsWith("error: outer")),
      lines.some((line) => line.endsWith("error: inner")),
      lines.filter((line) => /^\S+ \S+ {3,}at /.test(line)).length >= 2,
    ]).toEqual([true, true, true, true]);
  });

  test("stamps once when the entry is evaluated again", () => {
    const { target, written } = fakeConsole();
    const slots = {};
    stampConsole(target, slots, clock);
    stampConsole(target, slots, clock);
    target.log("a");

    expect(written).toEqual([["log", `${TIME} a`]]);
  });
});
