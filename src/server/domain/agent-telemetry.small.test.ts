import { describe, expect, test } from "bun:test";

import {
  AGENT_TELEMETRY_ATTRIBUTE_KEYS,
  AGENT_TELEMETRY_EVENTS_PER_LAUNCH,
  AGENT_TELEMETRY_PATH,
  AGENT_TELEMETRY_RECORDS_PER_REQUEST,
  AGENT_TELEMETRY_REQUESTS_PER_LAUNCH,
  AGENT_TELEMETRY_ROWS_PER_LAUNCH,
  isAgentApiCallKind,
  isAgentErrorType,
  isLaunchKey,
  normalizeAgentTelemetryEvent,
} from "@/server/domain/agent-telemetry";

// 時刻は、エポックからのミリ秒で持つ。
const RECEIVED_AT = Date.UTC(2026, 11, 16, 1, 0, 0);
const DAY_MS = 24 * 60 * 60 * 1000;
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

  test("keeps two thousand rows of one launch at most", () => {
    expect(AGENT_TELEMETRY_ROWS_PER_LAUNCH).toBe(2000);
  });

  test("takes four times the rows of events from one launch at most", () => {
    expect(AGENT_TELEMETRY_EVENTS_PER_LAUNCH).toBe(
      4 * AGENT_TELEMETRY_ROWS_PER_LAUNCH,
    );
  });

  test("takes twenty thousand requests from one launch at most", () => {
    expect(AGENT_TELEMETRY_REQUESTS_PER_LAUNCH).toBe(20_000);
  });

  test("reads 1024 log records of one request at most", () => {
    expect(AGENT_TELEMETRY_RECORDS_PER_REQUEST).toBe(1024);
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
      effort: null,
      agentId: null,
      costUsdMicros: 12_345,
      inputTokens: 10,
      outputTokens: 20,
      cacheReadTokens: 300,
      cacheCreationTokens: 40,
      contextWindowSize: 1_000_000,
      durationMs: 2500,
      statusCode: null,
      errorType: null,
    });
  });

  test("keeps the effort of a request", () => {
    expect(
      normalizeAgentTelemetryEvent(
        requestEvent({ effort: "high" }),
        RECEIVED_AT,
      )?.effort,
    ).toBe("high");
  });

  test("keeps an effort that the factory cannot ask for", () => {
    expect(
      normalizeAgentTelemetryEvent(
        requestEvent({ effort: "brand-new" }),
        RECEIVED_AT,
      )?.effort,
    ).toBe("brand-new");
  });

  test.each([
    ["has a space", "very high"],
    ["carries a control character", "high\u001b[31m"],
    ["carries a tag", "<b>high</b>"],
    ["is too long", "x".repeat(101)],
    ["is a number", 3],
  ])("drops only the effort when it %s", (_case, effort) => {
    expect(
      normalizeAgentTelemetryEvent(requestEvent({ effort }), RECEIVED_AT),
    ).toEqual(normalizeAgentTelemetryEvent(requestEvent(), RECEIVED_AT));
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

  test("leaves no error type on a request", () => {
    expect(
      normalizeAgentTelemetryEvent(
        requestEvent({ error: '{"type":"overloaded_error"}' }),
        RECEIVED_AT,
      )?.errorType,
    ).toBeNull();
  });
});

describe("normalizeAgentTelemetryEvent of an api_error", () => {
  test("keeps the effort of a failed call", () => {
    expect(
      normalizeAgentTelemetryEvent(errorEvent({ effort: "low" }), RECEIVED_AT)
        ?.effort,
    ).toBe("low");
  });

  test("keeps the status code, the error type and the sub-agent marker", () => {
    expect(normalizeAgentTelemetryEvent(errorEvent(), RECEIVED_AT)).toEqual({
      kind: "error",
      sequence: 5,
      occurredAt: EVENT_AT + 1000,
      model: "claude-opus-4-8",
      querySource: null,
      effort: null,
      agentId: "agent-1",
      costUsdMicros: null,
      inputTokens: null,
      outputTokens: null,
      cacheReadTokens: null,
      cacheCreationTokens: null,
      contextWindowSize: null,
      durationMs: 800,
      statusCode: 529,
      errorType: "other",
    });
  });

  test("leaves the status code null for an error that is not an HTTP one", () => {
    const event = errorEvent();
    delete event.attributes["status_code"];

    expect(
      normalizeAgentTelemetryEvent(event, RECEIVED_AT)?.statusCode,
    ).toBeNull();
  });

  test("leaves the error type null when the error text is missing", () => {
    const event = errorEvent();
    delete event.attributes["error"];

    expect(
      normalizeAgentTelemetryEvent(event, RECEIVED_AT)?.errorType,
    ).toBeNull();
  });

  test("keeps no text of the error anywhere in the record", () => {
    const record = normalizeAgentTelemetryEvent(
      errorEvent({
        error:
          "org 11111111-2222-3333-4444-555555555555 failed at /home/me/secret",
      }),
      RECEIVED_AT,
    );

    expect(JSON.stringify(record)).not.toMatch(/11111111|home|secret|org/);
  });
});

