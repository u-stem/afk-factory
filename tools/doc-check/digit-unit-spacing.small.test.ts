import { describe, expect, test } from "bun:test";

import { digitUnitViolations } from "./digit-unit-spacing";

// 悪い例は、数と助数詞の間に空白を置いた形である。
// このファイル自体が検査の対象に入らないよう、medium のテストが除いている。

describe("digitUnitViolations", () => {
  test("accepts a number written tight to its counter", () => {
    expect(digitUnitViolations("直近2回の実行が失敗した。")).toEqual([]);
  });

  test("reports a space between a number and its counter", () => {
    expect(digitUnitViolations("実行が2 回失敗した。")).toEqual([
      { line: 1, column: 4, text: "2 回" },
    ]);
  });

  test("reports a space on both sides of a number as one place", () => {
    expect(digitUnitViolations("実行が 2 回失敗した。")).toEqual([
      { line: 1, column: 3, text: "が 2 回" },
    ]);
  });

  test("reports a space before a number that is tight to its counter", () => {
    expect(digitUnitViolations("指摘 3件を渡した。")).toEqual([
      { line: 1, column: 2, text: "摘 3件" },
    ]);
  });

  test("reports a number with a thousands separator", () => {
    expect(digitUnitViolations("上限は1,000 件である。")).toEqual([
      { line: 1, column: 4, text: "1,000 件" },
    ]);
  });

  test("reports a number with a decimal point", () => {
    expect(digitUnitViolations("0.5 米ドルを使う。")).toEqual([
      { line: 1, column: 1, text: "0.5 米ドル" },
    ]);
  });

  test("reports an interpolated number", () => {
    expect(digitUnitViolations("`${count} 件`")).toEqual([
      { line: 1, column: 2, text: "${count} 件" },
    ]);
  });

  test("reports an interpolated number of JSX", () => {
    expect(digitUnitViolations("新しい {LIMIT} 件まで")).toEqual([
      { line: 1, column: 3, text: "い {LIMIT} 件" },
    ]);
  });

  test("accepts the error type of a JSDoc throws tag", () => {
    expect(digitUnitViolations(" * @throws {CliError} 回がないとき")).toEqual(
      [],
    );
  });

  test("accepts an interpolated number tight to its counter", () => {
    expect(digitUnitViolations("`${count}件`")).toEqual([]);
  });

  test("numbers lines from 1", () => {
    expect(digitUnitViolations("短い\n\n3 日")).toEqual([
      { line: 3, column: 1, text: "3 日" },
    ]);
  });

  test("reports a counter of several characters", () => {
    expect(digitUnitViolations("12 時間")).toEqual([
      { line: 1, column: 1, text: "12 時間" },
    ]);
  });

  test("reports a space between two numbers with counters", () => {
    expect(digitUnitViolations("1時間 30分")).toEqual([
      { line: 1, column: 3, text: "間 30分" },
    ]);
  });

  test("accepts the number of a numbered list", () => {
    expect(digitUnitViolations("2. タスクを中止にする。")).toEqual([]);
  });

  test("accepts a space before a date", () => {
    expect(digitUnitViolations("期限が 12月7日 に切れる。")).toEqual([]);
  });

  test("reports a space between the number of a date and its counter", () => {
    expect(digitUnitViolations("期限は12 月7日に切れる。")).toEqual([
      { line: 1, column: 4, text: "12 月" },
    ]);
  });

  test("accepts a number that is a value, followed by a particle", () => {
    expect(digitUnitViolations("終了コード 1 で止まる。")).toEqual([]);
  });

  test("accepts a number followed by a word that is not a counter", () => {
    expect(digitUnitViolations("8 以外の値")).toEqual([]);
  });

  test("accepts a letter before a number and a counter", () => {
    expect(digitUnitViolations("ほか N 件")).toEqual([]);
  });

  test("accepts a space between a Latin word and a number", () => {
    expect(digitUnitViolations("PR 3件")).toEqual([]);
  });

  test("accepts a number and a Latin word", () => {
    expect(digitUnitViolations("3 days")).toEqual([]);
  });

  test("reports a space between a number and 万", () => {
    expect(digitUnitViolations("商品は8 万件ある。")).toEqual([
      { line: 1, column: 4, text: "8 万" },
    ]);
  });

  test("accepts 万 tight to the number and the counter", () => {
    expect(digitUnitViolations("商品は8万件ある。")).toEqual([]);
  });

  test("reports a space between a number and ポイント", () => {
    expect(digitUnitViolations("25 ポイント上がる。")).toEqual([
      { line: 1, column: 1, text: "25 ポイント" },
    ]);
  });

  test("reports a space between a number and 進", () => {
    expect(digitUnitViolations("16 進で書く。")).toEqual([
      { line: 1, column: 1, text: "16 進" },
    ]);
  });

  test("reports a space between a number and 時", () => {
    expect(digitUnitViolations("0 時に切り替わる。")).toEqual([
      { line: 1, column: 1, text: "0 時" },
    ]);
  });

  test.each([["1 通知"], ["1 列挙"], ["0 時点"], ["2 進行"], ["3 位置"]])(
    "accepts %s, a word that only starts with a counter",
    (text) => {
      expect(digitUnitViolations(text)).toEqual([]);
    },
  );
});
