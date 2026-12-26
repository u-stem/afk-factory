import { describe, expect, test } from "bun:test";

import {
  createBodyLimit,
  isImageUpload,
} from "@/server/presentation/body-limit";
import { MAX_REQUEST_BODY_BYTES } from "@/server/presentation/request-limits";

const URL_BASE = "http://127.0.0.1:3000";

// 長さを名乗らず、`sizes` の大きさのかたまりを順に送る要求。読まれたかたまりの数を数える。
function unsized(sizes: readonly number[], init: RequestInit = {}) {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const size = sizes[sent];
        if (size === undefined) {
          controller.close();
          return;
        }
        sent += 1;
        controller.enqueue(new Uint8Array(size).fill(97));
      },
    },
    { highWaterMark: 0 },
  );
  const request = new Request(`${URL_BASE}/mcp`, {
    method: "POST",
    ...init,
    body,
  });
  return { request, sentCount: () => sent };
}

function sized(length: number, path = "/api/work-items") {
  return new Request(`${URL_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Length": String(length) },
    body: "x",
  });
}

// 渡された本文の長さを答える入口を包む。
async function answer(request: Request): Promise<string | number> {
  const { limit } = createBodyLimit();
  const response = await limit(
    async (passed) => new Response(String((await passed.bytes()).length)),
  )(request);
  return response.status === 200 ? await response.text() : response.status;
}

describe("createBodyLimit", () => {
  test("refuses a length over the limit without calling the entry", async () => {
    expect(await answer(sized(MAX_REQUEST_BODY_BYTES + 1))).toBe(413);
  });

  test("passes the very request whose length is the limit", async () => {
    const { limit } = createBodyLimit();
    const request = sized(MAX_REQUEST_BODY_BYTES);
    const passed: Request[] = [];
    await limit((given) => {
      passed.push(given);
      return new Response();
    })(request);

    expect(passed[0]).toBe(request);
  });

  test("passes a large request with images", async () => {
    expect(
      await answer(
        sized(MAX_REQUEST_BODY_BYTES + 1, "/api/work-items/with-images"),
      ),
    ).toBe("1");
  });

  test("passes a request without a body", async () => {
    expect(await answer(new Request(`${URL_BASE}/api/factory`))).toBe("0");
  });

  test("passes the whole body of the limit when its length is unknown", async () => {
    const { request } = unsized([MAX_REQUEST_BODY_BYTES - 1, 1]);

    expect(await answer(request)).toBe(String(MAX_REQUEST_BODY_BYTES));
  });

  test("passes the pieces of a body of unknown length in their order", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("ab"));
        controller.enqueue(new TextEncoder().encode("cd"));
        controller.close();
      },
    });
    const response = await createBodyLimit().limit(
      async (passed) => new Response(await passed.text()),
    )(new Request(`${URL_BASE}/mcp`, { method: "POST", body }));

    expect(await response.text()).toBe("abcd");
  });

  test("stops reading a body of unknown length once it is over the limit", async () => {
    const { request, sentCount } = unsized([MAX_REQUEST_BODY_BYTES, 1, 1, 1]);

    expect([await answer(request), sentCount()]).toEqual([413, 2]);
  });

  test("does not trust a length that comes with a transfer encoding", async () => {
    const { request } = unsized([MAX_REQUEST_BODY_BYTES, 1], {
      headers: { "Content-Length": "1", "Transfer-Encoding": "chunked" },
    });

    expect(await answer(request)).toBe(413);
  });

  test("answers 400 when the sender stops in the middle", async () => {
    const body = new ReadableStream<Uint8Array>({
      pull: (controller) => controller.error(new Error("gone")),
    });

    expect(
      await answer(new Request(`${URL_BASE}/mcp`, { method: "POST", body })),
    ).toBe(400);
  });

  test("keeps the method, the headers and the abort signal of a request that it reads", async () => {
    const abort = new AbortController();
    const { limit } = createBodyLimit();
    const { request } = unsized([1], {
      method: "PUT",
      headers: { Authorization: "Bearer key" },
      signal: abort.signal,
    });
    const passed: Request[] = [];
    await limit((given) => {
      passed.push(given);
      return new Response();
    })(request);
    abort.abort();

    expect(
      passed.map(({ url, method, headers, signal }) => [
        url,
        method,
        headers.get("Authorization"),
        signal.aborted,
      ]),
    ).toEqual([[`${URL_BASE}/mcp`, "PUT", "Bearer key", true]]);
  });

  // `server.timeout` は、Bun が渡した要求にしか効かない。組み直した要求を渡しても、例外にならず、何も起きない。
  test.each([
    ["built again", unsized([1]).request],
    ["passed as it is", sized(1)],
  ])(
    "lifts the idle timeout of the request that came from the server (%s)",
    async (_case, request) => {
      const { limit, liftIdleTimeout } = createBodyLimit();
      const lifted: { request: Request; seconds: number }[] = [];
      const server = {
        timeout: (given: Request, seconds: number) => {
          lifted.push({ request: given, seconds });
        },
      };
      await limit((given) => {
        liftIdleTimeout(server, given);
        return new Response();
      })(request);

      expect(lifted.map(({ seconds }) => seconds)).toEqual([0]);
      expect(lifted[0]?.request).toBe(request);
    },
  );
});

test.each([
  ["POST", "/api/work-items/with-images", true],
  ["POST", "/api/work-items/with-images?x=1", true],
  ["PUT", "/api/work-items/with-images", false],
  ["POST", "/api/work-items/with-images/", false],
  ["POST", "/api/work-items", false],
  ["POST", "/mcp", false],
])(
  "isImageUpload tells the one route that takes images (%s %s)",
  (method, path, expected) => {
    expect(isImageUpload(method, `${URL_BASE}${path}`)).toBe(expected);
  },
);
