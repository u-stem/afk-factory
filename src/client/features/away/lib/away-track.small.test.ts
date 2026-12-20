import { describe, expect, test } from "bun:test";

import {
  type AwayTrack,
  effectiveAwayOf,
  NO_TRACK,
  settleTrack,
} from "@/client/features/away/lib/away-track";
import type { AwayView } from "@/shared/api-types";

function viewOf(id: string, progress = 0): AwayView {
  return {
    id,
    startedAt: "2026-12-20T09:00:00.000Z",
    turnsOffAutoRun: true,
    counts: { turns: 0, progress },
  };
}

const A = viewOf("a");
const B = viewOf("b");

describe("effectiveAwayOf", () => {
  test("is what the loader read when the person did nothing", () => {
    expect(effectiveAwayOf(A, NO_TRACK)).toBe(A);
  });

  test("is nothing when the loader read nothing and the person did nothing", () => {
    expect(effectiveAwayOf(null, NO_TRACK)).toBeNull();
  });

  test("is the answer of the start while the loader still reads the old nothing", () => {
    expect(effectiveAwayOf(null, { started: A, endedId: null })).toBe(A);
  });

  test("is the newer value of the loader once it has caught up with the start", () => {
    const newer = viewOf("a", 3);
    expect(effectiveAwayOf(newer, { started: A, endedId: null })).toBe(newer);
  });

  test("is the away that another tab began after the start, not the start", () => {
    expect(effectiveAwayOf(B, { started: A, endedId: null })).toBe(B);
  });

  test("is nothing when the loader still reads the away that this tab ended", () => {
    expect(effectiveAwayOf(A, { started: null, endedId: "a" })).toBeNull();
  });

  test("is nothing when the person ended the away that the loader has not read yet", () => {
    expect(effectiveAwayOf(null, { started: A, endedId: "a" })).toBeNull();
  });

  test("is the next away that another tab began after this tab ended one", () => {
    expect(effectiveAwayOf(B, { started: null, endedId: "a" })).toBe(B);
  });

  test("is the away that this tab began after it ended another, while the loader reads the old one", () => {
    expect(effectiveAwayOf(A, { started: B, endedId: "a" })).toBe(B);
  });
});

describe("settleTrack", () => {
  test("keeps the same value when the loader has not caught up with the start", () => {
    const track: AwayTrack = { started: A, endedId: null };
    expect(settleTrack(null, track)).toBe(track);
  });

  test("drops the start once the loader reads an away", () => {
    expect(settleTrack(A, { started: A, endedId: null })).toEqual(NO_TRACK);
  });

  test("drops the start when the loader reads another away", () => {
    expect(settleTrack(B, { started: A, endedId: null })).toEqual(NO_TRACK);
  });

  test("keeps the id of the ended away so that a late old value stays masked", () => {
    expect(settleTrack(null, { started: null, endedId: "a" })).toEqual({
      started: null,
      endedId: "a",
    });
  });

  test("keeps the id of the ended away when the loader reads another away", () => {
    expect(settleTrack(B, { started: A, endedId: "a" })).toEqual({
      started: null,
      endedId: "a",
    });
  });

  test("does not drop the start of an away that the loader reads as ended by this tab", () => {
    const track: AwayTrack = { started: B, endedId: "a" };
    expect(settleTrack(A, track)).toBe(track);
  });
});
