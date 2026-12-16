import { describe, expect, test } from "bun:test";

import { createAgentTelemetrySessions } from "@/server/application/agent-telemetry-sessions";

// 呼ぶたびに、次の値を返す。
function tokens(): () => string {
  let count = 0;
  return () => `token-${++count}`;
}

const LAUNCH = { runId: "run-1", launchKey: "launch-a" };

describe("createAgentTelemetrySessions", () => {
  test("gives the run and the launch to the token that open returns", () => {
    const sessions = createAgentTelemetrySessions({ nextToken: tokens() });
    const token = sessions.open(LAUNCH);

    expect(sessions.use(token)).toEqual(LAUNCH);
  });

  test("gives a different token to each launch", () => {
    const sessions = createAgentTelemetrySessions({ nextToken: tokens() });

    expect(sessions.open(LAUNCH)).not.toBe(sessions.open(LAUNCH));
  });

  test("keeps the launches apart", () => {
    const sessions = createAgentTelemetrySessions({ nextToken: tokens() });
    const other = { runId: "run-2", launchKey: "launch-b" };
    sessions.open(LAUNCH);
    const token = sessions.open(other);

    expect(sessions.use(token)).toEqual(other);
  });

  test("accepts the same token more than once", () => {
    const sessions = createAgentTelemetrySessions({ nextToken: tokens() });
    const token = sessions.open(LAUNCH);
    sessions.use(token);

    expect(sessions.use(token)).toEqual(LAUNCH);
  });

  test("rejects a token that was never opened", () => {
    const sessions = createAgentTelemetrySessions({ nextToken: tokens() });

    expect(sessions.use("guess")).toBeNull();
  });

  test("rejects a token after it was closed", () => {
    const sessions = createAgentTelemetrySessions({ nextToken: tokens() });
    const token = sessions.open(LAUNCH);
    sessions.close(token);

    expect(sessions.use(token)).toBeNull();
  });

  test("keeps the other tokens when one is closed", () => {
    const sessions = createAgentTelemetrySessions({ nextToken: tokens() });
    const first = sessions.open(LAUNCH);
    const second = sessions.open({ runId: "run-2", launchKey: "launch-b" });
    sessions.close(first);

    expect(sessions.use(second)).toEqual({
      runId: "run-2",
      launchKey: "launch-b",
    });
  });

  test("ignores closing a token it does not know", () => {
    const sessions = createAgentTelemetrySessions({ nextToken: tokens() });

    expect(() => sessions.close("unknown")).not.toThrow();
  });
});
