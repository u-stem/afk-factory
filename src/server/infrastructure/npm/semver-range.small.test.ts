import { describe, expect, test } from "bun:test";

import {
  isExactVersion,
  readSemverRange,
  SEMVER_RANGES,
} from "@/server/infrastructure/npm/semver-range";

describe("readSemverRange", () => {
  test.each([
    "*",
    "x",
    "1",
    "1.2",
    "1.2.3",
    "1.x",
    "1.2.x",
    "1.x.x",
    "v1.2.3",
    "=1.2.3",
    "=v1.2.3",
    "^1.2.3",
    "^0.0.3",
    "~1.2.3",
    "~>1.2",
    ">1",
    ">=1.2.3",
    "<=2",
    "<2.0.0",
    ">= 1.2.3",
    "<  2",
    "^ 1.2.3",
    ">=1.2.3 <2.0.0",
    ">=1.2.3   <2.0.0",
    "1.2.3 - 2.3.4",
    "1 - 2",
    "1.2.3-beta.1",
    "1.2.3-0",
    "1.2.3-alpha-1.2",
    "1.2.3+build.5",
    "1.2.3-rc.1+build.5",
    ">=1.2.3-beta.1",
    "^1.2.3-beta.1 || ^2",
    "^1 || ^2 || ^3",
    "^1||^2",
    " ^1 ",
    "1.0.0 - 2.0.0 || 3.x",
    ">=0.0.0",
    "0.0.0",
    "10.20.30",
  ])("reads the range %j", (range) => {
    expect(readSemverRange(range)).not.toBeUndefined();
  });

  test.each([
    // 先行の版とビルドは、3つの数がそろった版にだけ付く。
    ["x-a", "x-a"],
    ["*-a", "*-a"],
    ["*+.", "*+."],
    ["x-0", "x-0"],
    ["3-rc.1", "3-rc.1"],
    ["1+.", "1+."],
    ["0-0", "0-0"],
    ["1.2-beta", "1.2-beta"],
    ["1.2.x-beta", "1.2.x-beta"],
    // 空の識別子。
    ["an empty build identifier", "1.2.3+"],
    ["an empty prerelease identifier", "1.2.3-"],
    ["an empty dotted identifier", "1.2.3-a..b"],
    ["a trailing dot in the build", "1.2.3+a."],
    // 数の先頭の 0。
    ["01", "01"],
    ["a leading zero in the minor", "1.02.3"],
    ["a leading zero in the prerelease", "1.2.3-01"],
    // 語の形。
    ["a lone operator", ">="],
    ["a dangling hyphen", "1.0.0 -"],
    ["a leading hyphen", "- 1.0.0"],
    ["a hyphen after an operator version", ">=1.0.0 - 1.1.0"],
    ["a hyphen before an operator version", "1.0.0 - >=1.1.0"],
    ["an operator before another operator", ">= >= 1.0.0"],
    ["a trailing symbol", "1.0.0 !"],
    ["a tag", "latest"],
    ["a word", "not a range"],
    ["a url", "https://x.example/y.tgz"],
    ["a four-part version", "1.2.3.4"],
    ["an operator the grammar does not know", "!1.2.3"],
  ])("does not read %s", (_case, range) => {
    expect(readSemverRange(range)).toBeUndefined();
  });

  test("reads an empty alternative as any version", () => {
    expect(readSemverRange("^1 ||")).toBe("^1 || *");
  });

  test("reads an empty alternative in front as any version", () => {
    expect(readSemverRange("|| ^1")).toBe("* || ^1");
  });

  test("reads only an or as any version", () => {
    expect(readSemverRange("||")).toBe("* || *");
  });

  test("reads an empty range as any version", () => {
    expect(readSemverRange("")).toBe("*");
  });

  test("reads a range of blanks as any version", () => {
    expect(readSemverRange("   ")).toBe("*");
  });

  test("does not read a range over 200 characters", () => {
    expect(readSemverRange(`^${"1".repeat(200)}`)).toBeUndefined();
  });

  test("reads a range of exactly 200 characters", () => {
    expect(readSemverRange(`${"^1 ".repeat(66)}^1`)).not.toBeUndefined();
  });

  test("reads every combination of an operator and a version", () => {
    const operators = [
      "",
      "=",
      "^",
      "~",
      "~>",
      ">",
      ">=",
      "<",
      "<=",
      "v",
      "=v",
    ];
    const versions = [
      "1",
      "1.2",
      "1.2.3",
      "0.0.0",
      "1.x",
      "1.2.x",
      "*",
      "x",
      "1.2.3-rc.1",
      "1.2.3-alpha-2",
      "1.2.3+b.1",
      "1.2.3-rc.1+b.1",
    ];
    const joiners = ["", " "];
    const unread: string[] = [];
    for (const operator of operators) {
      for (const version of versions) {
        for (const joiner of joiners) {
          const range = `${operator}${joiner}${version}`;
          // `v` と `=v` の後に空白を置いた形は、npm も読まない。
          if (operator.endsWith("v") && joiner === " ") continue;
          if (readSemverRange(range) === undefined) unread.push(range);
        }
      }
    }
    expect(unread).toEqual([]);
  });

  const ADVERSARIAL = [
    `${`1${" ".repeat(18)}`.repeat(7)}!`,
    `${`>=${" ".repeat(30)}`.repeat(5)}!`,
    `${`1.0.0 -${" ".repeat(20)}`.repeat(6)}!`,
    `${`^${" ".repeat(40)}`.repeat(4)}x y`,
    `${" ".repeat(190)}!`,
    `${"1".repeat(190)}!`,
    `${"||".repeat(95)}!`,
    `${"1 ".repeat(95)}!`,
    `${"1.".repeat(95)}!`,
    `${"1-a".repeat(60)}!`,
    `${"1.2.3-a.".repeat(24)}!`,
  ];

  test.each(ADVERSARIAL.map((range, i) => [i, range] as const))(
    "does not read the adversarial range %d",
    (_i, range) => {
      expect(readSemverRange(range)).toBeUndefined();
    },
  );

  test("decides the adversarial ranges in a short time", () => {
    const started = performance.now();

    for (const range of ADVERSARIAL) readSemverRange(range);

    expect(performance.now() - started).toBeLessThan(100);
  });
});

