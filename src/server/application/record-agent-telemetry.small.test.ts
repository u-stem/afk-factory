import { describe, expect, test } from "bun:test";

import { createAgentTelemetrySessions } from "@/server/application/agent-telemetry-sessions";
import type { AgentApiCallRepository } from "@/server/application/ports/agent-api-call-repository";
import { createRecordAgentTelemetry } from "@/server/application/record-agent-telemetry";
import {
  AGENT_TELEMETRY_EVENTS_PER_LAUNCH,
  AGENT_TELEMETRY_REQUESTS_PER_LAUNCH,
  type AgentApiCall,
  type AgentTelemetryEvent,
} from "@/server/domain/agent-telemetry";

const NOW = new Date("2026-12-16T01:00:00.000Z");
const EVENT_AT = Date.UTC(2026, 11, 16, 0, 59, 58);

type Added = {
  readonly runId: string;
  readonly launchKey: string;
  readonly records: readonly AgentApiCall[];
};

function setUp(options: { failing?: boolean } = {}) {
  const added: Added[] = [];
  const calls: Pick<AgentApiCallRepository, "addAll"> = {
    addAll: (runId, launchKey, records) => {
      if (options.failing === true) throw new Error("database is locked");
      added.push({ runId, launchKey, records });
    },
  };
  const sessions = createAgentTelemetrySessions({ nextToken: () => "token-1" });
  const token = sessions.open({ runId: "run-1", launchKey: "launch-a" });
  const telemetry = createRecordAgentTelemetry({
    sessions,
    calls,
    clock: { now: () => NOW },
  });
  return { added, telemetry, sessions, token };
}

function request(sequence: number): AgentTelemetryEvent {
  return {
    name: "api_request",
    attributes: {
      "event.timestamp": EVENT_AT,
      "event.sequence": sequence,
      model: "claude-opus-4-8",
      input_tokens: 10,
    },
  };
}

const NOISE: AgentTelemetryEvent = {
  name: "user_prompt",
  attributes: { "event.sequence": 1 },
};

describe("authorize", () => {
  test("accepts the token of an open launch", () => {
    const { telemetry, token } = setUp();

    expect(telemetry.authorize(token)).toBe(true);
  });

  test("refuses a token that was never opened", () => {
    const { telemetry } = setUp();

    expect(telemetry.authorize("guess")).toBe(false);
  });

  test("refuses a token after it was closed", () => {
    const { telemetry, sessions, token } = setUp();
    sessions.close(token);

    expect(telemetry.authorize(token)).toBe(false);
  });

  test("does not count against the budget of events", () => {
    const { telemetry, token } = setUp();
    for (let index = 0; index < 100; index += 1) telemetry.authorize(token);

    expect(
      telemetry.record({
        token,
        events: Array.from(
          { length: AGENT_TELEMETRY_EVENTS_PER_LAUNCH },
          (_, index) => request(index),
        ),
      }),
    ).toEqual({ ok: true, kept: AGENT_TELEMETRY_EVENTS_PER_LAUNCH });
  });
});

describe("record", () => {
  test("stores the requests of the launch of the token", () => {
    const { added, telemetry, token } = setUp();

    telemetry.record({ token, events: [request(3), request(4)] });

    expect(
      added.map(({ runId, launchKey, records }) => [
        runId,
        launchKey,
        records.map((call) => call.sequence),
      ]),
    ).toEqual([["run-1", "launch-a", [3, 4]]]);
  });

  test("tells how many records it kept", () => {
    const { telemetry, token } = setUp();

    expect(
      telemetry.record({ token, events: [request(3), NOISE, request(4)] }),
    ).toEqual({
      ok: true,
      kept: 2,
    });
  });

  test("keeps only the requests and the errors", () => {
    const { added, telemetry, token } = setUp();

    telemetry.record({
      token,
      events: [
        NOISE,
        request(3),
        { name: "api_error", attributes: { "event.sequence": 4 } },
      ],
    });

    expect(added[0]?.records.map((call) => call.kind)).toEqual([
      "request",
      "error",
    ]);
  });

  test("uses the receive time when the event has no time", () => {
    const { added, telemetry, token } = setUp();

    telemetry.record({
      token,
      events: [{ name: "api_request", attributes: { "event.sequence": 0 } }],
    });

    expect(added[0]?.records[0]?.occurredAt).toBe(NOW.getTime());
  });

  test("does not call the repository when nothing is kept", () => {
    const { added, telemetry, token } = setUp();

    telemetry.record({ token, events: [NOISE] });

    expect(added).toEqual([]);
  });

  test("accepts a post with no events", () => {
    const { telemetry, token } = setUp();

    expect(telemetry.record({ token, events: [] })).toEqual({
      ok: true,
      kept: 0,
    });
  });

  test("refuses an unknown token without storing", () => {
    const { added, telemetry } = setUp();

    expect([
      telemetry.record({ token: "guess", events: [request(1)] }),
      added,
    ]).toEqual([{ ok: false, reason: "unknown_session" }, []]);
  });

  test("refuses a token that was closed after it was authorized", () => {
    const { added, telemetry, sessions, token } = setUp();
    telemetry.authorize(token);
    sessions.close(token);

    expect([telemetry.record({ token, events: [request(1)] }), added]).toEqual([
      { ok: false, reason: "unknown_session" },
      [],
    ]);
  });

  test("lets a failure of the repository out", () => {
    const { telemetry, token } = setUp({ failing: true });

    expect(() => telemetry.record({ token, events: [request(1)] })).toThrow(
      "database is locked",
    );
  });
});

