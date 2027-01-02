import { describe, expect, test } from "bun:test";

import { beganOnCodex } from "@/server/application/session-choice";
import type { PreviousLaunch } from "@/server/domain/run-launch";

const launchOn = (
  requestedModel: PreviousLaunch["requestedModel"],
): PreviousLaunch => ({ toolSet: "read", requestedModel });

describe("beganOnCodex", () => {
  const began = (
    launch: PreviousLaunch | undefined,
    sessionId: string | null = "session-1",
  ) =>
    beganOnCodex(
      { findLastOfSession: () => launch },
      { runId: "run-1", sessionId },
    );

  test.each([
    ["a model of codex", launchOn("gpt-6-luna"), true],
    ["a model of claude", launchOn("opus"), false],
    ["no chosen model", launchOn(null), false],
    ["no record", undefined, false],
  ])("answers for a session with %s", (_case, launch, expected) => {
    expect(began(launch)).toBe(expected);
  });

  test("is false before a session begins", () => {
    expect(began(launchOn("gpt-6-luna"), null)).toBe(false);
  });
});