describe("isExactVersion", () => {
  test.each(["0.0.0", "1.2.3", "10.20.30", "1.2.3-rc.1", "1.2.3+b", "1.0.0-0"])(
    "accepts %s",
    (version) => {
      expect(isExactVersion(version)).toBe(true);
    },
  );

  test.each([
    "",
    "garbage",
    "1.2",
    "1.2.3.4",
    "v1.2.3",
    "01.2.3",
    "1.2.3-",
    "1.2.3+",
    "1.2.3-01",
    "^1.2.3",
    "1.2.3 ",
  ])("rejects %j", (version) => {
    expect(isExactVersion(version)).toBe(false);
  });
});

describe("SEMVER_RANGES", () => {
  test.each([
    ["5.0.1", "5.0.1"],
    ["^5.0.1", "5.0.1"],
    ["~ 5.0.1", "5.0.1"],
    ["=v5.0.1", "5.0.1"],
    ["5.0.1-rc.1+build.2", "5.0.1-rc.1"],
    [">=5.0.1", undefined],
    ["<5.0.1", undefined],
    ["^5", undefined],
    ["^4.0.0 || ^5.0.0", undefined],
    ["next", undefined],
  ])("names the version of %j", (range, expected) => {
    expect(SEMVER_RANGES.named(range)).toBe(expected);
  });

  test.each([
    ["^5.0.1", 5],
    ["10.x", 10],
    [">= 4.2 < 6", 4],
    ["1.0.0 - 2.0.0", 1],
    ["^4 || ^5", 5],
    ["*", 0],
    ["<5", undefined],
    [">4", undefined],
    [">=1 >=2", undefined],
    ["latest", undefined],
  ])("reads the major version of %j", (range, expected) => {
    expect(SEMVER_RANGES.major(range)).toBe(expected);
  });

  test.each([
    ["^4 || ^5", "5.0.1", true],
    ["^4", "5.0.1", false],
    ["", "5.0.1", true],
    ["latest", "5.0.1", undefined],
    ["^4", "5", undefined],
  ])("answers whether %j includes %j", (range, version, expected) => {
    expect(SEMVER_RANGES.includes(range, version)).toBe(expected);
  });

  test.each([
    ["4.13.23", "^5.0.1", false],
    ["^4", "^5", false],
    ["5.2.0", "^5.0.1", true],
    ["^5.0.0", "^5.0.1", true],
    [">=4 <6", "^5.0.1", true],
    [">=4 <5", "^5.0.1", false],
    ["^3 || ^5", "^5.0.1", true],
    ["5.1.x", "^5.0.1", true],
    ["^5.1.0-rc.1", "^5.0.0", true],
    ["5.1.0-rc.1", "^5.0.0", false],
    ["^4.0.0-rc.1", "^5.0.0", false],
    ["<5", "^5.0.1", false],
    ["<4.2.0", "^5.0.1", false],
    ["<= 4.2.0", "^5.0.1", false],
    ["<6", "^5.0.1", true],
    ["<=5.0.1", "^5.0.1", true],
    ["<4 || ^5", "^5.0.1", true],
    ["<3", "<2", true],
    ["<6 >=4", "^5.0.1", undefined],
    [">4", "^5.0.1", undefined],
    ["^5.0.1", "next", undefined],
  ])("answers whether %j and %j overlap", (a, b, expected) => {
    expect([
      SEMVER_RANGES.overlaps(a, b),
      SEMVER_RANGES.overlaps(b, a),
    ]).toEqual([expected, expected]);
  });
});
