import { describe, expect, test } from "bun:test";

import {
  nextUpdateStatus,
  type UpdateObservation,
  type UpdateStatus,
} from "@/server/domain/update-status";

const AVAILABLE: UpdateObservation = {
  kind: "available",
  tag: "v0.22.0",
  blocker: null,
};

describe("nextUpdateStatus", () => {
  test.each<[string, UpdateObservation]>([
    ["current", { kind: "current" }],
    ["available", AVAILABLE],
    ["not-service", { kind: "not-service" }],
  ])("takes a %s observation as it is", (_name, observation) => {
    expect(nextUpdateStatus({ kind: "unknown" }, observation)).toEqual(
      observation,
    );
  });

  test("replaces an available release with a newer observation", () => {
    expect(nextUpdateStatus(AVAILABLE, { kind: "current" })).toEqual({
      kind: "current",
    });
  });

  test("keeps an available release when the check fails", () => {
    expect(nextUpdateStatus(AVAILABLE, "failed")).toEqual(AVAILABLE);
  });

  test.each<[string, UpdateStatus]>([
    ["checking", { kind: "checking" }],
    ["current", { kind: "current" }],
    ["unknown", { kind: "unknown" }],
    ["not-service", { kind: "not-service" }],
  ])("says unknown when the check fails after %s", (_name, previous) => {
    expect(nextUpdateStatus(previous, "failed")).toEqual({ kind: "unknown" });
  });
});
