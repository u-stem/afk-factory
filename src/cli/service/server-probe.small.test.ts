import { describe, expect, test } from "bun:test";

import type { Transport } from "@/cli/client";
import { probeServer } from "@/cli/service/server-probe";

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

const BODY = {
  running: true,
  version: { tag: "v0.2.0", commit: "abcdef1234567890" },
};

describe("probeServer", () => {
  test("asks the factory route of the port on the loopback address", async () => {
    const { transport, urls } = answering(Response.json(BODY));

    await probeServer(23500, transport);

    expect(urls).toEqual(["http://127.0.0.1:23500/api/factory"]);
  });

  test("reads the run, the tag and the commit", async () => {
    const { transport } = answering(Response.json(BODY));

    expect(await probeServer(23500, transport)).toEqual({
      running: true,
      tag: "v0.2.0",
      commit: "abcdef1234567890",
    });
  });

  test("reads a server that does not tell its version", async () => {
    const { transport } = answering(Response.json({ running: false }));

    expect(await probeServer(23500, transport)).toEqual({
      running: false,
      tag: undefined,
      commit: undefined,
    });
  });

  test("drops a version that has the wrong shape", async () => {
    const { transport } = answering(
      Response.json({
        running: false,
        version: { tag: "not a tag \u001b[31m", commit: "xyz" },
      }),
    );

    expect(await probeServer(23500, transport)).toEqual({
      running: false,
      tag: undefined,
      commit: undefined,
    });
  });

  test("gives nothing when the connection fails", async () => {
    const { transport } = answering(new Error("refused"));

    expect(await probeServer(23500, transport)).toBeUndefined();
  });

  test("gives nothing for an error status", async () => {
    const { transport } = answering(Response.json(BODY, { status: 500 }));

    expect(await probeServer(23500, transport)).toBeUndefined();
  });

  test("gives nothing for an answer that is not the factory", async () => {
    const { transport } = answering(Response.json({ hello: "world" }));

    expect(await probeServer(23500, transport)).toBeUndefined();
  });

  test("gives nothing for an answer that is not JSON", async () => {
    const { transport } = answering(new Response("<html>"));

    expect(await probeServer(23500, transport)).toBeUndefined();
  });

  test("gives nothing when the server does not answer in time", async () => {
    const transport: Transport = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new Error("timeout")),
        );
      });

    expect(await probeServer(23500, transport, 10)).toBeUndefined();
  });
});
