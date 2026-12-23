import { describe, expect, test } from "bun:test";

import { createAssistantSessions } from "@/server/application/assistant-sessions";

function sessionsOf(callLimit = 2) {
  let count = 0;
  return createAssistantSessions({
    nextToken: () => `token-${++count}`,
    callLimit,
  });
}

describe("createAssistantSessions", () => {
  test("lets an open question use the tools", () => {
    const sessions = sessionsOf();

    expect(sessions.use(sessions.open())).toEqual({ ok: true });
  });

  test("refuses a value that it did not make", () => {
    expect(sessionsOf().use("guess")).toEqual({
      ok: false,
      reason: "unknown_session",
    });
  });

  test("refuses the value of a question that ended", () => {
    const sessions = sessionsOf();
    const token = sessions.open();
    sessions.close(token);

    expect(sessions.use(token)).toEqual({
      ok: false,
      reason: "unknown_session",
    });
  });

  test("stops at the limit of the calls", () => {
    const sessions = sessionsOf(1);
    const token = sessions.open();
    sessions.use(token);

    expect(sessions.use(token)).toEqual({ ok: false, reason: "call_limit" });
  });

  test("counts each question by itself", () => {
    const sessions = sessionsOf(1);
    sessions.use(sessions.open());

    expect(sessions.use(sessions.open())).toEqual({ ok: true });
  });

  test("tells an open question without counting", () => {
    const sessions = sessionsOf(1);
    const token = sessions.open();
    sessions.isOpen(token);

    expect([sessions.isOpen(token), sessions.use(token).ok]).toEqual([
      true,
      true,
    ]);
  });

  test("does not take a guess for an open question", () => {
    expect(sessionsOf().isOpen("guess")).toBe(false);
  });
});
