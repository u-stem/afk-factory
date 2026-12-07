import { describe, expect, test } from "bun:test";

import {
  createDiscardInterruptedDrafts,
  interruptDraft,
} from "@/server/application/interrupt-draft";
import type { PreparationChange } from "@/server/application/ports/preparation-records";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";

const NOW = new Date("2026-12-07T09:00:00.000Z");
const WEB = { githubId: "R_1", fullName: "acme/web" };
const USED = { sessionId: "s1", costUsd: 0.3, activeMs: 900 };

function attempt(
  id: string,
  overrides: Partial<Preparation> = {},
): Preparation {
  return {
    ...newAttempt({
      id,
      repository: WEB,
      trigger: "human",
      baseSha: "a".repeat(40),
      now: NOW,
    }),
    ...overrides,
  };
}

// `written` は、保存先の書き換えが成り立つか(試みがまだ案作りの状態か)。
function setUp(rows: Preparation[], written = true) {
  const updates: [string, string, PreparationChange][] = [];
  const added: Preparation[] = [];
  const deps = {
    preparations: {
      list: () => [...rows, ...added],
      add: (row: Preparation) => {
        added.push(row);
      },
      update: (
        id: string,
        from: Preparation["state"],
        change: PreparationChange,
      ) => {
        updates.push([id, from, change]);
        return written;
      },
    },
    clock: { now: () => NOW },
    ids: { generate: () => "next" },
  };
  return { deps, updates, added };
}

describe("interruptDraft", () => {
  test("discards the attempt with what it used", () => {
    const interrupted = attempt("p1");
    const { deps, updates } = setUp([interrupted]);

    interruptDraft(deps, interrupted, USED, "the usage limit was reached");

    expect(updates).toEqual([
      [
        "p1",
        "drafting",
        {
          state: "discarded",
          failureDetail: "the usage limit was reached",
          ...USED,
          finishedAt: NOW,
          updatedAt: NOW,
        },
      ],
    ]);
  });

  test("queues a new attempt with the same trigger", () => {
    const interrupted = attempt("p1");
    const { deps, added } = setUp([interrupted]);

    interruptDraft(deps, interrupted, USED, "the server stopped");

    expect(added).toEqual([
      newAttempt({
        id: "next",
        repository: WEB,
        trigger: "human",
        baseSha: null,
        now: NOW,
      }),
    ]);
  });

  test("does not queue a new attempt when another operation wrote first", () => {
    const interrupted = attempt("p1");
    const { deps, added } = setUp([interrupted], false);

    interruptDraft(deps, interrupted, USED, "the server stopped");

    expect(added).toEqual([]);
  });

  test("fails the attempt after too many restarts", () => {
    const interrupted = attempt("p4");
    const { deps, updates } = setUp([
      attempt("p1", { state: "discarded" }),
      attempt("p2", { state: "discarded" }),
      attempt("p3", { state: "discarded" }),
      interrupted,
    ]);

    interruptDraft(deps, interrupted, USED, "the server stopped");

    expect(updates).toEqual([
      [
        "p4",
        "drafting",
        {
          state: "failed",
          failureKind: "interrupted",
          failureDetail: "the server stopped",
          ...USED,
          finishedAt: NOW,
          updatedAt: NOW,
        },
      ],
    ]);
  });

  test("does not queue a new attempt after too many restarts", () => {
    const interrupted = attempt("p4");
    const { deps, added } = setUp([
      attempt("p1", { state: "discarded" }),
      attempt("p2", { state: "discarded" }),
      attempt("p3", { state: "discarded" }),
      interrupted,
    ]);

    interruptDraft(deps, interrupted, USED, "the server stopped");

    expect(added).toEqual([]);
  });
});

describe("createDiscardInterruptedDrafts", () => {
  test("discards only the attempts that had started", () => {
    const { deps, updates } = setUp([
      attempt("started"),
      attempt("queued", { baseSha: null }),
      attempt("done", { state: "done" }),
    ]);

    createDiscardInterruptedDrafts(deps)();

    expect(updates.map(([id]) => id)).toEqual(["started"]);
  });

  test("discards the attempt with no usage, since the stopped server never received it", () => {
    const { deps, updates } = setUp([attempt("started")]);

    createDiscardInterruptedDrafts(deps)();

    expect(updates[0]?.[2]).toEqual({
      state: "discarded",
      failureDetail: "the server stopped",
      sessionId: null,
      costUsd: null,
      activeMs: 0,
      finishedAt: NOW,
      updatedAt: NOW,
    });
  });

  test("returns the number of attempts it discarded", () => {
    const { deps } = setUp([
      attempt("p1"),
      attempt("p2", { fullName: "acme/api", githubId: "R_2" }),
      attempt("queued", { baseSha: null }),
    ]);

    expect(createDiscardInterruptedDrafts(deps)()).toBe(2);
  });
});
