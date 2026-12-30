import { describe, expect, spyOn, test } from "bun:test";

import { createAgentTelemetrySessions } from "@/server/application/agent-telemetry-sessions";
import { failedQuery } from "@/server/application/loggable-error.test-support";
import {
  createRecordAgentTelemetry,
  type RecordAgentTelemetry,
} from "@/server/application/record-agent-telemetry";
import {
  AGENT_TELEMETRY_RECORDS_PER_REQUEST,
  AGENT_TELEMETRY_REQUESTS_PER_LAUNCH,
  type AgentApiCall,
  type AgentTelemetryEvent,
} from "@/server/domain/agent-telemetry";
import { createAgentTelemetry } from "@/server/presentation/agent-telemetry";

const TOKEN = "launch-token-1";
const PATH = "/agent-telemetry";

const HEADERS = {
  Host: "127.0.0.1:23500",
  "Content-Type": "application/json",
  Authorization: `Bearer ${TOKEN}`,
};

type Received = { token: string; events: readonly AgentTelemetryEvent[] };

// 呼ばれた引数を残す。`authorize` は、`authorized` が false なら断る。
// `record` の答えは、残した数を返すのを既定にし、上書きできる。
function fakeRecord(
  options: {
    readonly answer?: ReturnType<RecordAgentTelemetry["record"]>;
    readonly authorized?: boolean;
  } = {},
) {
  const received: Received[] = [];
  const authorizedTokens: string[] = [];
  const record: RecordAgentTelemetry = {
    authorize: (token) => {
      authorizedTokens.push(token);
      return options.authorized ?? true;
    },
    record: (input) => {
      received.push(input);
      return options.answer ?? { ok: true, kept: input.events.length };
    },
  };
  return { record, received, authorizedTokens };
}

type Attribute = {
  key: string;
  value:
    | { stringValue: string }
    | { intValue: number | string }
    | { doubleValue: number }
    | { boolValue: boolean };
};

function str(key: string, value: string): Attribute {
  return { key, value: { stringValue: value } };
}

function int(key: string, value: number | string): Attribute {
  return { key, value: { intValue: value } };
}

// OTLP/HTTP の JSON の本文。作り物の値だけを使う。
function bodyOf(records: readonly unknown[]): string {
  return JSON.stringify({
    resourceLogs: [
      {
        resource: {
          attributes: [str("service.name", "claude-code")],
        },
        scopeLogs: [
          {
            scope: { name: "com.anthropic.claude_code.events" },
            logRecords: records,
          },
        ],
      },
    ],
  });
}

function logRecord(name: string, attributes: readonly Attribute[]) {
  return {
    timeUnixNano: "1797398070022000000",
    body: { stringValue: `claude_code.${name}` },
    attributes: [str("event.name", name), ...attributes],
    droppedAttributesCount: 0,
  };
}

const REQUEST_ATTRIBUTES: readonly Attribute[] = [
  str("event.timestamp", "2026-12-16T00:59:58.000Z"),
  int("event.sequence", 4),
  str("model", "claude-opus-4-8"),
  str("canonical_model", "claude-opus-4-8"),
  int("input_tokens", 10),
  { key: "cost_usd", value: { doubleValue: 0.0123 } },
  int("cost_usd_micros", "12345"),
  str("user.email", "someone@example.test"),
  str("user.id", "user-secret-1"),
  str("prompt.id", "prompt-1"),
  { key: "flag", value: { boolValue: true } },
];

function post(
  app: ReturnType<typeof createAgentTelemetry>,
  body: string,
  headers: Record<string, string> = HEADERS,
) {
  return app.request(PATH, { method: "POST", headers, body });
}

function withoutHeader(name: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(HEADERS).filter(([key]) => key !== name),
  );
}

