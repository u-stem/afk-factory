import { describe, expect, test } from "bun:test";

import { isLinkedByConflictResolutions } from "@/server/domain/conflict-resolution-chain";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const D = "d".repeat(40);

describe("isLinkedByConflictResolutions", () => {
  test("links a commit to itself without a record", () => {
    expect(isLinkedByConflictResolutions(A, A, [])).toBe(true);
  });

  test("links the head that one resolution pushed", () => {
    expect(
      isLinkedByConflictResolutions(A, B, [{ headSha: A, pushedSha: B }]),
    ).toBe(true);
  });

  test("links two resolutions in any order of the records", () => {
    expect(
      isLinkedByConflictResolutions(A, C, [
        { headSha: B, pushedSha: C },
        { headSha: A, pushedSha: B },
      ]),
    ).toBe(true);
  });

  test("does not link another commit without a record", () => {
    expect(isLinkedByConflictResolutions(A, B, [])).toBe(false);
  });

  test("does not link when a commit of a person is between two resolutions", () => {
    expect(
      isLinkedByConflictResolutions(A, D, [
        { headSha: A, pushedSha: B },
        { headSha: C, pushedSha: D },
      ]),
    ).toBe(false);
  });

  test("does not link when a person pushed after the resolution", () => {
    expect(
      isLinkedByConflictResolutions(A, C, [{ headSha: A, pushedSha: B }]),
    ).toBe(false);
  });

  test("does not follow a resolution backwards", () => {
    expect(
      isLinkedByConflictResolutions(B, A, [{ headSha: A, pushedSha: B }]),
    ).toBe(false);
  });

  test("does not link when the same head leads to two commits", () => {
    expect(
      isLinkedByConflictResolutions(A, B, [
        { headSha: A, pushedSha: B },
        { headSha: A, pushedSha: C },
      ]),
    ).toBe(false);
  });

  test("links when the same resolution is recorded twice", () => {
    expect(
      isLinkedByConflictResolutions(A, B, [
        { headSha: A, pushedSha: B },
        { headSha: A, pushedSha: B },
      ]),
    ).toBe(true);
  });

  test("ends without a link when the records go around", () => {
    expect(
      isLinkedByConflictResolutions(A, C, [
        { headSha: A, pushedSha: B },
        { headSha: B, pushedSha: A },
      ]),
    ).toBe(false);
  });
});
