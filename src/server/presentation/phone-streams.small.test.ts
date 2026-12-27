import { describe, expect, test } from "bun:test";

import { createPhoneStreams } from "@/server/presentation/phone-streams";

// 1つ目の塊を出した後、止められるまで続く答え。
function endless() {
  let stopped = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("first"));
    },
    cancel() {
      stopped = true;
    },
  });
  return { response: new Response(body), stopped: () => stopped };
}

describe("phone streams", () => {
  test("pass the answer through", async () => {
    const streams = createPhoneStreams();

    const response = streams.follow("a", Response.json({ ok: true }));

    expect(await response.json()).toEqual({ ok: true });
  });

  test("keep an answer without a body", () => {
    const response = new Response(null, { status: 204 });

    expect(createPhoneStreams().follow("a", response)).toBe(response);
  });

  test("end the answer of a phone that is cut", async () => {
    const streams = createPhoneStreams();
    const { response } = endless();
    const reader = streams.follow("a", response).body?.getReader();
    await reader?.read();
    streams.cut("a");

    const outcome = await reader?.read().then(
      () => "went on",
      () => "ended",
    );
    expect(outcome).toBe("ended");
  });

  test("stop the work behind the answer of a phone that is cut", async () => {
    const streams = createPhoneStreams();
    const { response, stopped } = endless();
    const reader = streams.follow("a", response).body?.getReader();
    await reader?.read();
    streams.cut("a");
    await reader?.read().catch(() => undefined);

    expect(stopped()).toBe(true);
  });

  test("leave the answers of other phones", async () => {
    const streams = createPhoneStreams();
    const { response } = endless();
    const reader = streams.follow("a", response).body?.getReader();
    streams.cut("b");

    expect((await reader?.read())?.done).toBe(false);
  });
});