describe("createAgentTelemetry", () => {
  test("answers 200 with an empty object to a good post", async () => {
    const { record } = fakeRecord();

    const response = await post(
      createAgentTelemetry(record),
      bodyOf([logRecord("api_request", REQUEST_ATTRIBUTES)]),
    );

    expect([response.status, await response.json()]).toEqual([200, {}]);
  });

  test("hands over the allowed attributes of an event with the token", async () => {
    const { record, received } = fakeRecord();

    await post(
      createAgentTelemetry(record),
      bodyOf([logRecord("api_request", REQUEST_ATTRIBUTES)]),
    );

    expect(received).toEqual([
      {
        token: TOKEN,
        events: [
          {
            name: "api_request",
            attributes: {
              "event.timestamp": Date.UTC(2026, 11, 16, 0, 59, 58),
              "event.sequence": 4,
              model: "claude-opus-4-8",
              canonical_model: "claude-opus-4-8",
              input_tokens: 10,
              cost_usd_micros: 12345,
            },
          },
        ],
      },
    ]);
  });

  test("hands over no attribute that is not on the list", async () => {
    const { record, received } = fakeRecord();

    await post(
      createAgentTelemetry(record),
      bodyOf([logRecord("api_request", REQUEST_ATTRIBUTES)]),
    );

    expect(JSON.stringify(received)).not.toMatch(/user|prompt|someone/);
  });

  test("takes the name of the event from the body when the attribute is missing", async () => {
    const { record, received } = fakeRecord();
    const bare = { body: { stringValue: "claude_code.api_error" } };

    await post(createAgentTelemetry(record), bodyOf([bare]));

    expect(received[0]?.events).toEqual([
      { name: "api_error", attributes: {} },
    ]);
  });

  test("hands over an event without any name as an empty name", async () => {
    const { record, received } = fakeRecord();

    await post(createAgentTelemetry(record), bodyOf([{}]));

    expect(received[0]?.events).toEqual([{ name: "", attributes: {} }]);
  });

  test("keeps the events of every batch in the order they came", async () => {
    const { record, received } = fakeRecord();
    const body = JSON.stringify({
      resourceLogs: [
        {
          scopeLogs: [
            { logRecords: [logRecord("a", []), logRecord("b", [])] },
            { logRecords: [logRecord("c", [])] },
          ],
        },
        { scopeLogs: [{ logRecords: [logRecord("d", [])] }] },
      ],
    });

    await post(createAgentTelemetry(record), body);

    expect(received[0]?.events.map((event) => event.name)).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
  });

  test.each([
    ["no resource logs", "{}"],
    ["no scope logs", JSON.stringify({ resourceLogs: [{}] })],
    ["no log records", JSON.stringify({ resourceLogs: [{ scopeLogs: [{}] }] })],
  ])("accepts a body with %s", async (_case, body) => {
    const { record } = fakeRecord();

    const response = await post(createAgentTelemetry(record), body);

    expect(response.status).toBe(200);
  });

  test("accepts an attribute that carries no value", async () => {
    const { record } = fakeRecord();
    const body = bodyOf([{ attributes: [{ key: "model" }] }]);

    const response = await post(createAgentTelemetry(record), body);

    expect(response.status).toBe(200);
  });

  test("ignores keys it does not know", async () => {
    const { record } = fakeRecord();
    const body = JSON.stringify({
      resourceLogs: [],
      somethingNew: { nested: [1, 2, 3] },
    });

    const response = await post(createAgentTelemetry(record), body);

    expect(response.status).toBe(200);
  });
});

