import { describe, expect, test } from "bun:test";

import {
  parseShaList,
  placeInCommit,
  undecodedEncoding,
} from "@/server/infrastructure/betterleaks/commit-log";

const A = "a".repeat(40);
const B = "b".repeat(64);

describe("parseShaList", () => {
  test("reads one SHA per line", () => {
    expect(parseShaList(`${A}\n${B}\n`)).toEqual([A, B]);
  });

  test("reads no commits from empty output", () => {
    expect(parseShaList("")).toEqual([]);
  });

  test.each([
    ["a line that is not a SHA", `${A}\nnot a sha\n`],
    ["an uppercase SHA", `${"A".repeat(40)}\n`],
    ["output that does not end with a newline", `${A}\n${B}`],
  ])("cannot read %s", (_case, stdout) => {
    expect(parseShaList(stdout)).toBeUndefined();
  });
});

describe("placeInCommit", () => {
  const raw = "tree t\nauthor a <a@b> 0 +0000\n\nfix\n\nbody\n";

  test("puts the author line in the headers", () => {
    expect(placeInCommit(raw, 2)).toEqual({ kind: "header" });
  });

  test("counts the first line of the message as line 1", () => {
    expect(placeInCommit(raw, 4)).toEqual({ kind: "message", line: 1 });
  });

  test("counts a later line of the message from its first line", () => {
    expect(placeInCommit(raw, 6)).toEqual({ kind: "message", line: 3 });
  });

  test("counts the separating empty line as line 1 of the message", () => {
    expect(placeInCommit(raw, 3)).toEqual({ kind: "message", line: 1 });
  });

  test("puts every line in the headers when there is no message", () => {
    expect(placeInCommit("tree t\nauthor a", 2)).toEqual({ kind: "header" });
  });
});

describe("undecodedEncoding", () => {
  const raw = (headers: string, message = "fix") =>
    `tree t\nauthor a <a@b> 0 +0000\n${headers}\n${message}\n`;

  test("reports the encoding that is not UTF-8", () => {
    expect(undecodedEncoding(raw("encoding ISO-2022-JP\n"))).toBe(
      "ISO-2022-JP",
    );
  });

  test.each([
    ["no encoding header", raw("")],
    ["UTF-8", raw("encoding UTF-8\n")],
    ["utf8 in lower case", raw("encoding utf8\n")],
    ["an encoding line in the message", raw("", "encoding UTF-16LE")],
  ])("accepts %s", (_case, text) => {
    expect(undecodedEncoding(text)).toBeUndefined();
  });

  test("finds a later encoding header after a UTF-8 one", () => {
    expect(undecodedEncoding(raw("encoding UTF-8\nencoding UTF-16LE\n"))).toBe(
      "UTF-16LE",
    );
  });

  test("reads the headers of an object without a message", () => {
    expect(undecodedEncoding("tree t\nencoding UTF-16LE")).toBe("UTF-16LE");
  });

  test("does not show a value that is not shaped like an encoding name", () => {
    expect(undecodedEncoding(raw(`encoding ${"x".repeat(40)}\n`))).toBe(
      "(not shown)",
    );
  });
});
