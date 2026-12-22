import { describe, expect, test } from "bun:test";

import { diffShapes, shapeOf } from "./shape";

const diff = (real: unknown, fake: unknown) =>
  diffShapes(shapeOf([real]), shapeOf([fake]));

const SAME = {
  types: [],
  onlyFake: [],
  onlyReal: [],
  nullability: [],
  unseen: [],
};

describe("diffShapes", () => {
  test("finds nothing when only the values differ", () => {
    expect(diff({ a: [{ b: "x" }] }, { a: [{ b: "y" }] })).toEqual(SAME);
  });

  test("finds a key whose type differs", () => {
    expect(diff({ a: 1 }, { a: "1" }).types).toEqual([
      "$.a real=number fake=string",
    ]);
  });

  test("finds the keys that only one side has", () => {
    const found = diff({ a: { b: 1 } }, { a: { c: 1 } });

    expect([found.onlyReal, found.onlyFake]).toEqual([["$.a.b"], ["$.a.c"]]);
  });

  test("tells a null apart from a type that differs", () => {
    expect(diff({ a: null }, { a: "x" }).nullability).toEqual([
      "$.a real=null fake=string",
    ]);
  });

  test("does not report the keys under a null", () => {
    expect(diff({ a: null }, { a: { b: 1 } }).onlyFake).toEqual([]);
  });

  test("does not compare the elements of a list that is empty on one side", () => {
    expect(diff({ a: [] }, { a: [{ b: 1 }] }).unseen).toEqual(["$.a[]"]);
  });

  test("compares the members of a union by their type names", () => {
    const real = [
      { __typename: "A", a: 1 },
      { __typename: "B", b: 1 },
    ];
    const fake = [{ __typename: "A", a: 1 }];

    expect(diff(real, fake).onlyReal).toEqual([]);
  });

  test("takes the aliases of a query as one key", () => {
    expect(diff({ c0: 1, c1: 2 }, { c0: 1 })).toEqual(SAME);
  });
});
