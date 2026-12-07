import { describe, expect, test } from "bun:test";

import {
  preparationBehind,
  repositoryBlocker,
} from "@/server/application/repository-blocker";
import type { RepositoryDenial } from "@/server/domain/repository-access";
import type {
  DraftFailureKind,
  PreparationView,
} from "@/server/domain/repository-preparation";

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

describe("preparationBehind", () => {
  const ACCESS = {
    kind: "access",
    reason: "no_push",
    checkedAt: NOW,
  } as const;
  const FAILED = (failureKind: DraftFailureKind): PreparationView => ({
    kind: "failed",
    id: "p",
    version: 1,
    failureKind,
    excluded: [],
    detail: null,
    usage: null,
  });

  test.each([
    "access_not_found",
    "access_owner_outside",
    "access_no_push",
    "access_archived",
  ] as const)("hides the failure caused by the same denial (%s)", (kind) => {
    expect(preparationBehind(ACCESS, FAILED(kind))).toBeNull();
  });

  test("hides the offer to draft while the repository cannot be used", () => {
    expect(preparationBehind(ACCESS, { kind: "no_draft" })).toBeNull();
  });

  test.each([
    ["another failure", FAILED("timed_out")],
    ["a rename", FAILED("access_renamed")],
    ["a check that could not be made", FAILED("access_unchecked")],
    ["a draft in progress", { kind: "drafting", queued: false }],
    [
      "a missing config after done",
      { kind: "config_missing", id: "p", version: 1 },
    ],
  ] as const)("keeps %s", (_case, view) => {
    expect(preparationBehind(ACCESS, view)).toEqual(view);
  });

  test("keeps everything when the config file is the blocker", () => {
    const view: PreparationView = { kind: "no_draft" };

    expect(
      preparationBehind(
        { kind: "invalid_config", issues: INVALID.issues },
        view,
      ),
    ).toEqual(view);
  });

  test("keeps everything without a blocker", () => {
    expect(preparationBehind(null, { kind: "no_draft" })).toEqual({
      kind: "no_draft",
    });
  });

  test("keeps no view as no view", () => {
    expect(preparationBehind(ACCESS, null)).toBeNull();
  });
});
