import { describe, expect, test } from "bun:test";

import { withAccessKey } from "@/cli/access-key";
import type { Transport } from "@/cli/client";

const KEY = "a".repeat(43);

// 偽の送り先と偽の鍵。送った指定と、鍵を読んだポートを記録する。
function setUp(key: string | undefined = KEY) {
  const sent: (RequestInit | undefined)[] = [];
  const ports: number[] = [];
  const transport: Transport = async (_input, init) => {
    sent.push(init);
    return new Response("");
  };
  const keyed = withAccessKey(transport, async (port) => {
    ports.push(port);
    return key;
  });
  const header = (name: string) => new Headers(sent[0]?.headers).get(name);
  return { keyed, sent, ports, header };
}

describe("withAccessKey", () => {
  test("sends the key as a bearer token", async () => {
    const { keyed, header } = setUp();

    await keyed("http://127.0.0.1:23500/api/factory");

    expect(header("Authorization")).toBe(`Bearer ${KEY}`);
  });

  test.each([
    ["a written port", "http://127.0.0.1:23999/api/factory", 23999],
    ["no port", "http://127.0.0.1/api/factory", 80],
  ])("reads the key of the port in the URL (%s)", async (_case, url, port) => {
    const { keyed, ports } = setUp();

    await keyed(url);

    expect(ports).toEqual([port]);
  });

  test.each([
    ["a URL", new URL("http://127.0.0.1:23500/api/factory")],
    ["a request", new Request("http://127.0.0.1:23500/api/factory")],
  ])("takes %s as the destination", async (_case, input) => {
    const { keyed, header } = setUp();

    await keyed(input);

    expect(header("Authorization")).toBe(`Bearer ${KEY}`);
  });

  test.each([
    ["another host", "http://example.com:23500/api/factory"],
    ["localhost", "http://localhost:23500/api/factory"],
    ["another address", "http://127.0.0.2:23500/api/factory"],
    ["IPv6", "http://[::1]:23500/api/factory"],
    ["a secure URL", "https://127.0.0.1:23500/api/factory"],
    ["a relative path", "/api/factory"],
  ])("does not read a key for %s", async (_case, url) => {
    const { keyed, ports } = setUp();

    await keyed(url);

    expect(ports).toEqual([]);
  });

  test("passes a request to another host on unchanged", async () => {
    const { keyed, sent } = setUp();
    const init = { method: "PUT" };

    await keyed("http://example.com/api/factory", init);

    expect(sent[0]).toBe(init);
  });

  test("sends the request as it is when there is no key", async () => {
    const sent: (RequestInit | undefined)[] = [];
    const keyed = withAccessKey(
      async (_input, init) => {
        sent.push(init);
        return new Response("");
      },
      async () => undefined,
    );
    const init = { method: "PUT" };

    await keyed("http://127.0.0.1:23500/api/factory", init);

    expect(sent[0]).toBe(init);
  });

  test("keeps the other headers", async () => {
    const { keyed, header } = setUp();

    await keyed("http://127.0.0.1:23500/api/factory", {
      headers: { "Content-Type": "application/json" },
    });

    expect(header("Content-Type")).toBe("application/json");
  });

  test("keeps the headers of a request object", async () => {
    const { keyed, header } = setUp();

    await keyed(
      new Request("http://127.0.0.1:23500/api/factory", {
        headers: { "Content-Type": "application/json" },
      }),
    );

    expect(header("Content-Type")).toBe("application/json");
  });

  test("keeps the rest of the options", async () => {
    const { keyed, sent } = setUp();

    await keyed("http://127.0.0.1:23500/api/factory", { method: "DELETE" });

    expect(sent[0]?.method).toBe("DELETE");
  });

  test.each([
    [
      "in the options",
      "http://127.0.0.1:23500/api/factory",
      { headers: { authorization: "Bearer mine" } },
    ],
    [
      "on the request",
      new Request("http://127.0.0.1:23500/api/factory", {
        headers: { Authorization: "Bearer mine" },
      }),
      undefined,
    ],
  ])(
    "does not overwrite a header the caller set (%s)",
    async (_case, input, init) => {
      const { keyed, ports } = setUp();

      await keyed(input, init);

      expect(ports).toEqual([]);
    },
  );

  test("does not let a redirect carry the key away", async () => {
    const { keyed, sent } = setUp();

    await keyed("http://127.0.0.1:23500/api/factory");

    expect(sent[0]?.redirect).toBe("manual");
  });

  test.each(["error", "follow"] as const)(
    "keeps the redirect rule of a request object (%s)",
    async (redirect) => {
      const { keyed, sent } = setUp();

      await keyed(
        new Request("http://127.0.0.1:23500/api/factory", { redirect }),
      );

      expect(sent[0]?.redirect).toBe(redirect);
    },
  );

  test("keeps the redirect rule of the caller", async () => {
    const { keyed, sent } = setUp();

    await keyed("http://127.0.0.1:23500/api/factory", { redirect: "error" });

    expect(sent[0]?.redirect).toBe("error");
  });
});
