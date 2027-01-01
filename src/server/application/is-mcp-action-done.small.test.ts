import { describe, expect, test } from "bun:test";

import {
  createIsMcpActionDone,
  type RepeatableAction,
} from "@/server/application/is-mcp-action-done";
import type { PauseReason } from "@/server/domain/run";
import type { WorkItemStatus } from "@/server/domain/work-item";
import type { StatusChangeReason } from "@/server/domain/work-item-status";

type State = {
  /** undefined なら、タスクがないか消してある。 */
  readonly status?: WorkItemStatus | undefined;
  readonly pauseReason?: PauseReason | null;
  readonly resumeRequestedAt?: Date | null;
  readonly lastReason?: StatusChangeReason;
};

function done(action: RepeatableAction, state: State): boolean {
  const { status, pauseReason = null, resumeRequestedAt = null } = state;
  const isDone = createIsMcpActionDone({
    workItems: {
      findById: () => (status === undefined ? undefined : { status }),
      lastStatusChange: () =>
        state.lastReason === undefined
          ? undefined
          : {
              from: "canceled",
              to: "paused",
              entry: null,
              reason: state.lastReason,
              runId: null,
            },
    },
    runs: { listByWorkItem: () => [{ pauseReason, resumeRequestedAt }] },
  });
  return isDone(action, "item-1");
}

describe("createIsMcpActionDone", () => {
  test.each<[RepeatableAction, WorkItemStatus]>([
    ["hold", "on_hold"],
    ["release", "todo"],
    ["resume", "running"],
    ["cancel", "canceled"],
  ])("takes %s as done when the item is %s", (action, status) => {
    expect(done(action, { status })).toBe(true);
  });

  test.each<[RepeatableAction, WorkItemStatus]>([
    ["hold", "running"],
    ["release", "on_hold"],
    ["resume", "paused"],
    ["cancel", "in_review"],
  ])("does not take %s as done when the item is %s", (action, status) => {
    expect(done(action, { status })).toBe(false);
  });

  test("takes pause as done when the user paused the item", () => {
    expect(done("pause", { status: "paused", pauseReason: "user" })).toBe(true);
  });

  // ファクトリーが止めた一時停止は、ひとりでに再開しうる。止まったとは言えない。
  test("does not take pause as done when the factory paused the item", () => {
    expect(
      done("pause", { status: "paused", pauseReason: "usage_limit" }),
    ).toBe(false);
  });

  test("does not take pause as done once a resume was asked for", () => {
    expect(
      done("pause", {
        status: "paused",
        pauseReason: "user",
        resumeRequestedAt: new Date(0),
      }),
    ).toBe(false);
  });

  test("does not take pause as done for an item that is not paused", () => {
    expect(done("pause", { status: "todo", pauseReason: "user" })).toBe(false);
  });

  test("takes uncancel as done when the last change undid a cancel", () => {
    expect(
      done("uncancel", { status: "paused", lastReason: "undo_cancel" }),
    ).toBe(true);
  });

  test("does not take uncancel as done for an item that was not canceled", () => {
    expect(done("uncancel", { status: "paused", lastReason: "pause" })).toBe(
      false,
    );
  });

  test("does not take uncancel as done for an item without a history", () => {
    expect(done("uncancel", { status: "todo" })).toBe(false);
  });

  test("takes nothing as done for an item that is gone", () => {
    expect(done("hold", {})).toBe(false);
  });
});
