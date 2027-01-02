import { describe, expect, setDefaultTimeout, test } from "bun:test";

import { preparePostText } from "@/server/infrastructure/markdown/post-text-preparer";

// 最悪の大きさの文で、長さの2乗の時間がかからないことを確かめる。
// 長さの2乗の実装は、この大きさで、数十秒から数分かかる。線形の実装は、数秒で終わる。
// 測るのは、経過時間ではなく、CPU を使った時間である。経過時間は、並行して流す他のテストで、数倍に延びるため。

const NAMES = { folders: [], people: [], userName: "" };

// CPU を使った時間も、混むと少し延びる。一番遅い文は、CI の4コアに8つ並べると、5秒ほどかかる。その倍を上限にする。
const LIMIT_MS = 10_000;

// 1つのテストの上限。この物差しの上限(`LIMIT_MS`)に届く前に、既定の5秒で、テストが落ちないようにする。
// ここでの一番遅いテストは、手元で2秒ほどである。遅い実行環境でも、落ちないように、ゆるく決める。
setDefaultTimeout(60_000);

// 欄の長さの上限に近い大きさ。返信は10,000文字、概要の平文は8,000文字まで。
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
    ["many images in links", "[![a](b)](c) ".repeat(size / 13)],
    ["many exclamation marks before brackets", "![a] ".repeat(size / 5)],
    ["many definitions of the label", "[must]: u\n\n".repeat(size / 11)],
    ["many table rows", "| `a | @b |\n".repeat(size / 12)],
    [
      "runs of backticks of every length",
      Array.from(
        { length: Math.floor(Math.sqrt(size / 2)) },
        (_, index) => `${"`".repeat(index + 1)}@a`,
      ).join(" "),
    ],
  ];
}

function cpuMilliseconds(
  input: string,
  mode: "block" | "inline" = "block",
): number {
  const start = process.cpuUsage();
  preparePostText(input, NAMES, mode);
  const { user, system } = process.cpuUsage(start);
  return (user + system) / 1000;
}

describe("preparePostText: the time for the worst texts at the limit", () => {
  test.each([
    ...worst(LIMIT_SIZE),
    ["many marks of emphasis", "*_".repeat(LIMIT_SIZE / 2)] as const,
    // 強調の記号が、名前の前に、深く入れ子になる文。強調の解決が、長さの2乗になりやすい。
    ["a name after many stars", "*@a".repeat(LIMIT_SIZE / 3)] as const,
    [
      "names inside nested emphasis",
      "**_*@a*_** ".repeat(LIMIT_SIZE / 11),
    ] as const,
  ])("%s", (_name, input) => {
    expect(cpuMilliseconds(input)).toBeLessThan(LIMIT_MS);
  });

  test("one line mode takes a short time too", () => {
    expect(
      cpuMilliseconds("@a ".repeat(LIMIT_SIZE / 3), "inline"),
    ).toBeLessThan(LIMIT_MS);
  });
});

describe("preparePostText: the time for the worst texts far over the limit", () => {
  test.each(worst(LARGE_SIZE))("%s", (_name, input) => {
    expect(cpuMilliseconds(input)).toBeLessThan(LIMIT_MS);
  });
});
