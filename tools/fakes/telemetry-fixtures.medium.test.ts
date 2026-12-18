import { describe, expect, test } from "bun:test";

import { postTelemetry, telemetryBody } from "./telemetry-fixtures";

const AT = new Date("2026-12-16T01:00:00.000Z");

describe("postTelemetry", () => {
  const BODY = telemetryBody({ title: null, launch: 1, costUsd: 0.42, at: AT });

  test("does nothing without an endpoint", async () => {
    expect(await postTelemetry({}, BODY)).toBe(false);
  });

  test("posts the body as JSON with the bearer value of the header variable", async () => {
    const received: {
      type: string | null;
      auth: string | null;
      body: unknown;
    }[] = [];
    const server = Bun.serve({
      port: 0,
      async fetch(request) {
        received.push({
          type: request.headers.get("content-type"),
          auth: request.headers.get("authorization"),
          body: await request.json(),
        });
        return Response.json({});
      },
    });
    try {
      const sent = await postTelemetry(
        {
          OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: `http://127.0.0.1:${server.port}/agent-telemetry`,
          OTEL_EXPORTER_OTLP_HEADERS: "Authorization=Bearer token-1",
        },
        BODY,
      );

      expect([sent, received]).toEqual([
        true,
        [{ type: "application/json", auth: "Bearer token-1", body: BODY }],
      ]);
    } finally {
      await server.stop(true);
    }
  });

  test("does not throw when nothing listens", async () => {
    expect(
      await postTelemetry(
        { OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: "http://127.0.0.1:1/x" },
        BODY,
      ),
    ).toBe(false);
  });

  test("reports an answer that refuses the post as not sent", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: () => new Response(null, { status: 401 }),
    });
    try {
      expect(
        await postTelemetry(
          {
            OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: `http://127.0.0.1:${server.port}/x`,
          },
          BODY,
        ),
      ).toBe(false);
    } finally {
      await server.stop(true);
    }
  });
});