describe("the attribute values", () => {
  async function attributesOf(attribute: Attribute) {
    const { record, received } = fakeRecord();
    await post(
      createAgentTelemetry(record),
      bodyOf([logRecord("api_request", [attribute])]),
    );
    return received[0]?.events[0]?.attributes;
  }

  test("reads an intValue written as a number", async () => {
    expect(await attributesOf(int("input_tokens", 7))).toEqual({
      input_tokens: 7,
    });
  });

  test("reads an intValue written as a decimal string", async () => {
    expect(await attributesOf(int("input_tokens", "7"))).toEqual({
      input_tokens: 7,
    });
  });

  test("reads a negative intValue written as a decimal string", async () => {
    expect(await attributesOf(int("input_tokens", "-7"))).toEqual({
      input_tokens: -7,
    });
  });

  test.each(["seven", "9007199254740993", "1.5", ""])(
    "leaves out an intValue written as %p",
    async (value) => {
      expect(await attributesOf(int("input_tokens", value))).toEqual({});
    },
  );

  test("reads a doubleValue as a number", async () => {
    expect(
      await attributesOf({
        key: "duration_ms",
        value: { doubleValue: 12.5 },
      }),
    ).toEqual({ duration_ms: 12.5 });
  });

  test("leaves out a boolValue", async () => {
    expect(
      await attributesOf({ key: "model", value: { boolValue: true } }),
    ).toEqual({});
  });

  test.each(["yesterday", "12345", "2026-13-45T99:00:00Z", ""])(
    "leaves out an event time written as %p",
    async (value) => {
      expect(await attributesOf(str("event.timestamp", value))).toEqual({});
    },
  );

  test("keeps the first value when a key comes twice", async () => {
    const { record, received } = fakeRecord();

    await post(
      createAgentTelemetry(record),
      bodyOf([
        logRecord("api_request", [
          int("input_tokens", 1),
          int("input_tokens", 2),
        ]),
      ]),
    );

    expect(received[0]?.events[0]?.attributes).toEqual({ input_tokens: 1 });
  });
});

describe("a bad body", () => {
  test.each([
    ["not JSON", "{"],
    ["a JSON array", "[]"],
    ["a JSON string", '"text"'],
    ["null", "null"],
    ["resource logs that is not a list", '{"resourceLogs":{}}'],
    [
      "records that are not a list",
      '{"resourceLogs":[{"scopeLogs":[{"logRecords":5}]}]}',
    ],
    ["an object without containers that is a list", '{"resourceLogs":[5]}'],
    ["scope logs that are not a list", '{"resourceLogs":[{"scopeLogs":{}}]}'],
  ])("answers 400 for %s", async (_case, body) => {
    const { record } = fakeRecord();

    const response = await post(createAgentTelemetry(record), body);

    expect(response.status).toBe(400);
  });

  test("does not echo the body in the 400", async () => {
    const { record } = fakeRecord();

    const response = await post(
      createAgentTelemetry(record),
      '{"resourceLogs":"secret-looking-text"}',
    );

    expect(await response.text()).not.toContain("secret-looking-text");
  });

  test("calls no use case for a bad body", async () => {
    const { record, received } = fakeRecord();

    await post(createAgentTelemetry(record), "{");

    expect(received).toEqual([]);
  });
});

describe("an odd value in a valid body", () => {
  async function eventsOf(record: unknown) {
    const { record: telemetry, received } = fakeRecord();
    const response = await post(
      createAgentTelemetry(telemetry),
      bodyOf([record, logRecord("api_request", REQUEST_ATTRIBUTES)]),
    );
    return { status: response.status, received };
  }

  test.each([
    ["a null doubleValue", { key: "cost_usd", value: { doubleValue: null } }],
    [
      "a doubleValue that is a string",
      { key: "cost_usd", value: { doubleValue: "1.5" } },
    ],
    [
      "a stringValue that is a number",
      { key: "model", value: { stringValue: 5 } },
    ],
    [
      "an intValue that is a list",
      { key: "input_tokens", value: { intValue: [1] } },
    ],
    [
      "an unknown kind of value",
      { key: "model", value: { arrayValue: { values: [] } } },
    ],
    ["a value that is not an object", { key: "model", value: 5 }],
    ["a null value", { key: "model", value: null }],
    ["no value", { key: "model" }],
    ["no key", { value: { stringValue: "x" } }],
    ["a key that is a number", { key: 5, value: {} }],
    ["an attribute that is not an object", "text"],
    ["a null attribute", null],
  ])(
    "answers 200 for %s on an attribute that is not read",
    async (_case, attribute) => {
      const { status } = await eventsOf({
        attributes: [attribute, str("event.name", "tool_result")],
      });

      expect(status).toBe(200);
    },
  );

  test("still hands over the valid record next to the odd one", async () => {
    const { received } = await eventsOf({
      attributes: [{ key: "model", value: { stringValue: 5 } }],
    });

    expect(received[0]?.events.map((event) => event.name)).toEqual([
      "",
      "api_request",
    ]);
  });

  test("leaves out the attribute that is read but has an odd value", async () => {
    const { received } = await eventsOf({
      attributes: [
        str("event.name", "api_request"),
        { key: "input_tokens", value: { intValue: [1] } },
        int("event.sequence", 2),
      ],
    });

    expect(received[0]?.events[0]).toEqual({
      name: "api_request",
      attributes: { "event.sequence": 2 },
    });
  });

  test.each([
    ["a record that is not an object", 5],
    ["a null record", null],
    ["a body that is not an object", "text"],
    ["attributes that are not a list", { attributes: 5 }],
    ["a body of a record that is not an object", { body: "text" }],
    [
      "a body with a stringValue that is a number",
      { body: { stringValue: 5 } },
    ],
  ])("answers 200 for %s", async (_case, record) => {
    const { status } = await eventsOf(record);

    expect(status).toBe(200);
  });
});

