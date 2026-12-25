import { describe, expect, test } from "bun:test";

import type { AnswerEvent } from "@/client/features/assistant/lib/conversation";
import {
  type AskBody,
  type AskEnd,
  createAssistantSession,
} from "@/client/features/assistant/lib/session";
import { ASSISTANT_VIEW_PATH_MAX_LENGTH } from "@/shared/server-limits";

type Call = {
  readonly body: AskBody;
  readonly signal: AbortSignal;
  readonly emit: (event: AnswerEvent) => void;
  readonly end: (end: AskEnd) => void;
  readonly fail: (error: unknown) => void;
};

function setUp() {
  const calls: Call[] = [];
  const session = createAssistantSession(
    (body, { signal, onEvent }) =>
      new Promise<AskEnd>((resolve, reject) => {
        calls.push({
          body,
          signal,
          emit: onEvent,
          end: resolve,
          fail: reject,
        });
      }),
    "conversation-1",
  );
  return { session, calls };
}

// 送った結果が、会話に届くまで待つ。
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createAssistantSession", () => {
  test("sends the trimmed question with the screen being viewed", () => {
    const { session, calls } = setUp();

    session.ask("  なぜ？  ", "/stats");

    expect(calls.map((call) => call.body)).toEqual([
      {
        conversation: "conversation-1",
        question: "なぜ？",
        view: { path: "/stats" },
        turns: [],
      },
    ]);
  });

  test("does not send an empty question", () => {
    const { session, calls } = setUp();

    session.ask("  \n ", "/");

    expect(calls).toEqual([]);
  });

  test("does not send while answering", () => {
    const { session, calls } = setUp();

    session.ask("a", "/");
    session.ask("b", "/");

    expect(calls).toHaveLength(1);
  });

  test("cuts a path that the server would refuse", () => {
    const { session, calls } = setUp();

    session.ask("a", `/${"p".repeat(ASSISTANT_VIEW_PATH_MAX_LENGTH)}`);

    expect(calls[0]?.body.view.path).toHaveLength(
      ASSISTANT_VIEW_PATH_MAX_LENGTH,
    );
  });

  test("adds the events to the answer and tells the listeners", () => {
    const { session, calls } = setUp();
    let told = 0;
    session.ask("a", "/");
    session.subscribe(() => {
      told += 1;
    });

    calls[0]?.emit({ type: "text", text: "答え" });

    expect([session.get()[0]?.answer, told]).toEqual(["答え", 1]);
  });

  test("stops telling a listener that left", () => {
    const { session } = setUp();
    let told = 0;
    const leave = session.subscribe(() => {
      told += 1;
    });

    leave();
    session.ask("a", "/");

    expect(told).toBe(0);
  });

  test("keeps the answer as it is when the stream ended with done", async () => {
    const { session, calls } = setUp();
    session.ask("a", "/");

    calls[0]?.emit({ type: "done", sources: [] });
    calls[0]?.end({ kind: "finished" });
    await settle();

    expect(session.get()[0]?.outcome.kind).toBe("done");
  });

  test.each([
    ["a cut stream", { kind: "cut" }, { kind: "failed", reason: "cut" }],
    [
      "a refusal",
      { kind: "refused", refusal: { reason: "held" } },
      { kind: "refused", refusal: { reason: "held" } },
    ],
    [
      "a failed request",
      { kind: "unsent", reason: "network" },
      { kind: "unsent", reason: "network" },
    ],
  ] as const)("ends the exchange with %s", async (_case, end, outcome) => {
    const { session, calls } = setUp();
    session.ask("a", "/");

    calls[0]?.end(end);
    await settle();

    expect(session.get()[0]?.outcome).toEqual(outcome);
  });

  test("ends the exchange when sending throws", async () => {
    const { session, calls } = setUp();
    session.ask("a", "/");

    calls[0]?.fail(new Error("broken"));
    await settle();

    expect(session.get()[0]?.outcome).toEqual({
      kind: "unsent",
      reason: "server",
    });
  });

  test("cuts the connection on stop, and stays stopped", async () => {
    const { session, calls } = setUp();
    session.ask("a", "/");

    session.stop();
    calls[0]?.end({ kind: "cut" });
    await settle();

    expect([calls[0]?.signal.aborted, session.get()[0]?.outcome]).toEqual([
      true,
      { kind: "stopped" },
    ]);
  });

  test.each([
    ["the next question", "ask"],
    ["the same question again", "retry"],
  ] as const)(
    "keeps what a stopped answer still sends out of %s",
    (_case, next) => {
      const { session, calls } = setUp();
      session.ask("a", "/");
      session.stop();
      if (next === "ask") session.ask("b", "/");
      else session.retry("/");

      calls[0]?.emit({ type: "text", text: "前の続き" });

      expect(session.get().at(-1)?.answer).toBe("");
    },
  );

  test("does nothing on stop when nothing is being answered", () => {
    const { session } = setUp();

    session.stop();

    expect(session.get()).toEqual([]);
  });

  test("asks the last question again without the partial answer", () => {
    const { session, calls } = setUp();
    session.ask("前", "/");
    calls[0]?.emit({ type: "text", text: "前の答え" });
    calls[0]?.emit({ type: "done", sources: [] });
    session.ask("後", "/");
    calls[1]?.emit({ type: "text", text: "半分" });
    session.stop();

    session.retry("/stats");

    expect(calls[2]?.body).toEqual({
      conversation: "conversation-1",
      question: "後",
      view: { path: "/stats" },
      turns: [{ question: "前", answer: "前の答え" }],
    });
  });

  test("does nothing on retry when there is nothing to ask again", () => {
    const { session, calls } = setUp();

    session.retry("/");

    expect(calls).toEqual([]);
  });

  test("stops the answer when the conversation is cleared", () => {
    const { session, calls } = setUp();
    session.ask("a", "/");

    session.clear();

    expect([calls[0]?.signal.aborted, session.get()]).toEqual([true, []]);
  });
});
