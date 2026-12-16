import { describe, expect, test } from "bun:test";

import { createAgentTelemetrySessions } from "@/server/application/agent-telemetry-sessions";
import type { AgentApiCallRepository } from "@/server/application/ports/agent-api-call-repository";
import { createRecordAgentTelemetry } from "@/server/application/record-agent-telemetry";
import type {
  AgentApiCall,
  AgentTelemetryEvent,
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
  const calls: AgentApiCallRepository = {
    addAll: (runId, launchKey, records) => {
      if (options.failing === true) throw new Error("database is locked");
      added.push({ runId, launchKey, records });
    },
  };
  const sessions = createAgentTelemetrySessions({ nextToken: () => "token-1" });
  const token = sessions.open({ runId: "run-1", launchKey: "launch-a" });
  const record = createRecordAgentTelemetry({
    sessions,
    calls,
    clock: { now: () => NOW },
  });
  return { added, record, sessions, token };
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

describe("createRecordAgentTelemetry", () => {
  test("stores the requests of the launch of the token", () => {
    const { added, record, token } = setUp();

    record({ token, events: [request(3), request(4)] });

    expect(
      added.map(({ runId, launchKey, records }) => [
        runId,
        launchKey,
        records.map((call) => call.sequence),
      ]),
    ).toEqual([["run-1", "launch-a", [3, 4]]]);
  });

  test("tells how many records it kept", () => {
    const { record, token } = setUp();

    expect(record({ token, events: [request(3), NOISE, request(4)] })).toEqual({
      ok: true,
      kept: 2,
    });
  });

  test("keeps only the requests and the errors", () => {
    const { added, record, token } = setUp();

    record({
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
    const { added, record, token } = setUp();

    record({
      token,
      events: [{ name: "api_request", attributes: { "event.sequence": 0 } }],
    });

    expect(added[0]?.records[0]?.occurredAt).toBe(NOW.getTime());
  });

  test("does not call the repository when nothing is kept", () => {
    const { added, record, token } = setUp();

    record({ token, events: [NOISE] });

    expect(added).toEqual([]);
  });

  test("accepts a post with no events", () => {
    const { record, token } = setUp();

    expect(record({ token, events: [] })).toEqual({ ok: true, kept: 0 });
  });

  test("refuses an unknown token without storing", () => {
    const { added, record } = setUp();

    expect([record({ token: "guess", events: [request(1)] }), added]).toEqual([
      { ok: false, reason: "unknown_session" },
      [],
    ]);
  });

  test("refuses a token after it was closed", () => {
    const { record, sessions, token } = setUp();
    sessions.close(token);

    expect(record({ token, events: [request(1)] })).toEqual({
      ok: false,
      reason: "unknown_session",
    });
  });

  test("lets a failure of the repository out", () => {
    const { record, token } = setUp({ failing: true });

    expect(() => record({ token, events: [request(1)] })).toThrow(
      "database is locked",
    );
  });
});