describe("the number of records of one request", () => {
  function manyRecords(count: number) {
    return Array.from({ length: count }, (_, index) =>
      logRecord("api_request", [int("event.sequence", index)]),
    );
  }

  test("reads the records up to the limit", async () => {
    const { record, received } = fakeRecord();

    await post(
      createAgentTelemetry(record),
      bodyOf(manyRecords(AGENT_TELEMETRY_RECORDS_PER_REQUEST)),
    );

    expect(received[0]?.events).toHaveLength(
      AGENT_TELEMETRY_RECORDS_PER_REQUEST,
    );
  });

  test("ignores the records past the limit", async () => {
    const { record, received } = fakeRecord();

    await post(
      createAgentTelemetry(record),
      bodyOf(manyRecords(AGENT_TELEMETRY_RECORDS_PER_REQUEST + 50)),
    );

    expect(received[0]?.events).toHaveLength(
      AGENT_TELEMETRY_RECORDS_PER_REQUEST,
    );
  });

  test("keeps the first records and drops the last ones", async () => {
    const { record, received } = fakeRecord();

    await post(
      createAgentTelemetry(record),
      bodyOf(manyRecords(AGENT_TELEMETRY_RECORDS_PER_REQUEST + 50)),
    );

    expect(received[0]?.events.at(-1)?.attributes["event.sequence"]).toBe(
      AGENT_TELEMETRY_RECORDS_PER_REQUEST - 1,
    );
  });

  test("answers 200 for a request past the limit", async () => {
    const { record } = fakeRecord();

    const response = await post(
      createAgentTelemetry(record),
      bodyOf(manyRecords(AGENT_TELEMETRY_RECORDS_PER_REQUEST + 50)),
    );

    expect(response.status).toBe(200);
  });

  test("counts the records across the batches of one request", async () => {
    const { record, received } = fakeRecord();
    const half = manyRecords(AGENT_TELEMETRY_RECORDS_PER_REQUEST / 2 + 10);
    const body = JSON.stringify({
      resourceLogs: [
        { scopeLogs: [{ logRecords: half }, { logRecords: half }] },
        { scopeLogs: [{ logRecords: half }] },
      ],
    });

    await post(createAgentTelemetry(record), body);

    expect(received[0]?.events).toHaveLength(
      AGENT_TELEMETRY_RECORDS_PER_REQUEST,
    );
  });
});

describe("a batch with a name that every object inherits", () => {
  test.each(["constructor", "toString", "hasOwnProperty", "__proto__"])(
    "answers 200 and stores the valid request next to a record named %s",
    async (name) => {
      const stored: AgentApiCall[] = [];
      const sessions = createAgentTelemetrySessions({
        nextToken: () => TOKEN,
      });
      sessions.open({ runId: "run-1", launchKey: "launch-a" });
      const app = createAgentTelemetry(
        createRecordAgentTelemetry({
          sessions,
          calls: {
            addAll: (_runId, _launchKey, records) => {
              stored.push(...records);
            },
          },
          clock: { now: () => new Date("2026-12-16T01:00:00.000Z") },
        }),
      );

      const response = await post(
        app,
        bodyOf([
          logRecord(name, [int("event.sequence", 1)]),
          logRecord("api_request", [int("event.sequence", 2)]),
        ]),
      );

      expect([response.status, stored.map((call) => call.sequence)]).toEqual([
        200,
        [2],
      ]);
    },
  );
});