describe("the error type of an api_error", () => {
  function typeOf(error: string): string | null | undefined {
    return normalizeAgentTelemetryEvent(errorEvent({ error }), RECEIVED_AT)
      ?.errorType;
  }

  test.each([
    "invalid_request_error",
    "authentication_error",
    "permission_error",
    "not_found_error",
    "request_too_large",
    "rate_limit_error",
    "api_error",
    "overloaded_error",
    "timeout_error",
    "billing_error",
  ])("takes %s from the inner error object", (name) => {
    expect(
      typeOf(
        `429 {"type":"error","error":{"type":"${name}","message":"x"},"request_id":"req_1"}`,
      ),
    ).toBe(name);
  });

  test("does not take the type of the outer envelope", () => {
    expect(typeOf('{"type":"error","message":"nothing else"}')).toBe("other");
  });

  test("allows spaces around the colon", () => {
    expect(typeOf('{ "type" : "overloaded_error" }')).toBe("overloaded_error");
  });

  test("uses the first known type when several appear", () => {
    expect(
      typeOf('{"type":"made_up_error","error":{"type":"billing_error"}}'),
    ).toBe("billing_error");
  });

  test("does not take a type that is not on the list", () => {
    expect(typeOf('{"error":{"type":"made_up_error"}}')).toBe("other");
  });

  test.each([
    ["Request timed out", "timeout"],
    ["The operation timeout was reached", "timeout"],
    ["Connection error.", "connection"],
    ["connect ECONNREFUSED 127.0.0.1:1", "connection"],
    ["fetch failed", "connection"],
    ["Something unexpected", "other"],
    ["", "other"],
  ])("classifies %p as %s", (error, expected) => {
    expect(typeOf(error)).toBe(expected);
  });

  test.each([
    ["Connection timeout", "timeout"],
    ["timed out while connecting", "timeout"],
    ["connect failed, then the request timed out", "timeout"],
  ])("puts a timeout before a connection failure in %p", (error, expected) => {
    expect(typeOf(error)).toBe(expected);
  });

  describe("with a very long text", () => {
    const BIG = 512 * 1024;

    test("ignores a text made of the key alone", () => {
      expect(typeOf('"type"'.repeat(BIG / 6))).toBe("other");
    });

    test("ignores a key followed by a long run of spaces", () => {
      expect(typeOf(`"type"${" ".repeat(BIG)}:${" ".repeat(BIG)}`)).toBe(
        "other",
      );
    });

    test("ignores names that are one character too long", () => {
      expect(typeOf(`"type":"${"a".repeat(41)}"`.repeat(BIG / 51))).toBe(
        "other",
      );
    });

    test("ignores a long run of names that are not on the list", () => {
      expect(typeOf(`"type":"${"a".repeat(40)}",`.repeat(BIG / 50))).toBe(
        "other",
      );
    });

    test("still finds a listed name after a long run of other names", () => {
      expect(
        typeOf(
          `${`"type":"${"a".repeat(40)}",`.repeat(BIG / 50)}"type":"billing_error"`,
        ),
      ).toBe("billing_error");
    });

    test("still finds a word after a long text without a type", () => {
      expect(typeOf(`${"x".repeat(BIG)} timed out`)).toBe("timeout");
    });
  });

  test("prefers a known type to a word", () => {
    expect(typeOf('timeout {"error":{"type":"overloaded_error"}}')).toBe(
      "overloaded_error",
    );
  });
});

describe("normalizeAgentTelemetryEvent of other events", () => {
  test.each([
    "user_prompt",
    "tool_result",
    "hook_registered",
    "",
    "API_REQUEST",
    "constructor",
    "toString",
    "hasOwnProperty",
    "__proto__",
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

  test.each([
    ["canonical_model and model", "model"],
    ["query_source", "querySource"],
    ["agent_id", "agentId"],
    ["effort", "effort"],
  ] as const)("leaves the field of %s null when it is a URL", (keys, field) => {
    const url = "https://example.test/x";
    const overrides =
      field === "model"
        ? { canonical_model: url, model: url }
        : { [keys]: url };

    expect(
      normalizeAgentTelemetryEvent(requestEvent(overrides), RECEIVED_AT)?.[
        field
      ],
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

  test("uses the receive time for a time more than a day before it", () => {
    expect(
      normalizeAgentTelemetryEvent(
        requestEvent({ "event.timestamp": RECEIVED_AT - DAY_MS - 1 }),
        RECEIVED_AT,
      )?.occurredAt,
    ).toBe(RECEIVED_AT);
  });

  test("keeps a time exactly a day before the receive time", () => {
    expect(
      normalizeAgentTelemetryEvent(
        requestEvent({ "event.timestamp": RECEIVED_AT - DAY_MS }),
        RECEIVED_AT,
      )?.occurredAt,
    ).toBe(RECEIVED_AT - DAY_MS);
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

describe("isLaunchKey", () => {
  test("accepts the shape of a UUID", () => {
    expect(isLaunchKey("00000000-0000-4000-8000-000000000001")).toBe(true);
  });

  test.each([
    "",
    "id-1",
    "../../etc/passwd",
    "00000000-0000-4000-8000-00000000000A",
    "00000000-0000-4000-8000-000000000001\n",
    "00000000-0000-4000-8000-000000000001d",
  ])("rejects %j", (value) => {
    expect(isLaunchKey(value)).toBe(false);
  });
});

describe("isAgentApiCallKind", () => {
  test.each(["request", "error"])("accepts %s", (name) => {
    expect(isAgentApiCallKind(name)).toBe(true);
  });

  test.each(["api_request", "constructor", ""])("rejects %j", (name) => {
    expect(isAgentApiCallKind(name)).toBe(false);
  });
});

describe("isAgentErrorType", () => {
  test.each(["rate_limit_error", "timeout", "other"])("accepts %s", (name) => {
    expect(isAgentErrorType(name)).toBe(true);
  });

  test.each(["", "constructor", "Rate_limit_error"])("rejects %j", (name) => {
    expect(isAgentErrorType(name)).toBe(false);
  });
});
