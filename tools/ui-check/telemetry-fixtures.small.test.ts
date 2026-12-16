import { describe, expect, test } from "bun:test";

import { normalizeAgentTelemetryEvent } from "@/server/domain/agent-telemetry";
import { summarizeLaunchCalls } from "@/server/domain/launch-calls";

import { STOP_ITEMS } from "./stop-fixtures";
import { telemetryBody, telemetryKindOf } from "./telemetry-fixtures";

const AT = new Date("2026-12-16T01:00:00.000Z");
const TITLE = STOP_ITEMS.awaitingInput.title;

// 本文の依頼(`api_request`)ごとの属性を、依頼の順に取り出す。
function requestsOf(body: ReturnType<typeof telemetryBody>) {
  const records = body.resourceLogs[0]?.scopeLogs[0]?.logRecords ?? [];
  return records.flatMap((record) => {
    const named = new Map(
      record.attributes.map((entry) => [entry.key, entry.value] as const),
    );
    const name = named.get("event.name");
    return name !== undefined &&
      "stringValue" in name &&
      name.stringValue === "api_request"
      ? [named]
      : [];
  });
}

// 依頼が呼んだモデルの名前。名前を知らせない依頼は null。
function modelsOf(body: ReturnType<typeof telemetryBody>): (string | null)[] {
  return requestsOf(body).map((named) => {
    const model = named.get("model");
    return model !== undefined && "stringValue" in model
      ? model.stringValue
      : null;
  });
}

// 依頼ごとの費用(100万分の1米ドル)。
function costsOf(body: ReturnType<typeof telemetryBody>): number[] {
  return requestsOf(body).map((named) => {
    const cost = named.get("cost_usd_micros");
    return cost !== undefined && "intValue" in cost ? Number(cost.intValue) : 0;
  });
}

// 本物の入口と同じ読み方で、本文を、残す記録にする。入口の本文の読み取りは、presentation にあるので、属性だけを取り出して通す。
function summaryOf(body: ReturnType<typeof telemetryBody>) {
  const records = body.resourceLogs[0]?.scopeLogs[0]?.logRecords ?? [];
  const calls = records.flatMap((record) => {
    const attributes: Record<string, string | number> = {};
    let name = "";
    for (const { key, value } of record.attributes) {
      const read =
        "stringValue" in value ? value.stringValue : Number(value.intValue);
      if (key === "event.name" && typeof read === "string") name = read;
      else if (key === "event.timestamp" && typeof read === "string") {
        attributes[key] = Date.parse(read);
      } else attributes[key] = read;
    }
    const call = normalizeAgentTelemetryEvent(
      { name, attributes },
      AT.getTime(),
    );
    return call === null ? [] : [call];
  });
  return summarizeLaunchCalls(calls);
}

describe("telemetryKindOf", () => {
  test.each([
    [TITLE, 1, "rate-limited"],
    [TITLE, 2, "near-limit"],
    [TITLE, 3, "ordinary"],
    ["another title", 1, "ordinary"],
    [null, 2, "ordinary"],
  ] as const)("is decided by %s and launch %d", (title, launch, kind) => {
    expect(telemetryKindOf(title, launch)).toBe(kind);
  });
});

describe("telemetryBody", () => {
  test("splits the cost of the launch into requests that add up to it", () => {
    expect(
      summaryOf(
        telemetryBody({ title: null, launch: 1, costUsd: 0.42, at: AT }),
      )?.costUsdMicros,
    ).toBe(420_000);
  });

  test("splits a cost that does not divide evenly without losing a micro", () => {
    expect(
      summaryOf(
        telemetryBody({ title: null, launch: 1, costUsd: 0.17, at: AT }),
      )?.costUsdMicros,
    ).toBe(170_000);
  });

  test("makes three requests and no failure for an ordinary launch", () => {
    expect(
      summaryOf(
        telemetryBody({ title: null, launch: 1, costUsd: 0.42, at: AT }),
      ),
    ).toMatchObject({ requests: 3, failures: [] });
  });

  test("keeps an ordinary launch far from the limit of its window", () => {
    const summary = summaryOf(
      telemetryBody({ title: null, launch: 1, costUsd: 0.42, at: AT }),
    );

    expect(
      (summary?.peakContextTokens ?? 0) / (summary?.contextWindowSize ?? 1),
    ).toBeLessThan(0.2);
  });

  test("adds two rate limit failures to the first launch of the stopped item", () => {
    expect(
      summaryOf(
        telemetryBody({ title: TITLE, launch: 1, costUsd: 0.42, at: AT }),
      )?.failures,
    ).toEqual([{ errorType: "rate_limit_error", statusCode: 429, count: 2 }]);
  });

  test("brings the second launch of the stopped item to 92% of its window", () => {
    const summary = summaryOf(
      telemetryBody({ title: TITLE, launch: 2, costUsd: 0.17, at: AT }),
    );

    expect([summary?.peakContextTokens, summary?.contextWindowSize]).toEqual([
      184_000, 200_000,
    ]);
  });

  test("sends the three requests of an ordinary launch to three models", () => {
    expect(
      modelsOf(
        telemetryBody({ title: null, launch: 1, costUsd: 0.42, at: AT }),
      ),
    ).toEqual([
      "claude-opus-4-8",
      "claude-sonnet-4-6",
      "claude-haiku-4-5-20251001",
    ]);
  });

  test("leaves the last request of the near-limit launch without a model", () => {
    expect(
      modelsOf(
        telemetryBody({ title: TITLE, launch: 2, costUsd: 0.17, at: AT }),
      ),
    ).toEqual(["claude-opus-4-8", "claude-sonnet-4-6", null]);
  });

  test("gives the first request of a launch the biggest part of its cost", () => {
    const costs = costsOf(
      telemetryBody({ title: null, launch: 1, costUsd: 1, at: AT }),
    );

    expect(costs).toEqual([600_000, 300_000, 100_000]);
  });

  test("gives the same body for the same input", () => {
    const input = { title: TITLE, launch: 2, costUsd: 0.17, at: AT };

    expect(telemetryBody(input)).toEqual(telemetryBody(input));
  });
});
