import { describe, expect, test } from "bun:test";

import {
  AGENT_TELEMETRY_ATTRIBUTE_KEYS,
  AGENT_TELEMETRY_PATH,
  AGENT_TELEMETRY_ROWS_PER_LAUNCH,
  normalizeAgentTelemetryEvent,
} from "@/server/domain/agent-telemetry";

// 時刻は、エポックからのミリ秒で持つ。
const RECEIVED_AT = Date.UTC(2026, 11, 16, 1, 0, 0);
const EVENT_AT = Date.UTC(2026, 11, 16, 0, 59, 58);

// 属性を足し引きできる形の `AgentTelemetryEvent`。
type EditableEvent = {
  readonly name: string;
  readonly attributes: Record<string, string | number>;
};

// 実際の api_request に近い、作り物の1件。
function requestEvent(
  overrides: Record<string, string | number> = {},
): EditableEvent {
  return {
    name: "api_request",
    attributes: {
      "event.timestamp": EVENT_AT,
      "event.sequence": 4,
      canonical_model: "claude-opus-4-8",
      model: "claude-opus-4-8[1m]",
      query_source: "sdk",
      cost_usd_micros: 12_345,
      input_tokens: 10,
      output_tokens: 20,
      cache_read_tokens: 300,
      cache_creation_tokens: 40,
      context_window_size: 1_000_000,
      duration_ms: 2500,
      ...overrides,
    },
  };
}

function errorEvent(
  overrides: Record<string, string | number> = {},
): EditableEvent {
  return {
    name: "api_error",
    attributes: {
      "event.timestamp": EVENT_AT + 1000,
      "event.sequence": 5,
      model: "claude-opus-4-8",
      error: "Overloaded",
      status_code: 529,
      duration_ms: 800,
      agent_id: "agent-1",
      ...overrides,
    },
  };
}

describe("the constants of the telemetry entry", () => {
  test("serves the entry at a path of its own", () => {
    expect(AGENT_TELEMETRY_PATH).toBe("/agent-telemetry");
  });

  test("keeps a few thousand rows of one launch at most", () => {
    expect(AGENT_TELEMETRY_ROWS_PER_LAUNCH).toBe(5000);
  });

  test("lists no attribute that identifies a person", () => {
    expect(
      AGENT_TELEMETRY_ATTRIBUTE_KEYS.filter((key) =>
        /^(user|organization|terminal|app|session|prompt)\b/.test(key),
      ),
    ).toEqual([]);
  });
});

describe("normalizeAgentTelemetryEvent of an api_request", () => {
  test("keeps the numbers and the names of the request", () => {
    expect(normalizeAgentTelemetryEvent(requestEvent(), RECEIVED_AT)).toEqual({
      kind: "request",
      sequence: 4,
      occurredAt: EVENT_AT,
      model: "claude-opus-4-8",
      querySource: "sdk",
      agentId: null,
      costUsdMicros: 12_345,
      inputTokens: 10,
      outputTokens: 20,
      cacheReadTokens: 300,
      cacheCreationTokens: 40,
      contextWindowSize: 1_000_000,
      durationMs: 2500,
      statusCode: null,
      error: null,
    });
  });

  test("falls back to the model when the canonical model is missing", () => {
    const event = requestEvent();
    delete event.attributes["canonical_model"];

    expect(normalizeAgentTelemetryEvent(event, RECEIVED_AT)?.model).toBe(
      "claude-opus-4-8[1m]",
    );
  });

  test("falls back to the model when the canonical model has a bad form", () => {
    const event = requestEvent({ canonical_model: "bad model\u001b[31m" });

    expect(normalizeAgentTelemetryEvent(event, RECEIVED_AT)?.model).toBe(
      "claude-opus-4-8[1m]",
    );
  });

  test("leaves the model null when neither name has a good form", () => {
    const event = requestEvent({
      canonical_model: "x".repeat(101),
      model: "has space",
    });

    expect(normalizeAgentTelemetryEvent(event, RECEIVED_AT)?.model).toBeNull();
  });

  test("leaves the optional numbers null when they are missing", () => {
    expect(
      normalizeAgentTelemetryEvent(
        { name: "api_request", attributes: { "event.sequence": 0 } },
        RECEIVED_AT,
      )?.costUsdMicros,
    ).toBeNull();
  });

  test("takes the sub-agent marker from agent_id", () => {
    expect(
      normalizeAgentTelemetryEvent(
        requestEvent({ agent_id: "agent-7f" }),
        RECEIVED_AT,
      )?.agentId,
    ).toBe("agent-7f");
  });

  test("leaves no error text on a request", () => {
    expect(
      normalizeAgentTelemetryEvent(
        requestEvent({ error: "should not be kept" }),
        RECEIVED_AT,
      )?.error,
    ).toBeNull();
  });
});

