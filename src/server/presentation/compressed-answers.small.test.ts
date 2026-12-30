import { describe, expect, test } from "bun:test";
import { brotliDecompressSync } from "node:zlib";

import { createAnswerCompressor } from "@/server/presentation/compressed-answers";

const LONG = JSON.stringify({ items: Array.from({ length: 400 }, () => "a") });
const JSON_TYPE = "application/json";

const asked = (encoding = "gzip, deflate, br, zstd") =>
  new Request("http://localhost/api/x", {
    headers: { "Accept-Encoding": encoding },
  });

async function readBack(response: Response): Promise<string> {
  return brotliDecompressSync(
    new Uint8Array(await response.arrayBuffer()),
  ).toString();
}

function answering(
  body: BodyInit | null,
  headers: Record<string, string>,
  status = 200,
) {
  return createAnswerCompressor()(
    async () => new Response(body, { status, headers }),
  );
}

describe("createAnswerCompressor", () => {
  test("sends JSON in fewer bytes", async () => {
    const response = await answering(LONG, { "Content-Type": JSON_TYPE })(
      asked(),
    );

    expect({
      encoding: response.headers.get("Content-Encoding"),
      vary: response.headers.get("Vary"),
      type: response.headers.get("Content-Type"),
      text: await readBack(response),
    }).toEqual({
      encoding: "br",
      vary: "Accept-Encoding",
      type: JSON_TYPE,
      text: LONG,
    });
  });

  test("does not tell the length before the compression", async () => {
    const response = await answering(LONG, {
      "Content-Type": JSON_TYPE,
      "Content-Length": String(LONG.length),
    })(asked());

    expect(response.headers.get("Content-Length")).not.toBe(
      String(LONG.length),
    );
  });

  test.each([
    ["the browser cannot read it", LONG, JSON_TYPE, 200, "gzip"],
    ["the browser refuses it", LONG, JSON_TYPE, 200, "gzip, br;q=0"],
    ["the answer is short", '{"ok":true}', JSON_TYPE, 200, undefined],
    ["the answer is an image", LONG, "image/png", 200, undefined],
    // 届いた順に出す答え。まとめると、少しずつ出なくなる。
    ["the answer is a stream", LONG, "application/x-ndjson", 200, undefined],
    ["the answer is a refusal", LONG, JSON_TYPE, 404, undefined],
  ])("sends it as it is when %s", async (_case, body, type, status, accept) => {
    const response = await answering(
      body,
      { "Content-Type": type },
      status,
    )(asked(accept));

    expect({
      encoding: response.headers.get("Content-Encoding"),
      text: await response.text(),
      status: response.status,
    }).toEqual({ encoding: null, text: body, status });
  });

  test("leaves an answer without a body alone", async () => {
    const response = await answering(null, { ETag: '"a"' }, 304)(asked());

    expect([response.status, response.headers.get("ETag")]).toEqual([
      304,
      '"a"',
    ]);
  });

  test("leaves an answer that is already compressed alone", async () => {
    const response = await answering(LONG, {
      "Content-Type": JSON_TYPE,
      "Content-Encoding": "gzip",
    })(asked());

    expect(response.headers.get("Content-Encoding")).toBe("gzip");
  });

  test("compresses a file once for its ETag", async () => {
    const compress = createAnswerCompressor();
    const file = (text: string) =>
      compress(
        async () =>
          new Response(text, {
            headers: { "Content-Type": "text/css;charset=utf-8", ETag: '"a"' },
          }),
      )(asked());
    await file(LONG);

    // 2回目は、覚えた結果を返す。中身が同じことは、ETag が約束している。
    expect(await readBack(await file(LONG.replace("a", "b")))).toBe(LONG);
  });

  test("reads a file again after it could not be read", async () => {
    const compress = createAnswerCompressor();
    const file = (body: BodyInit) =>
      compress(
        async () =>
          new Response(body, {
            headers: { "Content-Type": "text/css", ETag: '"a"' },
          }),
      )(asked());
    const broken = new ReadableStream({
      pull: () => Promise.reject(new Error("cut off")),
    });
    await file(broken).catch(() => {});

    expect(await readBack(await file(LONG))).toBe(LONG);
  });

  test("sends it as it is to a client that tells no encoding", async () => {
    const response = await answering(LONG, { "Content-Type": JSON_TYPE })(
      new Request("http://localhost/api/x"),
    );

    expect(response.headers.get("Content-Encoding")).toBeNull();
  });

  test("keeps the headers of a file", async () => {
    const response = await answering(LONG, {
      "Content-Type": "text/javascript; charset=utf-8",
      ETag: '"a"',
      "Cache-Control": "no-cache",
    })(asked());

    expect([
      response.headers.get("ETag"),
      response.headers.get("Cache-Control"),
      await readBack(response),
    ]).toEqual(['"a"', "no-cache", LONG]);
  });
});
