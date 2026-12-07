import { describe, expect, test } from "bun:test";

import { createInterruptVerifications } from "@/server/application/interrupt-verification";
import type { PreparationChange } from "@/server/application/ports/preparation-records";
import {
  newAttempt,
  type Preparation,
  type PreparationState,
} from "@/server/domain/repository-preparation";

const NOW = new Date("2026-12-07T09:00:00.000Z");
const WEB = { githubId: "R_1", fullName: "acme/web" };

function attempt(id: string, state: PreparationState): Preparation {
  return {
    ...newAttempt({
      id,
      repository: WEB,
      trigger: "auto",
      baseSha: "a".repeat(40),
      now: NOW,
    }),
    state,
    version: 2,
  };
}

function setUp(
  rows: readonly Preparation[],
  options: { readonly removeThrown?: unknown } = {},
) {
  const updates: [string, string, PreparationChange][] = [];
  const calls: string[] = [];
  const errors: string[] = [];
  const interrupt = createInterruptVerifications({
    preparations: {
      list: () => rows,
      update: (id, from, change) => {
        updates.push([id, from, change]);
        return true;
      },
    },
    git: {
      removeWorktree: async (fullName, path, branch) => {
        calls.push(`removeWorktree ${fullName} ${path} ${branch}`);
        if ("removeThrown" in options) throw options.removeThrown;
      },
    },
    gitTurn: async (task) => {
      calls.push("turn");
      return task();
    },
    folders: {
      path: (id) => `/runs/${id}`,
      remove: async (id) => {
        calls.push(`removeFolder ${id}`);
      },
    },
    clock: { now: () => NOW },
    onError: (message) => {
      errors.push(message);
    },
  });
  return { interrupt, updates, calls, errors };
}

describe("createInterruptVerifications", () => {
  test("returns a running verification to approval with the interrupted notice", () => {
    const { interrupt, updates } = setUp([attempt("p1", "verifying")]);

    interrupt();

    expect(updates).toEqual([
      [
        "p1",
        "verifying",
        {
          state: "awaiting_approval",
          version: 3,
          notice: { kind: "interrupted" },
          updatedAt: NOW,
        },
      ],
    ]);
  });

  test("leaves the queued verifications and the other states", () => {
    const { interrupt, updates } = setUp([
      attempt("p1", "verify_queued"),
      attempt("p2", "awaiting_approval"),
      attempt("p3", "in_review"),
    ]);

    interrupt();

    expect(updates).toEqual([]);
  });

  test("counts the returned verifications", () => {
    const { interrupt } = setUp([
      attempt("p1", "verifying"),
      attempt("p2", "verify_queued"),
      attempt("p3", "verifying"),
    ]);

    expect(interrupt().returned).toBe(2);
  });

  test("removes the worktree and the folder of the returned verification", async () => {
    const { interrupt, calls } = setUp([attempt("p1", "verifying")]);

    await interrupt().cleaned;

    expect(calls).toEqual([
      "turn",
      "removeWorktree acme/web /runs/prep-p1/worktree null",
      "removeFolder prep-p1",
    ]);
  });

  test("reports a worktree that cannot be removed", async () => {
    const { interrupt, errors } = setUp([attempt("p1", "verifying")], {
      removeThrown: new Error("locked"),
    });

    await interrupt().cleaned;

    expect(errors).toEqual([
      "Failed to remove the worktree of preparation p1:",
    ]);
  });
});
