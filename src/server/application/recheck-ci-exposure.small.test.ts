import { describe, expect, test } from "bun:test";

import type { CiCheckOutcome } from "@/server/application/check-ci-exposure";
import type { CiRepositoryRecord } from "@/server/application/ports/ci-exposure-records";
import { createRecheckCiExposure } from "@/server/application/recheck-ci-exposure";
import { type CiFinding, ciFindingsKey } from "@/server/domain/ci-exposure";

const NOW = new Date("2026-12-05T09:00:00.000Z");

const NPM_TOKEN: CiFinding = { kind: "repository_secret", name: "NPM_TOKEN" };

// 確かめる前の行。まだ調べていない。
const BEFORE: CiRepositoryRecord = {
  repository: {
    id: "r1",
    productId: "p1",
    fullName: "acme/web",
    githubId: "R_1",
  },
  check: null,
  acceptance: null,
};

// 確かめた後の行。判断が要る。
const AFTER: CiRepositoryRecord = {
  ...BEFORE,
  check: { findings: [NPM_TOKEN], checkedAt: NOW, actionsEnabled: true },
};

type Options = {
  /** 確かめる前に読む行。undefined は、行がないこと。 */
  before?: CiRepositoryRecord | undefined;
  /** 確かめた後に読む行。undefined は、確かめる間に外されたこと。 */
  after?: CiRepositoryRecord | undefined;
  outcome?: CiCheckOutcome;
};

function setUp(options: Options = {}) {
  const before = "before" in options ? options.before : BEFORE;
  const after = "after" in options ? options.after : AFTER;
  const state = { checked: false, started: 0 };
  const calls: unknown[] = [];
  const recheck = createRecheckCiExposure({
    records: { find: () => (state.checked ? after : before) },
    checkCiExposure: async (...call) => {
      state.checked = true;
      calls.push(call);
      return options.outcome ?? { kind: "needs_decision", repositoryId: "r1" };
    },
    onMayStart: () => {
      state.started += 1;
    },
  });
  return { recheck, calls, state };
}

describe("createRecheckCiExposure", () => {
  test("returns not found for an unknown repository", async () => {
    const { recheck } = setUp({ before: undefined });

    expect(await recheck("p1", "r9")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("does not check an unknown repository", async () => {
    const { recheck, calls } = setUp({ before: undefined });

    await recheck("p1", "r9");

    expect(calls).toEqual([]);
  });

  test("checks the repository without reusing the last result", async () => {
    const { recheck, calls } = setUp();

    await recheck("p1", "r1");

    expect(calls).toEqual([
      [
        { productId: "p1", fullName: "acme/web", githubId: "R_1" },
        { reuse: false },
      ],
    ]);
  });

  test("returns the state after the check", async () => {
    const { recheck } = setUp();

    expect(await recheck("p1", "r1")).toEqual({
      ok: true,
      value: {
        state: "needs_decision",
        findings: [NPM_TOKEN],
        findingsKey: ciFindingsKey([NPM_TOKEN]),
        checkedAt: NOW,
        acceptedAt: null,
      },
    });
  });

  test("reports gh as unavailable with the kind of failure", async () => {
    const { recheck } = setUp({
      outcome: { kind: "failed", failure: "gh_timeout" },
    });

    expect(await recheck("p1", "r1")).toEqual({
      ok: false,
      reason: "unavailable",
      failure: "gh_timeout",
    });
  });

  test("returns not found for a repository removed during the check", async () => {
    const { recheck } = setUp({ after: undefined });

    expect(await recheck("p1", "r1")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("asks to start once the CI is clear", async () => {
    const { recheck, state } = setUp({ outcome: { kind: "clear" } });

    await recheck("p1", "r1");

    expect(state.started).toBe(1);
  });

  test("does not ask to start while a decision is needed", async () => {
    const { recheck, state } = setUp();

    await recheck("p1", "r1");

    expect(state.started).toBe(0);
  });
});
