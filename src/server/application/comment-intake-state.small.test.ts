import { describe, expect, test } from "bun:test";

import { marksOf } from "@/server/application/change-request-marks.test-support";
import { commentIntakeOf } from "@/server/application/comment-intake-state";
import {
  AUTO_CONFLICT_ENTRY_BODY,
  type ChangeRequest,
  CONFLICT_ENTRY_BODY,
} from "@/server/domain/change-request";
import { AUTOMATED_REVISION_LIMIT } from "@/server/domain/comment-intake";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";

const NOW = new Date("2026-12-10T09:00:00.000Z");

function started(
  id: string,
  kind: "conflict" | "auto_conflict",
): ChangeRequest {
  return {
    id,
    workItemId: "item-1",
    originRunId: "run-1",
    entries: [
      {
        id: `entry-of-${id}`,
        kind,
        github: null,
        body:
          kind === "auto_conflict"
            ? AUTO_CONFLICT_ENTRY_BODY
            : CONFLICT_ENTRY_BODY,
        reply: null,
      },
    ],
    requestedAt: NOW,
    runId: `run-of-${id}`,
    withdrawnAt: null,
  };
}

function stateOf(
  requests: readonly ChangeRequest[],
  startingRunId?: string,
  automatedRevisionLimit = AUTOMATED_REVISION_LIMIT,
) {
  return commentIntakeOf(
    {
      changeRequests: {
        listMarksByPullRequest: (_id, originRunId) =>
          marksOf(requests, originRunId),
      },
      settings: {
        get: () => ({ ...DEFAULT_FACTORY_SETTINGS, automatedRevisionLimit }),
      },
    },
    "item-1",
    "run-1",
    null,
    startingRunId,
  );
}

describe("commentIntakeOf with the requests that the factory queued by itself", () => {
  test("counts them in the streak, so the limit pauses the intake", () => {
    const requests = Array.from({ length: AUTOMATED_REVISION_LIMIT }, (_, i) =>
      started(`auto-${i}`, "auto_conflict"),
    );

    expect(stateOf(requests)).toBe("paused_limit");
  });

  test.each([
    [AUTOMATED_REVISION_LIMIT, "paused_limit"],
    [AUTOMATED_REVISION_LIMIT + 1, "active"],
  ])("follows the limit of %s in the settings", (limit, state) => {
    const requests = Array.from({ length: AUTOMATED_REVISION_LIMIT }, (_, i) =>
      started(`auto-${i}`, "auto_conflict"),
    );

    expect<unknown>(stateOf(requests, undefined, limit)).toBe(state);
  });

  test("does not pause below the limit", () => {
    const requests = Array.from(
      { length: AUTOMATED_REVISION_LIMIT - 1 },
      (_, i) => started(`auto-${i}`, "auto_conflict"),
    );

    expect(stateOf(requests)).toBe("active");
  });

  test("starts the count again after a request that a human asked for", () => {
    const requests = [
      started("auto-2", "auto_conflict"),
      started("human", "conflict"),
      started("auto-1", "auto_conflict"),
      started("auto-0", "auto_conflict"),
    ];

    expect(stateOf(requests)).toBe("active");
  });

  describe("just before a run starts", () => {
    const EARLIER = Array.from({ length: AUTOMATED_REVISION_LIMIT }, (_, i) =>
      started(`auto-${i}`, "auto_conflict"),
    );

    test("does not count the request of the run", () => {
      expect(stateOf(EARLIER, "run-of-auto-0")).toBe("active");
    });

    test("pauses when the requests before it reached the limit", () => {
      const requests = [started("now", "auto_conflict"), ...EARLIER];

      expect(stateOf(requests, "run-of-now")).toBe("paused_limit");
    });

    test("starts the count again for a request that a human asked for", () => {
      const requests = [started("now", "conflict"), ...EARLIER];

      expect(stateOf(requests, "run-of-now")).toBe("active");
    });
  });
});
