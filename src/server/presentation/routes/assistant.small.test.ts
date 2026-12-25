import { describe, expect, test } from "bun:test";

import { Hono } from "hono";

import type {
  AnswerQuestion,
  AssistantQuestion,
} from "@/server/application/answer-question";
import type { AssistantEvent } from "@/server/domain/assistant";
import { assistantRoutes } from "@/server/presentation/routes/assistant";

const BODY: AssistantQuestion = {
  conversation: "0196f0a0-0000-7000-8000-000000000001",
  question: "今どう？",
  view: { path: "/" },
  turns: [],
};

function send(
  answerQuestion: AnswerQuestion,
  body: unknown = BODY,
  lift?: (request: Request) => void,
  signal?: AbortSignal,
) {
  return new Hono()
    .route("/", assistantRoutes({ answerQuestion }, lift))
    .request("/assistant/questions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      ...(signal === undefined ? {} : { signal }),
    });
}

// 起きたことを決めて、答え終わる。
function answering(...events: readonly AssistantEvent[]): AnswerQuestion {
  return async (_question, emit) => {
    for (const event of events) emit(event);
    return { ok: true, done: Promise.resolve() };
  };
}

const DONE: AssistantEvent = { type: "done", sources: [] };

describe("POST /assistant/questions", () => {
  test("streams one JSON per line", async () => {
    const response = await send(
      answering({ type: "text", text: "a\nb" }, DONE),
    );

    expect(await response.text()).toBe(
      '{"type":"text","text":"a\\nb"}\n{"type":"done","sources":[]}\n',
    );
  });

  test("answers with 200 and the type of the stream", async () => {
    const response = await send(answering(DONE));

    expect([response.status, response.headers.get("Content-Type")]).toEqual([
      200,
      "application/x-ndjson; charset=utf-8",
    ]);
  });

  test("sends what happens after the response began", async () => {
    const later = Promise.withResolvers<void>();
    const response = await send(async (_question, emit) => ({
      ok: true,
      done: later.promise.then(() => emit(DONE)),
    }));
    later.resolve();

    expect(await response.text()).toBe('{"type":"done","sources":[]}\n');
  });

  test("passes the question on", async () => {
    const asked: AssistantQuestion[] = [];
    const question = {
      conversation: BODY.conversation,
      question: "それで？",
      view: { path: "/items/a" },
      turns: [{ question: "Q", answer: "A" }],
    };
    await send(async (input) => {
      asked.push(input);
      return { ok: true, done: Promise.resolve() };
    }, question);

    expect(asked).toEqual([question]);
  });

  test.each([
    [{ reason: "held" }, { reason: "held" }],
    [{ reason: "not_logged_in" }, { reason: "not_logged_in" }],
    [{ reason: "assistant_busy" }, { reason: "assistant_busy" }],
    [
      { reason: "usage_limited", untilMs: 5 },
      { reason: "usage_limited", untilMs: 5 },
    ],
  ] as const)("refuses with 409 and the reason (%j)", async (refusal, body) => {
    const response = await send(async () => ({ ok: false, refusal }));

    expect([response.status, await response.json()]).toEqual([
      409,
      { error: "Conflict", ...body },
    ]);
  });

  test.each([
    ["an empty question", { ...BODY, question: "" }],
    ["a question of spaces", { ...BODY, question: " 　\n" }],
    ["a question that is too long", { ...BODY, question: "x".repeat(2001) }],
    ["no screen", { ...BODY, view: undefined }],
    ["no conversation", { ...BODY, conversation: undefined }],
    ["a conversation that is no ID", { ...BODY, conversation: "a" }],
    [
      "too many turns",
      {
        ...BODY,
        turns: Array.from({ length: 7 }, () => ({ question: "", answer: "" })),
      },
    ],
    [
      "a turn that is too long",
      { ...BODY, turns: [{ question: "", answer: "x".repeat(8001) }] },
    ],
  ])("refuses %s with 400", async (_case, body) => {
    expect((await send(answering(DONE), body)).status).toBe(400);
  });

  test("lifts the idle timeout only for a body that it takes", async () => {
    let lifted = 0;
    const lift = () => {
      lifted += 1;
    };
    await send(answering(DONE), { ...BODY, question: "" }, lift);
    await send(answering(DONE), BODY, lift);

    expect(lifted).toBe(1);
  });

  test("tells the agent to stop when the reader leaves", async () => {
    let stopped: AbortSignal | undefined;
    const response = await send(async (_question, _emit, signal) => {
      stopped = signal;
      return { ok: true, done: new Promise(() => {}) };
    });
    await response.body?.cancel();

    expect(stopped?.aborted).toBe(true);
  });

  test("tells the agent to stop when the request is cut before the response", async () => {
    let stopped: AbortSignal | undefined;
    const request = new AbortController();
    const answerQuestion: AnswerQuestion = async (_question, _emit, signal) => {
      stopped = signal;
      request.abort();
      return { ok: true, done: Promise.resolve() };
    };
    await send(answerQuestion, BODY, undefined, request.signal);

    expect(stopped?.aborted).toBe(true);
  });

  test("ignores what happens after the reader left", async () => {
    let emitLater = (_event: AssistantEvent) => {};
    const ended = Promise.withResolvers<void>();
    const response = await send(async (_question, emit) => {
      emitLater = emit;
      return { ok: true, done: ended.promise };
    });
    await response.body?.cancel();
    ended.resolve();
    await ended.promise;

    expect(() => emitLater(DONE)).not.toThrow();
  });
});
