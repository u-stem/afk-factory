import { expect, test } from "bun:test";

import { arrivesBySwipe, expectSwipeTo } from "@/client/lib/swipe-arrival";

test("the tab that a swipe heads for arrives by a swipe", () => {
  expectSwipeTo("/items/1/runs");

  expect(arrivesBySwipe("/items/1/runs")).toBe(true);
});

test("the same tab does not arrive by a swipe the next time", () => {
  expectSwipeTo("/items/1/runs");
  arrivesBySwipe("/items/1/runs");

  expect(arrivesBySwipe("/items/1/runs")).toBe(false);
});

test("another screen does not arrive by a swipe, and ends the expectation", () => {
  expectSwipeTo("/items/1/runs");

  expect([arrivesBySwipe("/"), arrivesBySwipe("/items/1/runs")]).toEqual([
    false,
    false,
  ]);
});

test("a swipe that could not arrive is forgotten", () => {
  const forget = expectSwipeTo("/items/1/runs");

  forget();

  expect(arrivesBySwipe("/items/1/runs")).toBe(false);
});
