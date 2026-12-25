import { describe, expect, test } from "bun:test";

import { NPM_FAILURE_JUDGES } from "@/server/infrastructure/npm/npm-returned-failures";

describe("the failures of the npm registry", () => {
  test.each([
    ["network", "npm_network"],
    ["timeout", "npm_timeout"],
    ["status", "npm_status"],
    ["too_large", "npm_too_large"],
    ["unreadable", "npm_unreadable"],
    ["invalid_name", undefined],
  ] as const)("reads %s as %s", (reason, kind) => {
    const answer = { kind: "unknown", reason } as const;
    const { signal } = new AbortController();

    expect([
      NPM_FAILURE_JUDGES.lookup(answer, ["zod", "4.0.0", signal]),
      NPM_FAILURE_JUDGES.readRecord(answer, ["zod", ["4.0.0"], signal]),
    ]).toEqual([kind, kind]);
  });

  test("does not count a package that is not there", () => {
    const { signal } = new AbortController();

    expect(
      NPM_FAILURE_JUDGES.lookup({ kind: "missing" }, ["zod", "4.0.0", signal]),
    ).toBeUndefined();
  });

  test("does not count a read that the caller stopped", () => {
    const answer = { kind: "unknown", reason: "network" } as const;

    expect(
      NPM_FAILURE_JUDGES.lookup(answer, ["zod", "4.0.0", AbortSignal.abort()]),
    ).toBeUndefined();
  });
});
