import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import { askAssistant } from "@/client/features/assistant/api/assistant-api";
import type { AnswerEvent } from "@/client/features/assistant/lib/conversation";

afterEach(() => {
  mock.restore();
});

const BODY = {
  conversation: "0196f0a0-0000-7000-8000-000000000001",
  question: "q",
  view: { path: "/" },
  turns: [],
} as const;

function respondWith(response: () => Response | Promise<Response>) {
  // `preconnect` は使わないが、`typeof fetch` を満たすために要る。
  return spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(async () => response(), { preconnect: () => {} }),
  );
}

async function askOnce() {
  const events: AnswerEvent[] = [];
  const end = await askAssistant(BODY, {
    signal: new AbortController().signal,
    onEvent: (event) => events.push(event),
  });
  return { end, events };
}

describe("askAssistant", () => {
  test("posts the question as JSON", async () => {
    const fetch = respondWith(() => new Response('{"type":"reset"}\n'));

    await askOnce();

    expect(await new Response(fetch.mock.calls[0]?.[1]?.body).json()).toEqual(
      BODY,
    );
  });

  // 渡さないと、画面だけが止まり、サーバーのエージェントが動き続ける。
  test("cuts the request when the signal comes", async () => {
    const fetch = respondWith(() => new Response('{"type":"reset"}\n'));
    const controller = new AbortController();
    await askAssistant(BODY, { signal: controller.signal, onEvent: () => {} });

    controller.abort();

    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  test("tells the events of the stream", async () => {
    respondWith(
      () =>
        new Response(
          '{"type":"text","text":"a"}\n{"type":"done","sources":[]}\n',
        ),
    );

    expect(await askOnce()).toEqual({
      end: { kind: "finished" },
      events: [
        { type: "text", text: "a" },
        { type: "done", sources: [] },
      ],
    });
  });

  test.each([
    ["not logged in", { reason: "not_logged_in" }],
    ["a usage limit", { reason: "usage_limited", untilMs: 1000 }],
    ["codex not logged in", { reason: "codex_not_logged_in" }],
    ["held", { reason: "held" }],
    ["busy", { reason: "assistant_busy" }],
  ])("tells the refusal (%s)", async (_case, refusal) => {
    respondWith(() =>
      Response.json({ error: "Conflict", ...refusal }, { status: 409 }),
    );

    expect((await askOnce()).end).toEqual(
      expect.objectContaining({ kind: "refused", refusal }),
    );
  });

  test.each([
    ["a refusal it cannot read", () => new Response("x", { status: 409 })],
    ["another status", () => new Response("", { status: 500 })],
    ["a success without a body", () => new Response(null, { status: 200 })],
  ])("is a failure of the server for %s", async (_case, response) => {
    respondWith(response);

    expect((await askOnce()).end).toEqual({
      kind: "unsent",
      reason: "server",
    });
  });

  test("tells a question the server did not take", async () => {
    respondWith(() => Response.json({ errors: [] }, { status: 400 }));

    expect((await askOnce()).end).toEqual({
      kind: "unsent",
      reason: "invalid",
    });
  });

  test("tells a request that did not reach the server", async () => {
    respondWith(() => Promise.reject(new TypeError("offline")));

    expect((await askOnce()).end).toEqual({
      kind: "unsent",
      reason: "network",
    });
  });
});
