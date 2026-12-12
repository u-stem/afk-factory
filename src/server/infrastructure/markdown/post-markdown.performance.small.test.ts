import { describe, expect, test } from "bun:test";

import { preparePostText } from "@/server/infrastructure/markdown/post-text-preparer";

// 最悪の大きさの文で、長さの2乗の時間がかからないことを確かめる。
// 長さの2乗の実装は、この大きさで、数十秒から数分かかる。線形の実装は、数秒で終わる。
// 上限は、並行して流す他のテストで遅くなっても超えない、ゆるい値にする。

const NAMES = { folders: [], userName: "" };
const LIMIT_MS = 10_000;

// 欄の長さの上限に近い大きさ。返信は 10,000 文字、概要の平文は 8,000 文字まで。
const LIMIT_SIZE = 10_000;

// 上限よりはるかに大きい大きさ。長さの2乗の実装は、数十秒から数分かかる。
// micromark の強調の解決は、長さの2乗なので、強調の記号の並びは、この大きさでは試さない。
const LARGE_SIZE = 40_000;

function worst(size: number): readonly (readonly [string, string])[] {
  return [
    ["many names", "@a ".repeat(size / 3)],
    ["many loose backticks", "`@a ".repeat(size / 4)],
    ["many tags that are not closed", "<a ".repeat(size / 3)],
    ["many open brackets", "[".repeat(size)],
    ["many half links", "[a](".repeat(size / 4)],
    ["many comments that are not closed", "<!--".repeat(size / 4)],
    ["a deep list", "- ".repeat(size / 2)],
    ["a deep quote", "> ".repeat(size / 4)],
    ["many references", "&#64;a ".repeat(size / 7)],
    ["many commands", "/approve\n".repeat(size / 9)],
    ["many blocks of html", "<b>@a</b>\n".repeat(size / 10)],
    ["many fences", "```\n@a\n".repeat(size / 7)],
    ["many images", "![a](b) ".repeat(size / 8)],
    ["many addresses", "www.a.b/@c ".repeat(size / 11)],
    ["many names across tags", "@<foo>a ".repeat(size / 8)],
    [
      "runs of backticks of every length",
      Array.from(
        { length: Math.floor(Math.sqrt(size / 2)) },
        (_, index) => `${"`".repeat(index + 1)}@a`,
      ).join(" "),
    ],
  ];
}

function seconds(input: string, mode: "block" | "inline" = "block"): number {
  const start = performance.now();
  preparePostText(input, NAMES, mode);
  return performance.now() - start;
}

describe("preparePostText: the time for the worst texts at the limit", () => {
  test.each([
    ...worst(LIMIT_SIZE),
    ["many marks of emphasis", "*_".repeat(LIMIT_SIZE / 2)] as const,
  ])("%s", (_name, input) => {
    expect(seconds(input)).toBeLessThan(LIMIT_MS);
  });

  test("one line mode takes a short time too", () => {
    expect(seconds("@a ".repeat(LIMIT_SIZE / 3), "inline")).toBeLessThan(
      LIMIT_MS,
    );
  });
});

describe("preparePostText: the time for the worst texts far over the limit", () => {
  test.each(worst(LARGE_SIZE))("%s", (_name, input) => {
    expect(seconds(input)).toBeLessThan(LIMIT_MS);
  });
});
