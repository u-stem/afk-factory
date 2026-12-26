import { afterEach, describe, expect, spyOn, test } from "bun:test";

import { WORK_ITEM_IMAGE_LIMITS } from "@/server/domain/work-item-image";
import { createGithubImageFetcher } from "@/server/infrastructure/github-image-fetcher";

// 偽の GitHub は、手元のポートで受ける。本物には出ない。住所のホストは、見出しで伝える。
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2,
]);
const IMAGE = "https://private-user-images.githubusercontent.com/1/a.png?jwt=k";
const ASSET =
  "https://github.com/user-attachments/assets/00000000-1111-2222-3333-444444444444";

const servers: ReturnType<typeof Bun.serve>[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.stop(true)));
});

function setUp(
  handler: (request: Request, address: string) => Response | Promise<Response>,
  timeoutMs = 5_000,
) {
  const asked: string[] = [];
  const headers: Headers[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request) => {
      headers.push(request.headers);
      return handler(request, asked.at(-1) ?? "");
    },
  });
  servers.push(server);
  const fetcher = createGithubImageFetcher({
    timeoutMs,
    transport: (address, init) => {
      asked.push(address);
      return fetch(`http://127.0.0.1:${server.port}/`, init);
    },
  });
  return { asked, headers, fetcher };
}

function redirect(location: string): Response {
  return new Response(null, { status: 302, headers: { location } });
}

function sized(size: number): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(size);
  data.set(PNG);
  return data;
}

describe("createGithubImageFetcher", () => {
  test("takes an image, with the type of its bytes", async () => {
    const { fetcher } = setUp(
      () => new Response(PNG, { headers: { "content-type": "text/html" } }),
    );

    const result = await fetcher.fetch(IMAGE);

    expect(
      result.ok && [result.image.mediaType, [...result.image.data]],
    ).toEqual(["image/png", [...PNG]]);
  });

  test("sends no credentials", async () => {
    const { fetcher, headers } = setUp(() => new Response(PNG));

    await fetcher.fetch(IMAGE);

    expect(
      headers.map((sent) => [sent.get("authorization"), sent.get("cookie")]),
    ).toEqual([[null, null]]);
  });

  test("does not connect to an address that is not an attached image", async () => {
    const { asked, fetcher } = setUp(() => new Response(PNG));

    const result = await fetcher.fetch("https://example.com/a.png");

    expect({ asked, result }).toEqual({
      asked: [],
      result: { ok: false, reason: "fetch_failed" },
    });
  });

  test("follows a redirect to a host of images once", async () => {
    const { asked, fetcher } = setUp((_request, address) =>
      address === ASSET ? redirect(IMAGE) : new Response(PNG),
    );

    const result = await fetcher.fetch(ASSET);

    expect({ asked, ok: result.ok }).toEqual({
      asked: [ASSET, IMAGE],
      ok: true,
    });
  });

  test("does not follow a second redirect", async () => {
    const { asked, fetcher } = setUp(() => redirect(IMAGE));

    const result = await fetcher.fetch(ASSET);

    expect({ asked, ok: result.ok }).toEqual({
      asked: [ASSET, IMAGE],
      ok: false,
    });
  });

  test.each([
    ["another site", "https://example.com/a.png"],
    [
      "S3",
      "https://github-production-user-asset-6210df.s3.amazonaws.com/1/a.png",
    ],
    ["camo", "https://camo.githubusercontent.com/1/2"],
    ["the same path", "/user-attachments/assets/a"],
  ])("does not follow a redirect to %s", async (_case, location) => {
    const { asked, fetcher } = setUp(() => redirect(location));

    const result = await fetcher.fetch(ASSET);

    expect({ asked, result }).toEqual({
      asked: [ASSET],
      result: { ok: false, reason: "fetch_failed" },
    });
  });

  test("does not ask again when a redirect names no place", async () => {
    const { asked, fetcher } = setUp(() => new Response(null, { status: 302 }));

    const result = await fetcher.fetch(IMAGE);

    expect({ asked, result }).toEqual({
      asked: [IMAGE],
      result: { ok: false, reason: "fetch_failed" },
    });
  });

  test("does not take an answer that is not 200", async () => {
    const { fetcher } = setUp(() => new Response(PNG, { status: 404 }));

    expect(await fetcher.fetch(IMAGE)).toEqual({
      ok: false,
      reason: "fetch_failed",
    });
  });

  test("refuses a type that work items do not take", async () => {
    const { fetcher } = setUp(
      () =>
        new Response("<svg/>", { headers: { "content-type": "image/png" } }),
    );

    expect(await fetcher.fetch(IMAGE)).toEqual({
      ok: false,
      reason: "unsupported_type",
    });
  });

  test("refuses an empty answer", async () => {
    const { fetcher } = setUp(() => new Response(null));

    expect(await fetcher.fetch(IMAGE)).toEqual({
      ok: false,
      reason: "unsupported_type",
    });
  });

  test("takes an image as large as the limit", async () => {
    const { fetcher } = setUp(
      () => new Response(sized(WORK_ITEM_IMAGE_LIMITS.bytes)),
    );

    expect((await fetcher.fetch(IMAGE)).ok).toBe(true);
  });

  test("stops reading an image over the limit", async () => {
    // 終わらない答え。読むのをやめなければ、時間切れの `fetch_failed` になる。
    const { fetcher } = setUp(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(sized(WORK_ITEM_IMAGE_LIMITS.bytes + 1));
            },
          }),
        ),
    );

    expect(await fetcher.fetch(IMAGE)).toEqual({
      ok: false,
      reason: "too_large",
    });
  });

  test("gives up on a body that does not end in time", async () => {
    const { fetcher } = setUp(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(PNG);
            },
          }),
        ),
      50,
    );

    expect(await fetcher.fetch(IMAGE)).toEqual({
      ok: false,
      reason: "fetch_failed",
    });
  });

  test("uses fetch by default", async () => {
    // 外のネットワークに出ないように、`fetch` そのものを差し替える。
    const spy = spyOn(globalThis, "fetch").mockResolvedValue(new Response(PNG));
    try {
      const fetcher = createGithubImageFetcher({ timeoutMs: 5_000 });

      expect((await fetcher.fetch(IMAGE)).ok).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
});
