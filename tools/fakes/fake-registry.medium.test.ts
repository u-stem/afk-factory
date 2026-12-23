import { afterEach, describe, expect, test } from "bun:test";

import { createNpmRegistry } from "@/server/infrastructure/npm/npm-registry";

import {
  assertNoOutsideRequests,
  type FakeRegistry,
  type NetworkGuard,
  startFakeRegistry,
  startNetworkGuard,
} from "./fake-registry";

const stops: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

function registry(): FakeRegistry {
  const started = startFakeRegistry();
  stops.push(started.stop);
  return started;
}

async function guard(): Promise<NetworkGuard> {
  const started = await startNetworkGuard();
  stops.push(started.stop);
  return started;
}

describe("the fake registry", () => {
  test("answers a lookup with a package that is years old", async () => {
    const fake = registry();
    const lookup = createNpmRegistry({ timeoutMs: 5000, baseUrl: fake.url });

    const result = await lookup.lookup(
      "zod",
      "^4.0.0",
      new AbortController().signal,
    );

    expect(result).toEqual(
      expect.objectContaining({
        kind: "found",
        firstPublishedAt: new Date("2015-01-01T00:00:00.000Z"),
      }),
    );
  });

  test("answers with a version that matches the range", async () => {
    const fake = registry();
    const lookup = createNpmRegistry({ timeoutMs: 5000, baseUrl: fake.url });

    const result = await lookup.lookup(
      "zod",
      "^4.0.0",
      new AbortController().signal,
    );

    expect(result).toMatchObject({
      matchingVersion: { version: "4.0.0" },
    });
  });

  test("answers for a scoped name", async () => {
    const fake = registry();
    const lookup = createNpmRegistry({ timeoutMs: 5000, baseUrl: fake.url });

    await lookup.lookup("@acme/x", "^1", new AbortController().signal);

    expect(fake.requested).toEqual(["@acme/x"]);
  });

  test("answers the same way every time", async () => {
    const fake = registry();
    const lookup = createNpmRegistry({ timeoutMs: 5000, baseUrl: fake.url });
    const signal = new AbortController().signal;

    const first = await lookup.lookup("zod", "^4.0.0", signal);
    const second = await lookup.lookup("zod", "^4.0.0", signal);

    expect(second).toEqual(first);
  });
});

// 子の Bun に、見張りを経由先にして、URL を1つ引かせる。
async function fetchInChild(guardUrl: string, url: string): Promise<void> {
  const child = Bun.spawn(
    [
      process.execPath,
      "-e",
      `await fetch(${JSON.stringify(url)}).catch(() => undefined);`,
    ],
    {
      env: {
        PATH: process.env["PATH"] ?? "",
        HTTP_PROXY: guardUrl,
        HTTPS_PROXY: guardUrl,
        NO_PROXY: "127.0.0.1,localhost,[::1],::1",
      },
      stdout: "ignore",
      stderr: "ignore",
    },
  );
  await child.exited;
}

describe("the network guard", () => {
  test("has seen nothing when nothing was asked", async () => {
    const watching = await guard();

    expect(watching.attempts).toEqual([]);
  });

  // 宛先は、予約された `.invalid` のホストにする。Bun が経由先の指定を無視しても、本物のサーバーには届かない。
  test("sees an https request that goes out", async () => {
    const watching = await guard();

    await fetchInChild(watching.url, "https://nonexistent-host.invalid/zod");

    expect(watching.attempts).toEqual([
      "CONNECT nonexistent-host.invalid:443 HTTP/1.1",
    ]);
  });

  test("sees an http request that goes out", async () => {
    const watching = await guard();

    await fetchInChild(watching.url, "http://nonexistent-host.invalid/zod");

    expect(watching.attempts).toEqual([
      "GET http://nonexistent-host.invalid/zod HTTP/1.1",
    ]);
  });

  test("does not see a request for the fake registry", async () => {
    const watching = await guard();
    const fake = registry();

    await fetchInChild(watching.url, `${fake.url}/zod`);

    expect(watching.attempts).toEqual([]);
  });

  test("lets the fake registry answer even when a proxy is set in the environment", async () => {
    const watching = await guard();
    const fake = registry();

    await fetchInChild(watching.url, `${fake.url}/zod`);

    expect(fake.requested).toEqual(["zod"]);
  });
});

describe("assertNoOutsideRequests", () => {
  test("passes when nothing reached the guard", async () => {
    const watching = await guard();

    expect(() => assertNoOutsideRequests(watching)).not.toThrow();
  });

  test("fails and names the request that reached the guard", async () => {
    const watching = await guard();
    await fetchInChild(watching.url, "https://nonexistent-host.invalid/zod");

    expect(() => assertNoOutsideRequests(watching)).toThrow(
      "CONNECT nonexistent-host.invalid:443 HTTP/1.1",
    );
  });
});
