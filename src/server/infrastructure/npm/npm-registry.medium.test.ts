import { afterEach, describe, expect, test } from "bun:test";

import type { PackageLookup } from "@/server/domain/added-dependencies";
import {
  createNpmRegistry,
  MAX_PACKUMENT_BYTES,
  NPM_REGISTRY_URL,
  type RegistryTransport,
} from "@/server/infrastructure/npm/npm-registry";

// 偽のレジストリは、手元のポートで受ける。実物のレジストリには出ない。
const TIMEOUT_MS = 5_000;

// 終わらない合図。
const NEVER = new AbortController().signal;

const servers: ReturnType<typeof Bun.serve>[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.stop(true)));
});

type Handler = (request: Request) => Response | Promise<Response>;

function serve(handler: Handler): string {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: handler });
  servers.push(server);
  return `http://127.0.0.1:${server.port}`;
}

function packument(overrides: Record<string, unknown> = {}): Response {
  return Response.json({
    name: "foo",
    "dist-tags": { latest: "1.2.0", next: "2.0.0-beta.1" },
    versions: {
      "1.0.0": {},
      "1.1.0": {},
      "1.2.0": {},
      "2.0.0-beta.1": {},
      "9.0.0": {},
    },
    time: {
      created: "2026-12-10T00:00:00.000Z",
      modified: "2026-12-16T00:00:00.000Z",
      "1.0.0": "2026-12-10T00:00:00.000Z",
      "1.1.0": "2026-12-12T00:00:00.000Z",
      "1.2.0": "2026-12-15T00:00:00.000Z",
      "2.0.0-beta.1": "2026-12-16T00:00:00.000Z",
      "9.0.0": "2026-12-16T12:00:00.000Z",
    },
    ...overrides,
  });
}

function lookup(
  baseUrl: string,
  name = "foo",
  range = "^1.0.0",
  options: {
    timeoutMs?: number;
    maxBytes?: number;
    signal?: AbortSignal;
  } = {},
): Promise<PackageLookup> {
  const { signal = NEVER, ...registryOptions } = options;
  return createNpmRegistry({
    baseUrl,
    timeoutMs: TIMEOUT_MS,
    ...registryOptions,
  }).lookup(name, range, signal);
}

