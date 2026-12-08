import { describe, expect, test } from "bun:test";

import { repositoryBlocker } from "@/server/application/repository-blocker";
import type { RepositoryDenial } from "@/server/domain/repository-access";

const NOW = new Date("2026-12-07T09:00:00.000Z");
const INVALID = {
  kind: "invalid",
  issues: { items: [{ kind: "json" }], omitted: 0 },
} as const;
const PRESENT = {
  kind: "present",
  config: {
    setup: [],
    checks: [{ name: "test", run: "bun test" }],
    prTemplate: null,
    protectedPaths: [],
    workflowChanges: "hold",
  },
} as const;

describe("repositoryBlocker", () => {
  test.each<RepositoryDenial>([
    "not_found",
    "owner_outside",
    "no_push",
    "archived",
  ])("reports the last check that denied the repository (%s)", (result) => {
    expect(
      repositoryBlocker({
        check: { result, checkedAt: NOW },
        config: undefined,
      }),
    ).toEqual({ kind: "access", reason: result, checkedAt: NOW });
  });

  test("reports a config file that does not fit the shape", () => {
    expect(repositoryBlocker({ check: null, config: INVALID })).toEqual({
      kind: "invalid_config",
      issues: INVALID.issues,
    });
  });

  test("puts the denial before the config file", () => {
    expect(
      repositoryBlocker({
        check: { result: "no_push", checkedAt: NOW },
        config: INVALID,
      }),
    ).toEqual({ kind: "access", reason: "no_push", checkedAt: NOW });
  });

  test.each([
    ["nothing is known", null, undefined],
    ["the repository may be used", { result: "ok", checkedAt: NOW }, PRESENT],
    ["the config file is missing", null, { kind: "missing" }],
  ] as const)("reports nothing when %s", (_case, check, config) => {
    expect(repositoryBlocker({ check, config })).toBeNull();
  });
});
