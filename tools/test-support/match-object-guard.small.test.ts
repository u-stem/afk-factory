import { describe, expect, test } from "bun:test";

// 差し替えを、ここでは呼ばない。`bunfig.toml` の登録が外れたときに、このテストを落とすためである。

const DATE = new Date(1);

function buildExpected() {
  return { createdAt: new Date(1) };
}

/** `run` が投げたエラー。投げなければ undefined。 */
function thrownBy(run: () => void): unknown {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
}

function cyclic() {
  const value: { name: string; self?: unknown } = { name: "a" };
  value.self = value;
  return value;
}

describe("toMatchObject", () => {
  test.each([
    ["Date", "Date", new Date(1)],
    ["Set", "Set", new Set(["A"])],
    ["Map", "Map", new Map([["k", 1]])],
    ["RegExp", "RegExp", /x/],
    ["Error", "Error", new Error("a")],
    ["subclass of Error", "Error", new TypeError("a")],
  ])(
    "rejects an expected value whose contents it does not compare (%s)",
    (_case, kind, value) => {
      expect(() => expect({ a: value }).toMatchObject({ a: value })).toThrow(
        `toMatchObject does not compare ${kind} contents (at value.a). ` +
          "Use toEqual, toEqual(expect.objectContaining({ ... })), " +
          "or compare that field on its own with toEqual.",
      );
    },
  );

  test.each([
    ["the expected value itself", DATE, "value"],
    ["nested object", { a: { b: DATE } }, "value.a.b"],
    ["array", { a: [1, DATE] }, "value.a[1]"],
    ["object in an array", [{ a: DATE }], "value[0].a"],
    ["return value of a function", buildExpected(), "value.createdAt"],
    ["key that is not an identifier", { "a-b": DATE }, 'value["a-b"]'],
    ["symbol key", { [Symbol("s")]: DATE }, "value[Symbol(s)]"],
  ])("tells where the value is (%s)", (_case, expected, path) => {
    expect(() => expect(expected).toMatchObject(expected)).toThrow(
      `Date contents (at ${path}).`,
    );
  });

  test("rejects the value after not", () => {
    expect(() => expect({ a: 1 }).not.toMatchObject({ a: DATE })).toThrow(
      "(at value.a)",
    );
  });

  test("rejects the value after resolves", () => {
    expect(() =>
      expect(Promise.resolve({ a: DATE })).resolves.toMatchObject({ a: DATE }),
    ).toThrow("(at value.a)");
  });

  test("rejects the value after rejects", () => {
    expect(() =>
      expect(Promise.reject({ a: DATE })).rejects.toMatchObject({ a: DATE }),
    ).toThrow("(at value.a)");
  });

  test.each([
    ["rejected value", { a: DATE }],
    ["ordinary mismatch", { a: 2 }],
  ])("points the error at the calling test (%s)", (_case, expected) => {
    const error = thrownBy(() => expect({ a: 1 }).toMatchObject(expected));

    // 組み込みの関数の行（`(unknown)`）は飛ばす。Bun が表示する行も、最初のファイルの行である。
    const firstFileFrame =
      error instanceof Error
        ? error.stack?.split("\n").find((line) => /\.ts:\d/.test(line))
        : undefined;

    expect(firstFileFrame).toContain("match-object-guard.small.test.ts");
  });

  test.each([
    ["plain values", { a: 1, b: [{ c: "x" }] }, { b: [{ c: "x" }] }],
    ["expect.any", { a: DATE }, { a: expect.any(Date) }],
    [
      "expect.objectContaining",
      { a: { b: DATE, c: 1 } },
      { a: expect.objectContaining({ b: new Date(1) }) },
    ],
    ["expect.stringMatching", { a: "xyz" }, { a: expect.stringMatching(/y/) }],
    ["bytes", { a: new Uint8Array([1]) }, { a: new Uint8Array([1]) }],
    ["null", { a: null }, { a: null }],
  ])("still accepts a partial match (%s)", (_case, received, expected) => {
    expect(received).toMatchObject(expected);
  });

  // 仕組みは `objectContaining` の中を調べない。中身を比べるのは Bun なので、比べなくなったら落とす。
  test.each([
    ["Date", new Date(1), new Date(2)],
    ["Set", new Set(["A"]), new Set(["B"])],
    ["Map", new Map([["k", 1]]), new Map([["k", 2]])],
    ["RegExp", /x/, /y/],
    ["Error message", new Error("a"), new Error("b")],
    ["Error class", new TypeError("a"), new RangeError("a")],
  ])(
    "still rejects different contents inside expect.objectContaining (%s)",
    (_case, received, expected) => {
      expect(() =>
        expect({ a: { b: received } }).toMatchObject({
          a: expect.objectContaining({ b: expected }),
        }),
      ).toThrow("expect(received).toMatchObject(expected)");
    },
  );

  test("still accepts a cyclic value", () => {
    expect(cyclic()).toMatchObject(cyclic());
  });

  test("still rejects a different value", () => {
    expect(() => expect({ a: 1 }).toMatchObject({ a: 2 })).toThrow(
      "expect(received).toMatchObject(expected)",
    );
  });

  test("still passes not for a different value", () => {
    expect({ a: 1 }).not.toMatchObject({ a: 2 });
  });
});