describe("createNpmRegistry", () => {
  test("reads the first publish time", async () => {
    const url = serve(() => packument());

    const result = await lookup(url);

    expect(
      result.kind === "found" && result.firstPublishedAt.toISOString(),
    ).toBe("2026-12-10T00:00:00.000Z");
  });

  test("picks the newest version that satisfies the range", async () => {
    const url = serve(() => packument());

    const result = await lookup(url, "foo", "^1.0.0");

    expect(result.kind === "found" && result.matchingVersion?.version).toBe(
      "1.2.0",
    );
  });

  test("reads the publish time of the matching version", async () => {
    const url = serve(() => packument());

    const result = await lookup(url, "foo", "~1.1.0");

    expect(
      result.kind === "found" &&
        result.matchingVersion?.publishedAt.toISOString(),
    ).toBe("2026-12-12T00:00:00.000Z");
  });

  test("compares versions numerically, not as text", async () => {
    const url = serve(() =>
      packument({
        versions: { "1.10.0": {}, "1.9.0": {} },
        time: {
          created: "2026-12-10T00:00:00.000Z",
          "1.9.0": "2026-12-10T00:00:00.000Z",
          "1.10.0": "2026-12-11T00:00:00.000Z",
        },
      }),
    );

    const result = await lookup(url, "foo", "^1.0.0");

    expect(result.kind === "found" && result.matchingVersion?.version).toBe(
      "1.10.0",
    );
  });

  test("resolves a dist-tag through dist-tags", async () => {
    const url = serve(() => packument());

    const result = await lookup(url, "foo", "next");

    expect(result.kind === "found" && result.matchingVersion?.version).toBe(
      "2.0.0-beta.1",
    );
  });

  test("resolves a range of any version to the newest stable version", async () => {
    const url = serve(() => packument());

    const result = await lookup(url, "foo", "*");

    expect(result.kind === "found" && result.matchingVersion?.version).toBe(
      "9.0.0",
    );
  });

  test("does not match a name that only exists as an inherited property", async () => {
    const url = serve(() => packument());

    const result = await lookup(url, "foo", "constructor");

    expect(result.kind === "found" && result.matchingVersion).toBeUndefined();
  });

  test("reports no matching version when the range matches nothing", async () => {
    const url = serve(() => packument());

    const result = await lookup(url, "foo", "^7.0.0");

    expect(result.kind === "found" && result.matchingVersion).toBeUndefined();
  });

  test("reports that the range could not be read, not that no version matches, for text that is not a range", async () => {
    const url = serve(() => packument());

    const result = await lookup(url, "foo", "not a range");

    expect(result.kind === "found" && result.rangeUnreadable).toBe(true);
  });

  test("reports that the range could not be read for a range over the length cap", async () => {
    const url = serve(() => packument());

    const result = await lookup(url, "foo", `^${"1".repeat(300)}`);

    expect(result.kind === "found" && result.rangeUnreadable).toBe(true);
  });

  test("reports that the range could not be read for a name that is only an inherited property", async () => {
    const url = serve(() => packument());

    const result = await lookup(url, "foo", "constructor");

    expect(result.kind === "found" && result.rangeUnreadable).toBe(true);
  });

  test("does not say that the range could not be read when it matches nothing", async () => {
    const url = serve(() => packument());

    const result = await lookup(url, "foo", "^7.0.0");

    expect(result.kind === "found" && result.rangeUnreadable).toBeFalsy();
  });

  test("skips a version that has no publish time", async () => {
    const url = serve(() =>
      packument({
        versions: { "1.0.0": {}, "1.1.0": {} },
        time: {
          created: "2026-12-10T00:00:00.000Z",
          "1.0.0": "2026-12-10T00:00:00.000Z",
          "1.1.0": "not a date",
        },
      }),
    );

    const result = await lookup(url, "foo", "^1.0.0");

    expect(result.kind === "found" && result.matchingVersion?.version).toBe(
      "1.0.0",
    );
  });

  test("reports found without a matching version when the record has no versions", async () => {
    const url = serve(() =>
      packument({ versions: undefined, "dist-tags": undefined }),
    );

    const result = await lookup(url, "foo", "^1.0.0");

    expect(result.kind === "found" && result.matchingVersion).toBeUndefined();
  });

  describe("the range check", () => {
    // 範囲として読める書き方は、版を選ぶ。
    test.each([
      ["a spaced operator", ">= 1.2.0", "9.0.0"],
      ["a hyphen range", "1.0.0 - 1.1.0", "1.1.0"],
      ["an or of two ranges", "^7.0.0 || ~1.1.0", "1.1.0"],
      ["a space-separated pair", ">=1.0.0 <1.2.0", "1.1.0"],
      ["a tilde range", "~1.1.0", "1.1.0"],
      ["a wildcard minor", "1.x", "1.2.0"],
      ["a version with a v", "v1.1.0", "1.1.0"],
      ["an empty alternative", "^1.0.0 ||", "9.0.0"],
      ["only an or", "||", "9.0.0"],
      ["an empty range", "", "9.0.0"],
    ])("reads %s", async (_case, range, expected) => {
      const url = serve(() => packument());

      const result = await lookup(url, "foo", range);

      expect(result.kind === "found" && result.matchingVersion?.version).toBe(
        expected,
      );
    });

    // 範囲として読めない書き方は、どの版にも合わないとは言わず、読めなかったと言う。
    test.each([
      ["a lone operator", ">="],
      ["a dangling hyphen", "1.0.0 -"],
      ["a hyphen after an operator version", ">=1.0.0 - 1.1.0"],
      ["a trailing symbol", "1.0.0 !"],
      ["a prerelease without three numbers", "3-rc.1"],
      ["a wildcard with a prerelease", "x-a"],
      ["a leading zero", "01"],
    ])("reports that it could not read %s", async (_case, range) => {
      const url = serve(() => packument());

      const result = await lookup(url, "foo", range);

      expect(result.kind === "found" && result.rangeUnreadable).toBe(true);
    });

    // 空白を詰めた、読めない範囲。正規表現が重なると、指数的に遅くなる形。
    const ADVERSARIAL = [
      `${"1" + " ".repeat(18)}`.repeat(7) + "!",
      `${">=" + " ".repeat(30)}`.repeat(5) + "!",
      " ".repeat(190) + "!",
      "1".repeat(190) + "!",
    ];

    test.each(ADVERSARIAL.map((range, i) => [i, range] as const))(
      "reports that it could not read the adversarial range %d",
      async (_i, range) => {
        const url = serve(() => packument());

        const result = await lookup(url, "foo", range);

        expect(result.kind === "found" && result.rangeUnreadable).toBe(true);
      },
    );

    test("answers the adversarial ranges in a short time", async () => {
      const url = serve(() => packument());
      const started = performance.now();

      for (const range of ADVERSARIAL) await lookup(url, "foo", range);

      expect(performance.now() - started).toBeLessThan(1_000);
    });
  });

  test("skips a version key that is not a version", async () => {
    const url = serve(() =>
      packument({
        versions: { garbage: {}, "1.2.3.4": {}, "1.1.0": {}, "": {} },
        "dist-tags": {},
        time: {
          created: "2026-12-10T00:00:00.000Z",
          garbage: "2026-12-10T00:00:00.000Z",
          "1.2.3.4": "2026-12-10T00:00:00.000Z",
          "1.1.0": "2026-12-12T00:00:00.000Z",
        },
      }),
    );

    const result = await lookup(url, "foo", "*");

    expect(result.kind === "found" && result.matchingVersion?.version).toBe(
      "1.1.0",
    );
  });

  test("skips a dist-tag that points to a value that is not a version", async () => {
    const url = serve(() =>
      packument({
        "dist-tags": { latest: "garbage" },
        time: {
          created: "2026-12-10T00:00:00.000Z",
          garbage: "2026-12-10T00:00:00.000Z",
        },
      }),
    );

    const result = await lookup(url, "foo", "latest");

    expect(result.kind === "found" && result.matchingVersion).toBeUndefined();
  });

  test.each([
    ["a slash path", "foo/bar"],
    ["a parent segment", ".."],
    ["a query", "foo?x=1"],
    ["an escaped slash", "foo%2Fbar"],
    ["an empty name", ""],
  ])(
    "refuses a name with %s without sending a request",
    async (_case, name) => {
      let requests = 0;
      const url = serve(() => {
        requests += 1;
        return packument();
      });

      const result = await lookup(url, name);

      expect([result, requests]).toEqual([
        { kind: "unknown", reason: "invalid_name" },
        0,
      ]);
    },
  );

  test("reports a package the registry does not have", async () => {
    const url = serve(() => new Response("{}", { status: 404 }));

    expect(await lookup(url)).toEqual({ kind: "missing" });
  });

  test("sends a scoped name with the slash escaped", async () => {
    let seen = "";
    const url = serve((request) => {
      seen = request.url;
      return packument();
    });

    await lookup(url, "@scope/foo");

    expect(new URL(seen).pathname).toBe("/@scope%2Ffoo");
  });

  test("sends only a generic user agent and no credentials", async () => {
    let seen = new Headers();
    const url = serve((request) => {
      seen = request.headers;
      return packument();
    });

    await lookup(url);

    expect([
      seen.get("user-agent"),
      seen.get("authorization"),
      seen.get("cookie"),
    ]).toEqual(["afk-factory", null, null]);
  });

  test("ignores a trailing slash of the base URL", async () => {
    let seen = "";
    const url = serve((request) => {
      seen = request.url;
      return packument();
    });

    await lookup(`${url}/`);

    expect(new URL(seen).pathname).toBe("/foo");
  });

  test.each([
    ["a server error", 500],
    ["a forbidden answer", 403],
    ["a rate limit", 429],
  ])("reports %s as an unexpected status", async (_case, status) => {
    const url = serve(() => new Response("no", { status }));

    expect(await lookup(url)).toEqual({ kind: "unknown", reason: "status" });
  });

  test("reports a redirect as a failure without following it", async () => {
    let followed = false;
    const target = serve(() => {
      followed = true;
      return packument();
    });
    const url = serve(() => Response.redirect(`${target}/foo`, 302));

    await lookup(url);

    expect(followed).toBe(false);
  });

  test.each([301, 302, 307, 308])(
    "reports a %d redirect as an unexpected status",
    async (status) => {
      const target = serve(() => packument());
      const url = serve(() => Response.redirect(`${target}/foo`, status));

      expect(await lookup(url)).toEqual({ kind: "unknown", reason: "status" });
    },
  );

  test("reports a slow answer as a timeout", async () => {
    const url = serve(async () => {
      await Bun.sleep(300);
      return packument();
    });

    expect(await lookup(url, "foo", "^1", { timeoutMs: 50 })).toEqual({
      kind: "unknown",
      reason: "timeout",
    });
  });

  test("stops at the signal of the caller before its own timeout", async () => {
    const url = serve(async () => {
      await Bun.sleep(300);
      return packument();
    });

    expect(
      await lookup(url, "foo", "^1", { signal: AbortSignal.timeout(50) }),
    ).toEqual({ kind: "unknown", reason: "timeout" });
  });

  test("reports a signal that is aborted for another reason as a network failure", async () => {
    const url = serve(() => packument());
    const controller = new AbortController();
    controller.abort();

    expect(
      await lookup(url, "foo", "^1", { signal: controller.signal }),
    ).toEqual({ kind: "unknown", reason: "network" });
  });

  test("reports a slow body as a timeout", async () => {
    const url = serve(
      () =>
        new Response(
          new ReadableStream({
            async start(controller) {
              controller.enqueue(new TextEncoder().encode("{"));
              await Bun.sleep(300);
              controller.close();
            },
          }),
        ),
    );

    expect(await lookup(url, "foo", "^1", { timeoutMs: 50 })).toEqual({
      kind: "unknown",
      reason: "timeout",
    });
  });

  test("reports a closed port as a network failure", async () => {
    const url = serve(() => packument());
    await Promise.all(servers.splice(0).map((server) => server.stop(true)));

    expect(await lookup(url)).toEqual({ kind: "unknown", reason: "network" });
  });

  test("reports a body that is not JSON as unreadable", async () => {
    const url = serve(() => new Response("<html>"));

    expect(await lookup(url)).toEqual({
      kind: "unknown",
      reason: "unreadable",
    });
  });

  test("reports a record without the time map as unreadable", async () => {
    const url = serve(() => Response.json({ versions: {} }));

    expect(await lookup(url)).toEqual({
      kind: "unknown",
      reason: "unreadable",
    });
  });

  test("reports a record without a creation time as unreadable", async () => {
    const url = serve(() => Response.json({ time: { modified: "x" } }));

    expect(await lookup(url)).toEqual({
      kind: "unknown",
      reason: "unreadable",
    });
  });

  test("reports a body over the cap, declared by its length, as too large", async () => {
    const url = serve(() => new Response("x".repeat(2_000)));

    expect(await lookup(url, "foo", "^1", { maxBytes: 1_000 })).toEqual({
      kind: "unknown",
      reason: "too_large",
    });
  });

  test("reports a streamed body over the cap as too large", async () => {
    const url = serve(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("x".repeat(600)));
              controller.enqueue(new TextEncoder().encode("x".repeat(600)));
              controller.close();
            },
          }),
        ),
    );

    expect(await lookup(url, "foo", "^1", { maxBytes: 1_000 })).toEqual({
      kind: "unknown",
      reason: "too_large",
    });
  });

  test("reads a multibyte body split across chunks", async () => {
    const bytes = new TextEncoder().encode(
      JSON.stringify({
        time: { created: "2026-12-10T00:00:00.000Z" },
        name: "日本",
      }),
    );
    const url = serve(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              // 日本語の文字の途中で切る。
              const cut = bytes.length - 6;
              controller.enqueue(bytes.slice(0, cut));
              controller.enqueue(bytes.slice(cut));
              controller.close();
            },
          }),
        ),
    );

    expect((await lookup(url)).kind).toBe("found");
  });
});