describe("the token", () => {
  test.each([
    ["no Authorization header", withoutHeader("Authorization")],
    ["another scheme", { ...HEADERS, Authorization: "Basic abc" }],
    ["no token", { ...HEADERS, Authorization: "Bearer" }],
  ])("answers 401 for %s", async (_case, headers) => {
    const { record } = fakeRecord();

    const response = await post(createAgentTelemetry(record), "{}", headers);

    expect(response.status).toBe(401);
  });

  test("asks for a bearer token in the 401", async () => {
    const { record } = fakeRecord();

    const response = await post(
      createAgentTelemetry(record),
      "{}",
      withoutHeader("Authorization"),
    );

    expect(response.headers.get("WWW-Authenticate")).toBe("Bearer");
  });

  test("asks the use case about the token before it reads the body", async () => {
    const { record, authorizedTokens } = fakeRecord();

    await post(createAgentTelemetry(record), "{}");

    expect(authorizedTokens).toEqual([TOKEN]);
  });

  test("answers 401 for a token the use case refuses to authorize", async () => {
    const { record } = fakeRecord({ authorized: false });

    const response = await post(createAgentTelemetry(record), "{}");

    expect(response.status).toBe(401);
  });

  test("does not read the body of a token that is refused", async () => {
    const { record, received } = fakeRecord({ authorized: false });
    let pulled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull() {
          pulled = true;
        },
      },
      { highWaterMark: 0 },
    );

    const response = await createAgentTelemetry(record).request(
      new Request(`http://127.0.0.1:23500${PATH}`, {
        method: "POST",
        headers: HEADERS,
        body,
      }),
    );

    expect([response.status, pulled, received]).toEqual([401, false, []]);
  });

  test("answers 401 without reading the body once the requests passed the budget", async () => {
    const sessions = createAgentTelemetrySessions({ nextToken: () => TOKEN });
    sessions.open({ runId: "run-1", launchKey: "launch-a" });
    const real = createRecordAgentTelemetry({
      sessions,
      calls: { addAll: () => {} },
      clock: { now: () => new Date("2026-12-16T01:00:00.000Z") },
    });
    for (
      let index = 0;
      index < AGENT_TELEMETRY_REQUESTS_PER_LAUNCH;
      index += 1
    ) {
      real.authorize(TOKEN);
    }
    let pulled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull() {
          pulled = true;
        },
      },
      { highWaterMark: 0 },
    );

    const response = await createAgentTelemetry(real).request(
      new Request(`http://127.0.0.1:23500${PATH}`, {
        method: "POST",
        headers: HEADERS,
        body,
      }),
    );

    expect([response.status, pulled, sessions.use(TOKEN)]).toEqual([
      401,
      false,
      null,
    ]);
  });

  test("does not read the body when the token is missing", async () => {
    const { record, received } = fakeRecord();

    const response = await post(
      createAgentTelemetry(record),
      "{",
      withoutHeader("Authorization"),
    );

    expect([response.status, received]).toEqual([401, []]);
  });

  test("answers 401 for a token that was closed while the body was read", async () => {
    const { record } = fakeRecord({
      answer: { ok: false, reason: "unknown_session" },
    });

    const response = await post(createAgentTelemetry(record), "{}");

    expect(response.status).toBe(401);
  });

  test("stores nothing for a token that was closed after it was authorized", async () => {
    const stored: AgentApiCall[] = [];
    const sessions = createAgentTelemetrySessions({ nextToken: () => TOKEN });
    sessions.open({ runId: "run-1", launchKey: "launch-a" });
    const real = createRecordAgentTelemetry({
      sessions,
      calls: {
        addAll: (_runId, _launchKey, records) => {
          stored.push(...records);
        },
      },
      clock: { now: () => new Date("2026-12-16T01:00:00.000Z") },
    });
    // 本文を読む前に承認した後で、起動が終わる。
    const record: RecordAgentTelemetry = {
      authorize: (token) => {
        const authorized = real.authorize(token);
        sessions.close(token);
        return authorized;
      },
      record: (input) => real.record(input),
    };

    const response = await post(
      createAgentTelemetry(record),
      bodyOf([logRecord("api_request", [int("event.sequence", 1)])]),
    );

    expect([response.status, stored]).toEqual([401, []]);
  });
});

