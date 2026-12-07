import { describe, expect, test } from "bun:test";

import { type SafeText, toSafe } from "@/cli/lib/safe";

// 受け取る側が、洗った文字列だけを求める関数の見本。
function show(text: SafeText): string {
  return text;
}

// 型を問わずに、洗った結果だけを見る。
function wash(value: unknown): unknown {
  return toSafe(value);
}

describe("toSafe", () => {
  test("removes escape sequences from a string", () => {
    expect(wash("a\u001b[2Jb")).toBe("a[2Jb");
  });

  test("washes the strings nested in objects and arrays", () => {
    const washed = wash({
      items: [
        { title: "x\u009by", tags: [`${String.fromCodePoint(0x202e)}a`] },
      ],
    });

    expect(washed).toEqual({ items: [{ title: "xy", tags: ["a"] }] });
  });

  test("washes the keys of an object", () => {
    expect(wash({ "k\u001b[2J": 1 })).toEqual({ "k[2J": 1 });
  });

  test("keeps the newlines and tabs of a multi-line text", () => {
    expect(wash("a\n\tb")).toBe("a\n\tb");
  });

  test("leaves the numbers, booleans and nulls", () => {
    expect(wash({ n: 1.5, b: false, z: null })).toEqual({
      n: 1.5,
      b: false,
      z: null,
    });
  });

  test("does not change the value it was given", () => {
    const original = { title: "a\u001bb" };

    wash(original);

    expect(original.title).toBe("a\u001bb");
  });

  test("gives a text that a function asking for a washed text accepts", () => {
    const input: string = "a\u001bb";

    expect(show(toSafe(input))).toBe("ab");
  });

  test("keeps a key named like a prototype key as an own key", () => {
    const washed = wash(JSON.parse('{"__proto__": {"x": 1}}'));

    expect(Object.keys(Object(washed))).toEqual(["__proto__"]);
  });
});

describe("a text that is not washed", () => {
  test("is not accepted where a washed text is asked for", () => {
    const raw: string = "a\u001bb";

    // @ts-expect-error -- 洗っていない文字列は、洗った文字列を求める関数に渡せない。
    expect(show(raw)).toBe(raw);
  });
});