describe("the budget of events of a launch", () => {
  function many(count: number, from = 0) {
    return Array.from({ length: count }, (_, index) => request(from + index));
  }

  test("takes events up to the budget", () => {
    const { telemetry, token } = setUp();

    expect(
      telemetry.record({
        token,
        events: many(AGENT_TELEMETRY_EVENTS_PER_LAUNCH),
      }),
    ).toEqual({ ok: true, kept: AGENT_TELEMETRY_EVENTS_PER_LAUNCH });
  });

  test("closes the token once the events pass the budget", () => {
    const { telemetry, token } = setUp();
    telemetry.record({
      token,
      events: many(AGENT_TELEMETRY_EVENTS_PER_LAUNCH),
    });

    telemetry.record({ token, events: [request(1)] });

    expect(telemetry.authorize(token)).toBe(false);
  });

  test("refuses the post that passes the budget and stores nothing of it", () => {
    const { added, telemetry, token } = setUp();
    telemetry.record({
      token,
      events: many(AGENT_TELEMETRY_EVENTS_PER_LAUNCH),
    });
    const stored = added.length;

    expect([
      telemetry.record({ token, events: [request(1)] }),
      added.length - stored,
    ]).toEqual([{ ok: false, reason: "unknown_session" }, 0]);
  });

  test("counts the same sequence sent again", () => {
    const { telemetry, token } = setUp();
    telemetry.record({
      token,
      events: Array.from({ length: AGENT_TELEMETRY_EVENTS_PER_LAUNCH }, () =>
        request(1),
      ),
    });

    expect(telemetry.record({ token, events: [request(1)] })).toEqual({
      ok: false,
      reason: "unknown_session",
    });
  });

  test("does not count the events that are not kept", () => {
    const { telemetry, token } = setUp();
    telemetry.record({
      token,
      events: Array.from(
        { length: AGENT_TELEMETRY_EVENTS_PER_LAUNCH },
        () => NOISE,
      ),
    });

    expect(telemetry.record({ token, events: [request(1)] })).toEqual({
      ok: true,
      kept: 1,
    });
  });
});

describe("the budget of requests of a launch", () => {
  function authorizeMany(
    telemetry: ReturnType<typeof setUp>["telemetry"],
    token: string,
    count: number,
  ) {
    for (let index = 0; index < count; index += 1) telemetry.authorize(token);
  }

  test("accepts requests up to the budget", () => {
    const { telemetry, token } = setUp();
    authorizeMany(telemetry, token, AGENT_TELEMETRY_REQUESTS_PER_LAUNCH - 1);

    expect(telemetry.authorize(token)).toBe(true);
  });

  test("refuses the request that passes the budget", () => {
    const { telemetry, token } = setUp();
    authorizeMany(telemetry, token, AGENT_TELEMETRY_REQUESTS_PER_LAUNCH);

    expect(telemetry.authorize(token)).toBe(false);
  });

  test("closes the token once the requests pass the budget", () => {
    const { sessions, telemetry, token } = setUp();
    authorizeMany(telemetry, token, AGENT_TELEMETRY_REQUESTS_PER_LAUNCH + 1);

    expect(sessions.use(token)).toBeNull();
  });

  test("stores nothing after the requests passed the budget", () => {
    const { added, telemetry, token } = setUp();
    authorizeMany(telemetry, token, AGENT_TELEMETRY_REQUESTS_PER_LAUNCH + 1);

    expect([telemetry.record({ token, events: [request(1)] }), added]).toEqual([
      { ok: false, reason: "unknown_session" },
      [],
    ]);
  });

  test("counts a request that sends nothing that is kept", () => {
    const { telemetry, token } = setUp();
    for (
      let index = 0;
      index < AGENT_TELEMETRY_REQUESTS_PER_LAUNCH;
      index += 1
    ) {
      telemetry.authorize(token);
      telemetry.record({ token, events: [NOISE] });
    }

    expect(telemetry.authorize(token)).toBe(false);
  });
});
