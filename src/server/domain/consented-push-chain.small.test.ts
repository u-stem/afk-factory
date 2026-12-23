import { describe, expect, test } from "bun:test";

import { isLinkedByPushes } from "@/server/domain/consented-push-chain";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const D = "d".repeat(40);

describe("isLinkedByPushes", () => {
  test("links a commit to itself without a record", () => {
    expect(isLinkedByPushes(A, A, [])).toBe(true);
  });

  test("links the head that one resolution pushed", () => {
    expect(isLinkedByPushes(A, B, [{ headSha: A, pushedSha: B }])).toBe(true);
  });

  test("links two resolutions in any order of the records", () => {
    expect(
      isLinkedByPushes(A, C, [
        { headSha: B, pushedSha: C },
        { headSha: A, pushedSha: B },
      ]),
    ).toBe(true);
  });

  test("does not link another commit without a record", () => {
    expect(isLinkedByPushes(A, B, [])).toBe(false);
  });

  test("does not link when a commit of a person is between two resolutions", () => {
    expect(
      isLinkedByPushes(A, D, [
        { headSha: A, pushedSha: B },
        { headSha: C, pushedSha: D },
      ]),
    ).toBe(false);
  });

  test("does not link when a person pushed after the resolution", () => {
    expect(isLinkedByPushes(A, C, [{ headSha: A, pushedSha: B }])).toBe(false);
  });

  test("does not follow a resolution backwards", () => {
    expect(isLinkedByPushes(B, A, [{ headSha: A, pushedSha: B }])).toBe(false);
  });

  test("does not link when the same head leads to two commits", () => {
    expect(
      isLinkedByPushes(A, B, [
        { headSha: A, pushedSha: B },
        { headSha: A, pushedSha: C },
      ]),
    ).toBe(false);
  });

  test("links when the same resolution is recorded twice", () => {
    expect(
      isLinkedByPushes(A, B, [
        { headSha: A, pushedSha: B },
        { headSha: A, pushedSha: B },
      ]),
    ).toBe(true);
  });

  test("ends without a link when the records go around", () => {
    expect(
      isLinkedByPushes(A, C, [
        { headSha: A, pushedSha: B },
        { headSha: B, pushedSha: A },
      ]),
    ).toBe(false);
  });
});
