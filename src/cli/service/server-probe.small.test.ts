import { describe, expect, test } from "bun:test";

import type { Transport } from "@/cli/client";
import { PROBE_TIMEOUT_MS, probeServer } from "@/cli/service/server-probe";

// 偽の送り先。要求の URL を記録し、決めた答えを返す。
function answering(response: Response | Error) {
  const urls: string[] = [];
  const transport: Transport = async (input) => {
    urls.push(typeof input === "string" ? input : "other");
    if (response instanceof Error) throw response;
    return response;
  };
  return { transport, urls };
}

const HELD = { isHeld: async () => true };

const BODY = {
  running: true,
  version: { tag: "v0.2.0", commit: "abcdef1234567890" },
};

describe("probeServer", () => {
  test("says nobody is there when the connection is refused", async () => {
    const { transport } = answering(Response.json(BODY));

    expect(
      await probeServer(23500, transport, { isHeld: async () => false }),
    ).toEqual({ kind: "none" });
  });

  test("sends nothing when the connection is refused", async () => {
    const { transport, urls } = answering(Response.json(BODY));
    await probeServer(23500, transport, { isHeld: async () => false });

    expect(urls).toEqual([]);
  });

  test("asks the factory route of the port on the loopback address", async () => {
    const { transport, urls } = answering(Response.json(BODY));

    await probeServer(23500, transport, HELD);

    expect(urls).toEqual(["http://127.0.0.1:23500/api/factory"]);
  });

  test("reads the run, the tag and the commit", async () => {
    const { transport } = answering(Response.json(BODY));

    expect(await probeServer(23500, transport, HELD)).toEqual({
      kind: "factory",
      running: true,
      inFlight: true,
      tag: "v0.2.0",
      commit: "abcdef1234567890",
    });
  });

  test("reads a server that does not tell its version", async () => {
    const { transport } = answering(Response.json({ running: false }));

    expect(await probeServer(23500, transport, HELD)).toEqual({
      kind: "factory",
      running: false,
      inFlight: false,
      tag: undefined,
      commit: undefined,
    });
  });

  test("reads that something lives although no run is in progress", async () => {
    const { transport } = answering(
      Response.json({ running: false, inFlight: true }),
    );

    expect(await probeServer(23500, transport, HELD)).toMatchObject({
      running: false,
      inFlight: true,
    });
  });

  test("reads that nothing lives", async () => {
    const { transport } = answering(
      Response.json({ running: false, inFlight: false }),
    );

    expect(await probeServer(23500, transport, HELD)).toMatchObject({
      inFlight: false,
    });
  });

  test("takes a run in progress as in flight when an old server does not tell inFlight", async () => {
    const { transport } = answering(Response.json({ running: true }));

    expect(await probeServer(23500, transport, HELD)).toMatchObject({
      inFlight: true,
    });
  });

  test("takes no run as not in flight when an old server does not tell inFlight", async () => {
    const { transport } = answering(Response.json({ running: false }));

    expect(await probeServer(23500, transport, HELD)).toMatchObject({
      inFlight: false,
    });
  });

  test("drops a version that has the wrong shape", async () => {
    const { transport } = answering(
      Response.json({
        running: false,
        version: { tag: "not a tag \u001b[31m", commit: "xyz" },
      }),
    );

    expect(await probeServer(23500, transport, HELD)).toEqual({
      kind: "factory",
      running: false,
      inFlight: false,
      tag: undefined,
      commit: undefined,
    });
  });

  test("says error when the connection fails after it was made", async () => {
    const { transport } = answering(new Error("reset"));

    expect(await probeServer(23500, transport, HELD)).toEqual({
      kind: "unknown",
      reason: "error",
    });
  });

  test.each([
    ["a server error", Response.json(BODY, { status: 500 })],
    ["a bad gateway", new Response("x", { status: 502 })],
    ["an unavailable server", new Response("x", { status: 503 })],
  ])(
    "says error for %s, because it may be a busy factory server",
    async (_case, response) => {
      const { transport } = answering(response);

      expect(await probeServer(23500, transport, HELD)).toEqual({
        kind: "unknown",
        reason: "error",
      });
    },
  );

  test.each([
    ["a not found", Response.json(BODY, { status: 404 })],
    ["a forbidden", new Response("x", { status: 403 })],
    ["an answer that is not the factory", Response.json({ hello: "world" })],
    [
      "an old answer without the run",
      Response.json({ version: { tag: null, commit: null } }),
    ],
    ["an answer that is not JSON", new Response("<html>")],
    ["an empty answer", new Response("")],
  ])(
    "says not-factory for %s, because it clearly is not one",
    async (_case, response) => {
      const { transport } = answering(response);

      expect(await probeServer(23500, transport, HELD)).toEqual({
        kind: "unknown",
        reason: "not-factory",
      });
    },
  );

  test("tells a refused access key from another server", async () => {
    const { transport } = answering(
      Response.json({ error: "Unauthorized" }, { status: 401 }),
    );

    expect(await probeServer(23500, transport, HELD)).toEqual({
      kind: "unknown",
      reason: "unauthorized",
    });
  });

  test("tells a timeout from other trouble", async () => {
    const transport: Transport = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(init.signal?.reason),
        );
      });

    expect(
      await probeServer(23500, transport, { ...HELD, timeoutMs: 10 }),
    ).toEqual({ kind: "unknown", reason: "timeout" });
    // 渡した時間を使わなければ、既定の時間切れ(8秒)で同じ結果になる。それより短く決めて、落ちるようにする。
  }, 6000);

  test("waits longer than the server may hold the answer back", () => {
    // サーバーは、ログインの状態を読む間、答えを5秒まで待たせることがある。
    expect(PROBE_TIMEOUT_MS).toBe(8000);
  });

  test("uses the default wait when none is given", async () => {
    let seen: AbortSignal | null | undefined;
    const transport: Transport = async (_input, init) => {
      seen = init?.signal;
      return Response.json(BODY);
    };
    await probeServer(23500, transport, HELD);

    expect(seen?.aborted).toBe(false);
  });
});
