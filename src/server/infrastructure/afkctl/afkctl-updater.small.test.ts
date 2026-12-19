import { describe, expect, test } from "bun:test";

import { parseUpdateReport } from "@/server/infrastructure/afkctl/afkctl-updater";

const COMMIT = "ab".repeat(20);

function report(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    format: 1,
    service: { port: 23500 },
    head: { tag: "v0.21.0", commit: COMMIT },
    latest: { tag: "v0.22.0", commit: COMMIT },
    update: true,
    blocker: null,
    ...overrides,
  });
}

describe("parseUpdateReport", () => {
  test("reads a new release that can be installed", () => {
    expect(parseUpdateReport(report())).toEqual({
      kind: "available",
      tag: "v0.22.0",
      blocker: null,
    });
  });

  test.each(["dirty", "diverged"])(
    "reads a new release blocked by %s",
    (blocker) => {
      expect(parseUpdateReport(report({ blocker }))).toEqual({
        kind: "available",
        tag: "v0.22.0",
        blocker,
      });
    },
  );

  test("reads a checkout that is current", () => {
    expect(parseUpdateReport(report({ update: false }))).toEqual({
      kind: "current",
      head: { tag: "v0.21.0", commit: COMMIT },
    });
  });

  test("reads a server that is not the service without looking at the rest", () => {
    expect(
      parseUpdateReport(
        report({ service: null, head: null, latest: null, update: false }),
      ),
    ).toEqual({ kind: "not-service" });
  });

  test("reads the line with its line break", () => {
    expect(parseUpdateReport(`${report({ update: false })}\n`)).toMatchObject({
      kind: "current",
    });
  });

  test.each<[string, string]>([
    ["text that is not JSON", "not json"],
    ["an empty output", ""],
    ["a report of another format", report({ format: 2 })],
    ["a report without a format", report({ format: undefined })],
    ["a blocker that is unknown", report({ blocker: "locked" })],
    [
      "a latest tag that is not a release tag",
      report({ latest: { tag: "v1.2", commit: COMMIT } }),
    ],
    ["a missing latest with an update", report({ latest: null })],
    ["no head for a current checkout", report({ update: false, head: null })],
    [
      "a blocker without an update",
      report({ update: false, blocker: "dirty" }),
    ],
    ["a port that is not an integer", report({ service: { port: 1.5 } })],
    ["an array", "[]"],
  ])("does not read %s", (_name, stdout) => {
    expect(parseUpdateReport(stdout)).toBeUndefined();
  });
});