describe("createNpmRegistry with a transport", () => {
  function withTransport(transport: RegistryTransport) {
    return createNpmRegistry({ timeoutMs: TIMEOUT_MS, transport });
  }

  test("asks the public registry by default", async () => {
    const seen: string[] = [];

    await withTransport((input) => {
      seen.push(input);
      return Promise.resolve(new Response(null, { status: 404 }));
    }).lookup("left-pad", "^1", NEVER);

    expect(seen).toEqual([`${NPM_REGISTRY_URL}/left-pad`]);
  });

  test("reports a missing package whose answer has no body", async () => {
    const registry = withTransport(() =>
      Promise.resolve(new Response(null, { status: 404 })),
    );

    expect(await registry.lookup("foo", "^1", NEVER)).toEqual({
      kind: "missing",
    });
  });

  test("reports an unexpected status whose answer has no body", async () => {
    const registry = withTransport(() =>
      Promise.resolve(new Response(null, { status: 502 })),
    );

    expect(await registry.lookup("foo", "^1", NEVER)).toEqual({
      kind: "unknown",
      reason: "status",
    });
  });

  test("reports an empty answer as unreadable", async () => {
    const registry = withTransport(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );

    expect(await registry.lookup("foo", "^1", NEVER)).toEqual({
      kind: "unknown",
      reason: "unreadable",
    });
  });

  test("reports a transport that throws as a network failure", async () => {
    const registry = withTransport(() => Promise.reject(new Error("down")));

    expect(await registry.lookup("foo", "^1", NEVER)).toEqual({
      kind: "unknown",
      reason: "network",
    });
  });

  test("caps the answer at 32 MiB by default", () => {
    expect(MAX_PACKUMENT_BYTES).toBe(32 * 1024 * 1024);
  });
});

