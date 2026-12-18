import { describe, expect, test } from "bun:test";

import type { Transport } from "@/cli/client";
import { holdServer, releaseServer } from "@/cli/service/server-hold";

type Sent = {
  readonly url: string;
  readonly method: string | undefined;
  readonly contentType: string | undefined;
  readonly body: unknown;
};

// 偽の送り先。送った要求を記録し、決めた答えを返す。
function answering(response: Response | Error) {
  const sent: Sent[] = [];
  const transport: Transport = async (input, init) => {
    const headers = new Headers(init?.headers);
    sent.push({
      url: typeof input === "string" ? input : "other",
      method: init?.method,
      contentType: headers.get("Content-Type") ?? undefined,
      body: init?.body,
    });
    if (response instanceof Error) throw response;
    return response;
  };
  return { transport, sent };
}

describe("holdServer", () => {
  test("sends a PUT with the seconds as JSON to the hold route of the port", async () => {
    const { transport, sent } = answering(Response.json({ until: "x" }));

    await holdServer(23500, 60, transport);

    expect(sent).toEqual([
      {
        url: "http://127.0.0.1:23500/api/factory/hold",
        method: "PUT",
        contentType: "application/json",
        body: JSON.stringify({ seconds: 60 }),
      },
    ]);
  });

  test("says held when the server accepted", async () => {
    const { transport } = answering(Response.json({ until: "x" }));

    expect(await holdServer(23500, 60, transport)).toBe("held");
  });

  test("says unsupported when the server has no such route", async () => {
    const { transport } = answering(Response.json({}, { status: 404 }));

    expect(await holdServer(23500, 60, transport)).toBe("unsupported");
  });

  test.each([
    ["a refused request", 400],
    ["a server error", 500],
    ["a forbidden request", 403],
  ])("says failed for %s", async (_case, status) => {
    const { transport } = answering(Response.json({}, { status }));

    expect(await holdServer(23500, 60, transport)).toBe("failed");
  });

  test("says failed when the connection fails", async () => {
    const { transport } = answering(new Error("connection reset"));

    expect(await holdServer(23500, 60, transport)).toBe("failed");
  });
});

describe("releaseServer", () => {
  test("sends a DELETE to the hold route of the port", async () => {
    const { transport, sent } = answering(new Response(null, { status: 204 }));

    await releaseServer(23500, transport);

    expect(sent.map((one) => [one.url, one.method])).toEqual([
      ["http://127.0.0.1:23500/api/factory/hold", "DELETE"],
    ]);
  });

  test("does not throw when the connection fails", async () => {
    const { transport } = answering(new Error("connection reset"));

    expect(await releaseServer(23500, transport)).toBeUndefined();
  });
});
