import { describe, expect, test } from "bun:test";

import { normalizeAgentTelemetryEvent } from "@/server/domain/agent-telemetry";
import { summarizeLaunchCalls } from "@/server/domain/launch-calls";

import { telemetryBody } from "./telemetry-fixtures";

const AT = new Date("2026-12-16T01:00:00.000Z");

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

// 依頼が呼んだモデルの名前。
function modelsOf(body: ReturnType<typeof telemetryBody>): (string | null)[] {
  return requestsOf(body).map((named) => {
    const model = named.get("model");
    return model !== undefined && "stringValue" in model
      ? model.stringValue
      : null;
  });
}

// 依頼に実際に使われた effort。知らせない依頼は null。
function effortsOf(body: ReturnType<typeof telemetryBody>): (string | null)[] {
  return requestsOf(body).map((named) => {
    const effort = named.get("effort");
    return effort !== undefined && "stringValue" in effort
      ? effort.stringValue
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

describe("telemetryBody", () => {
  test("splits the cost of the launch into requests that add up to it", () => {
    expect(
      summaryOf(telemetryBody({ costUsd: 0.42, at: AT }))?.costUsdMicros,
    ).toBe(420_000);
  });

  test("splits a cost that does not divide evenly without losing a micro", () => {
    expect(
      summaryOf(telemetryBody({ costUsd: 0.17, at: AT }))?.costUsdMicros,
    ).toBe(170_000);
  });

  test("makes three requests and no failure for an ordinary launch", () => {
    expect(summaryOf(telemetryBody({ costUsd: 0.42, at: AT }))).toMatchObject({
      requests: 3,
      failures: [],
    });
  });

  test("keeps an ordinary launch far from the limit of its window", () => {
    const summary = summaryOf(telemetryBody({ costUsd: 0.42, at: AT }));

    expect(
      (summary?.peakContextTokens ?? 0) / (summary?.contextWindowSize ?? 1),
    ).toBeLessThan(0.2);
  });

  test("sends the three requests of an ordinary launch to three models", () => {
    expect(modelsOf(telemetryBody({ costUsd: 0.42, at: AT }))).toEqual([
      "claude-opus-4-8",
      "claude-sonnet-4-6",
      "claude-haiku-4-5-20251001",
    ]);
  });

  test("mixes requests with an effort and one without it", () => {
    expect(effortsOf(telemetryBody({ costUsd: 0.42, at: AT }))).toEqual([
      "high",
      "medium",
      null,
    ]);
  });

  test("gives the first request of a launch the biggest part of its cost", () => {
    const costs = costsOf(telemetryBody({ costUsd: 1, at: AT }));

    expect(costs).toEqual([600_000, 300_000, 100_000]);
  });

  test("gives the same body for the same input", () => {
    const input = { costUsd: 0.17, at: AT };

    expect(telemetryBody(input)).toEqual(telemetryBody(input));
  });
});