describe("readRecord", () => {
  function readRecord(baseUrl: string, ranges: readonly string[]) {
    return createNpmRegistry({ baseUrl, timeoutMs: TIMEOUT_MS }).readRecord(
      "foo",
      ranges,
      NEVER,
    );
  }

  // 範囲ごとに選んだ版。
  async function versionsOf(baseUrl: string, ranges: readonly string[]) {
    const result = await readRecord(baseUrl, ranges);
    return result.kind === "found"
      ? result.versions.map((manifest) => manifest?.version ?? null)
      : result;
  }

  test("picks the named version, then the newest that satisfies the range", async () => {
    const url = serve(() => packument());

    expect(
      await versionsOf(url, ["^1.1.0", "^1", "next", "^1.0.5", "^7.0.0", "?"]),
    ).toEqual(["1.1.0", "1.2.0", "2.0.0-beta.1", "1.2.0", null, null]);
  });

  test("reads the fields of the latest version", async () => {
    const url = serve(() =>
      packument({
        versions: {
          "1.2.0": {
            deprecated: "Use bar.",
            engines: { node: ">=20", bad: 1 },
            exports: { ".": "./index.js", "./a": null },
            peerDependencies: { hono: "^5" },
          },
        },
      }),
    );
    const result = await readRecord(url, []);

    expect(result.kind === "found" && result.latest).toEqual({
      version: "1.2.0",
      publishedAt: new Date("2026-12-15T00:00:00.000Z"),
      deprecated: "Use bar.",
      engines: new Map([["node", ">=20"]]),
      entries: [
        { key: ".", blocked: false },
        { key: "./a", blocked: true },
      ],
      peers: new Map([["hono", "^5"]]),
    });
  });

  test.each([
    ["an empty text", "", null],
    ["false", false, null],
    ["true", true, ""],
    ["a value of another shape", 1, null],
  ])("reads a deprecation of %s", async (_case, deprecated, expected) => {
    const url = serve(() =>
      packument({ versions: { "1.2.0": { deprecated } } }),
    );
    const result = await readRecord(url, []);

    expect(result.kind === "found" && result.latest?.deprecated).toBe(expected);
  });

  test("reads a version without a publish time that the range names", async () => {
    const url = serve(() =>
      packument({ versions: { "1.0.5": { engines: ["node"] } } }),
    );
    const result = await readRecord(url, ["1.0.5"]);

    expect(result.kind === "found" && result.versions).toEqual([
      {
        version: "1.0.5",
        publishedAt: null,
        deprecated: null,
        engines: new Map(),
        entries: null,
        peers: new Map(),
      },
    ]);
  });

  test("returns no manifest for a version whose record is not a table", async () => {
    const url = serve(() => packument({ versions: { "1.2.0": "x" } }));

    expect(await versionsOf(url, ["1.2.0"])).toEqual([null]);
  });

  test("reads a record without versions and tags", async () => {
    const url = serve(() =>
      packument({ versions: undefined, "dist-tags": undefined }),
    );

    expect(await readRecord(url, ["^1"])).toEqual({
      kind: "found",
      versions: [null],
      latest: null,
    });
  });

  test("reports a body that is not JSON as unreadable", async () => {
    const url = serve(() => new Response("<html>"));

    expect(await readRecord(url, ["^1"])).toEqual({
      kind: "unknown",
      reason: "unreadable",
    });
  });

  test("reports a package the registry does not have", async () => {
    const url = serve(() => new Response("{}", { status: 404 }));

    expect(await readRecord(url, ["^1"])).toEqual({ kind: "missing" });
  });
});