describe("the request check", () => {
  test("takes the records of an agent in a sandbox", async () => {
    const { record } = fakeRecord();

    const response = await post(createAgentTelemetry(record), "{}", {
      ...HEADERS,
      Host: "host.docker.internal:23500",
    });

    expect(response.status).not.toBe(403);
  });

  test("answers 403 for a Host that is not the loopback", async () => {
    const { record } = fakeRecord();

    const response = await post(createAgentTelemetry(record), "{}", {
      ...HEADERS,
      Host: "example.test",
    });

    expect(response.status).toBe(403);
  });

  test("answers 403 for a post that carries an Origin of another site", async () => {
    const { record } = fakeRecord();

    const response = await post(createAgentTelemetry(record), "{}", {
      ...HEADERS,
      Origin: "http://example.test",
    });

    expect(response.status).toBe(403);
  });

  test("answers 415 when the content type is not JSON", async () => {
    const { record } = fakeRecord();

    const response = await post(createAgentTelemetry(record), "{}", {
      ...HEADERS,
      "Content-Type": "text/plain",
    });

    expect(response.status).toBe(415);
  });
});

describe("the methods", () => {
  test.each(["GET", "DELETE", "PUT", "PATCH"])(
    "answers %s with 405 and the allowed method",
    async (method) => {
      const { record } = fakeRecord();

      const response = await createAgentTelemetry(record).request(PATH, {
        method,
        headers: HEADERS,
      });

      expect({
        status: response.status,
        allow: response.headers.get("Allow"),
      }).toEqual({ status: 405, allow: "POST" });
    },
  );

  test("does not serve another path", async () => {
    const { record } = fakeRecord();

    const response = await createAgentTelemetry(record).request("/api", {
      method: "POST",
      headers: HEADERS,
      body: "{}",
    });

    expect(response.status).toBe(404);
  });
});

describe("a failure of the use case", () => {
  function failing(): RecordAgentTelemetry {
    return {
      authorize: () => true,
      record: () => {
        throw new Error("database is locked at /secret/path");
      },
    };
  }

  test("answers 500 without the text of the failure", async () => {
    const log = spyOn(console, "error").mockImplementation(() => {});

    const response = await post(createAgentTelemetry(failing()), "{}");

    log.mockRestore();
    expect([response.status, await response.text()]).toEqual([
      500,
      '{"error":"Internal Server Error"}',
    ]);
  });

  test("keeps the values of a failed query out of the log", async () => {
    const log = spyOn(console, "error").mockImplementation(() => {});

    await post(
      createAgentTelemetry({
        authorize: () => true,
        record: () => {
          throw failedQuery();
        },
      }),
      "{}",
    );

    const detail = String(log.mock.calls[0]?.[1]);
    log.mockRestore();
    expect(detail).not.toContain("SECRET");
  });

  test("hands the failure to the log that is given", async () => {
    const logged: unknown[][] = [];

    await post(
      createAgentTelemetry(failing(), (...args) => logged.push(args)),
      "{}",
    );

    expect(logged).toEqual([
      [
        "Unexpected error in the agent telemetry entry:",
        new Error("database is locked at /secret/path"),
      ],
    ]);
  });

  test("logs the failure", async () => {
    const log = spyOn(console, "error").mockImplementation(() => {});

    await post(createAgentTelemetry(failing()), "{}");

    const calls = log.mock.calls.length;
    log.mockRestore();
    expect(calls).toBe(1);
  });
});
