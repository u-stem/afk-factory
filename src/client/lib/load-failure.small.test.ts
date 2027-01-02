import { describe, expect, test } from "bun:test";

import {
  failureAsValue,
  loadedFailure,
  loadedValue,
  LoadFailure,
} from "@/client/lib/load-failure";

describe("failureAsValue", () => {
  test("returns what was read", async () => {
    const load = failureAsValue((input: number) => Promise.resolve(input + 1));

    expect(await load(1)).toBe(2);
  });

  test("returns the reason as a value when the read fails", async () => {
    const reason = new Error("refused");
    const load = failureAsValue(() => Promise.reject(reason));

    expect(await load(undefined)).toEqual(new LoadFailure(reason));
  });
});

const FAILURE = new LoadFailure(new Error("refused"));

describe("loadedValue", () => {
  test.each([
    ["the value once the load is done", "success", 1, 1],
    ["nothing while the skeleton stays", "pending", 1, undefined],
    ["nothing for a failure", "success", FAILURE, undefined],
  ])("returns %s", (_, status, loaderData, expected) => {
    expect(loadedValue({ status, loaderData })).toBe(expected);
  });
});

describe("loadedFailure", () => {
  test.each([
    ["the failure once the load is done", "success", FAILURE, FAILURE],
    ["nothing while the skeleton stays", "pending", FAILURE, undefined],
    ["nothing for a value", "success", 1, undefined],
  ])("returns %s", (_, status, loaderData, expected) => {
    expect(loadedFailure({ status, loaderData })).toBe(expected);
  });
});
