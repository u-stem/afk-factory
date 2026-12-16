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

  test("takes events up to the limit", () => {
    const sessions = createAgentTelemetrySessions({ nextToken: tokens() });
    const token = sessions.open(LAUNCH);

    expect([
      sessions.receive(token, 3, 5),
      sessions.receive(token, 2, 5),
    ]).toEqual([true, true]);
  });

  test("closes the token when the events pass the limit", () => {
    const sessions = createAgentTelemetrySessions({ nextToken: tokens() });
    const token = sessions.open(LAUNCH);
    sessions.receive(token, 3, 5);

    expect([sessions.receive(token, 3, 5), sessions.use(token)]).toEqual([
      false,
      null,
    ]);
  });

  test("does not count the events of another launch", () => {
    const sessions = createAgentTelemetrySessions({ nextToken: tokens() });
    const first = sessions.open(LAUNCH);
    const second = sessions.open({ runId: "run-2", launchKey: "launch-b" });
    sessions.receive(first, 5, 5);

    expect(sessions.receive(second, 5, 5)).toBe(true);
  });

  test("refuses events of a token it does not know", () => {
    const sessions = createAgentTelemetrySessions({ nextToken: tokens() });

    expect(sessions.receive("guess", 1, 5)).toBe(false);
  });

  test("does not count a use of the token as events", () => {
    const sessions = createAgentTelemetrySessions({ nextToken: tokens() });
    const token = sessions.open(LAUNCH);
    sessions.use(token);
    sessions.use(token);

    expect(sessions.receive(token, 5, 5)).toBe(true);
  });

  test("admits requests up to the limit", () => {
    const sessions = createAgentTelemetrySessions({ nextToken: tokens() });
    const token = sessions.open(LAUNCH);

    expect([sessions.admit(token, 2), sessions.admit(token, 2)]).toEqual([
      true,
      true,
    ]);
  });

  test("closes the token when the requests pass the limit", () => {
    const sessions = createAgentTelemetrySessions({ nextToken: tokens() });
    const token = sessions.open(LAUNCH);
    sessions.admit(token, 2);
    sessions.admit(token, 2);

    expect([sessions.admit(token, 2), sessions.use(token)]).toEqual([
      false,
      null,
    ]);
  });

  test("does not count the requests of another launch", () => {
    const sessions = createAgentTelemetrySessions({ nextToken: tokens() });
    const first = sessions.open(LAUNCH);
    const second = sessions.open({ runId: "run-2", launchKey: "launch-b" });
    sessions.admit(first, 1);

    expect(sessions.admit(second, 1)).toBe(true);
  });

  test("refuses a request of a token it does not know", () => {
    const sessions = createAgentTelemetrySessions({ nextToken: tokens() });

    expect(sessions.admit("guess", 5)).toBe(false);
  });

  test("keeps the requests and the events apart", () => {
    const sessions = createAgentTelemetrySessions({ nextToken: tokens() });
    const token = sessions.open(LAUNCH);
    sessions.receive(token, 5, 5);
    sessions.admit(token, 1);

    expect([sessions.receive(token, 0, 5), sessions.admit(token, 1)]).toEqual([
      true,
      false,
    ]);
  });
});