describe("normalizeAgentTelemetryEvent of an api_error", () => {
  test("keeps the status code, the error text and the sub-agent marker", () => {
    expect(normalizeAgentTelemetryEvent(errorEvent(), RECEIVED_AT)).toEqual({
      kind: "error",
      sequence: 5,
      occurredAt: EVENT_AT + 1000,
      model: "claude-opus-4-8",
      querySource: null,
      agentId: "agent-1",
      costUsdMicros: null,
      inputTokens: null,
      outputTokens: null,
      cacheReadTokens: null,
      cacheCreationTokens: null,
      contextWindowSize: null,
      durationMs: 800,
      statusCode: 529,
      error: "Overloaded",
    });
  });

  test("leaves the status code null for an error that is not an HTTP one", () => {
    const event = errorEvent();
    delete event.attributes["status_code"];

    expect(
      normalizeAgentTelemetryEvent(event, RECEIVED_AT)?.statusCode,
    ).toBeNull();
  });

  test("turns control characters of the error text into question marks", () => {
    expect(
      normalizeAgentTelemetryEvent(
        errorEvent({ error: "a\u001b[31mb\nc" }),
        RECEIVED_AT,
      )?.error,
    ).toBe("a?[31mb?c");
  });

  test("cuts a long error text", () => {
    const text = normalizeAgentTelemetryEvent(
      errorEvent({ error: "e".repeat(1000) }),
      RECEIVED_AT,
    )?.error;

    expect(text).toBe(`${"e".repeat(300)}…`);
  });

  test("leaves the error text null when it is blank", () => {
    expect(
      normalizeAgentTelemetryEvent(errorEvent({ error: "  " }), RECEIVED_AT)
        ?.error,
    ).toBeNull();
  });
});

describe("normalizeAgentTelemetryEvent of other events", () => {
  test.each([
    "user_prompt",
    "tool_result",
    "hook_registered",
    "",
    "API_REQUEST",
  ])("drops an event named %p", (name) => {
    expect(
      normalizeAgentTelemetryEvent(
        { name, attributes: { "event.sequence": 1 } },
        RECEIVED_AT,
      ),
    ).toBeNull();
  });
});

describe("normalizeAgentTelemetryEvent of a bad sequence", () => {
  test.each([
    ["missing", undefined],
    ["negative", -1],
    ["a fraction", 1.5],
    ["too large", 2_000_000_000],
    ["not a number", "abc"],
    ["not safe", Number.MAX_SAFE_INTEGER + 2],
    ["not finite", Number.POSITIVE_INFINITY],
  ])("drops the record when the sequence is %s", (_case, sequence) => {
    const event = requestEvent();
    if (sequence === undefined) delete event.attributes["event.sequence"];
    else event.attributes["event.sequence"] = sequence;

    expect(normalizeAgentTelemetryEvent(event, RECEIVED_AT)).toBeNull();
  });

  test("accepts a sequence written as a decimal string", () => {
    expect(
      normalizeAgentTelemetryEvent(
        requestEvent({ "event.sequence": "12" }),
        RECEIVED_AT,
      )?.sequence,
    ).toBe(12);
  });
});

describe("normalizeAgentTelemetryEvent of a bad number", () => {
  test.each([
    ["negative", -5],
    ["a fraction", 1.5],
    ["too large", 10 ** 15],
    ["a string that is not a number", "ten"],
    ["not finite", Number.NaN],
  ])("leaves a field null when it is %s", (_case, value) => {
    const record = normalizeAgentTelemetryEvent(
      requestEvent({ input_tokens: value, output_tokens: 7 }),
      RECEIVED_AT,
    );

    expect([record?.inputTokens, record?.outputTokens]).toEqual([null, 7]);
  });

  test("leaves a status code out of the HTTP range null", () => {
    expect(
      normalizeAgentTelemetryEvent(errorEvent({ status_code: 99 }), RECEIVED_AT)
        ?.statusCode,
    ).toBeNull();
  });

  test("leaves a duration of more than a day null", () => {
    expect(
      normalizeAgentTelemetryEvent(
        requestEvent({ duration_ms: 86_400_001 }),
        RECEIVED_AT,
      )?.durationMs,
    ).toBeNull();
  });
});

describe("normalizeAgentTelemetryEvent of the names", () => {
  test("leaves the query source null when it has a bad form", () => {
    expect(
      normalizeAgentTelemetryEvent(
        requestEvent({ query_source: "line\nbreak" }),
        RECEIVED_AT,
      )?.querySource,
    ).toBeNull();
  });

  test("keeps a query source with a colon", () => {
    expect(
      normalizeAgentTelemetryEvent(
        requestEvent({ query_source: "agent:custom" }),
        RECEIVED_AT,
      )?.querySource,
    ).toBe("agent:custom");
  });

  test("leaves the sub-agent marker null when it is too long", () => {
    expect(
      normalizeAgentTelemetryEvent(
        requestEvent({ agent_id: "a".repeat(101) }),
        RECEIVED_AT,
      )?.agentId,
    ).toBeNull();
  });
});

describe("normalizeAgentTelemetryEvent of the time", () => {
  test("uses the time of the event", () => {
    expect(
      normalizeAgentTelemetryEvent(requestEvent(), RECEIVED_AT)?.occurredAt,
    ).toBe(EVENT_AT);
  });

  test("uses the receive time when the event has none", () => {
    const event = requestEvent();
    delete event.attributes["event.timestamp"];

    expect(normalizeAgentTelemetryEvent(event, RECEIVED_AT)?.occurredAt).toBe(
      RECEIVED_AT,
    );
  });

  test.each([
    ["a string", "2026-12-16T00:59:58.000Z"],
    ["negative", -1],
    ["a fraction", 1.5],
    ["not finite", Number.NaN],
  ])("uses the receive time when the time is %s", (_case, timestamp) => {
    expect(
      normalizeAgentTelemetryEvent(
        requestEvent({ "event.timestamp": timestamp }),
        RECEIVED_AT,
      )?.occurredAt,
    ).toBe(RECEIVED_AT);
  });

  test("clamps a time in the future to the receive time", () => {
    expect(
      normalizeAgentTelemetryEvent(
        requestEvent({ "event.timestamp": RECEIVED_AT + 1 }),
        RECEIVED_AT,
      )?.occurredAt,
    ).toBe(RECEIVED_AT);
  });
});
