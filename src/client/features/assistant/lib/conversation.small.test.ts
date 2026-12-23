import { describe, expect, test } from "bun:test";

import {
  answeringOf,
  type Conversation,
  type ConversationAction,
  historyOf,
  losesOnReload,
  reduceConversation,
  retryableOf,
  UNFINISHED_ANSWER_MARK,
} from "@/client/features/assistant/lib/conversation";
import {
  ASSISTANT_TURN_TEXT_MAX_LENGTH,
  ASSISTANT_TURNS_MAX,
} from "@/shared/server-limits";

function run(...actions: readonly ConversationAction[]): Conversation {
  return actions.reduce<Conversation>(reduceConversation, []);
}

const ask = (id: number, question = `q${id}`) =>
  ({ type: "ask", id, question }) as const;
const text = (id: number, value: string) =>
  ({ type: "event", id, event: { type: "text", text: value } }) as const;
const done = (id: number) =>
  ({ type: "event", id, event: { type: "done", sources: [] } }) as const;
const stop = (id: number) =>
  ({ type: "end", id, outcome: { kind: "stopped" } }) as const;

function last(conversation: Conversation) {
  return conversation.at(-1);
}

describe("reduceConversation", () => {
  test("adds the text to the answer", () => {
    const result = run(ask(1), text(1, "こん"), text(1, "にちは"));

    expect(last(result)?.answer).toBe("こんにちは");
  });

  test("throws away the text on reset", () => {
    const result = run(ask(1), text(1, "調べます"), {
      type: "event",
      id: 1,
      event: { type: "reset" },
    });

    expect(last(result)?.answer).toBe("");
  });

  test("shows the tool that is being used", () => {
    const result = run(ask(1), {
      type: "event",
      id: 1,
      event: { type: "tool", tool: "read_work_item", number: 9 },
    });

    expect(last(result)?.tool).toMatchObject({
      tool: "read_work_item",
      number: 9,
    });
  });

  test("forgets the tool once text arrives again", () => {
    const result = run(
      ask(1),
      { type: "event", id: 1, event: { type: "tool", tool: "search_docs" } },
      text(1, "a"),
    );

    expect(last(result)?.tool).toBeNull();
  });

  test("keeps the sources of a finished answer", () => {
    const sources = [{ type: "doc", page: "overview", heading: null }] as const;
    const result = run(ask(1), {
      type: "event",
      id: 1,
      event: { type: "done", sources },
    });

    expect(last(result)?.outcome).toEqual({ kind: "done", sources });
  });

  test("keeps the text of an answer that failed", () => {
    const result = run(ask(1), text(1, "途中"), {
      type: "event",
      id: 1,
      event: { type: "failed", reason: "timed_out" },
    });

    expect(last(result)).toMatchObject({
      answer: "途中",
      outcome: { kind: "failed", reason: "timed_out" },
    });
  });

  test("ends an answer from outside the stream", () => {
    const result = run(ask(1), stop(1));

    expect(last(result)?.outcome).toEqual({ kind: "stopped" });
  });

  test("ignores what arrives after the end", () => {
    const result = run(ask(1), stop(1), text(1, "遅れ"));

    expect(last(result)?.answer).toBe("");
  });

  test("ignores what belongs to another exchange", () => {
    const result = run(ask(1), stop(1), ask(2), text(1, "古い"));

    expect(last(result)?.answer).toBe("");
  });

  test("does not take a question while answering", () => {
    expect(run(ask(1), ask(2))).toHaveLength(1);
  });

  test("replaces the last exchange when asking it again", () => {
    const result = run(ask(1, "聞き直す"), text(1, "半分"), stop(1), {
      type: "retry",
      id: 2,
    });

    expect(result).toEqual([
      {
        id: 2,
        question: "聞き直す",
        answer: "",
        tool: null,
        outcome: { kind: "answering" },
      },
    ]);
  });

  test("does not ask again a finished answer", () => {
    const before = run(ask(1), done(1));

    expect(reduceConversation(before, { type: "retry", id: 2 })).toBe(before);
  });

  test("empties the conversation", () => {
    expect(run(ask(1), { type: "clear" })).toEqual([]);
  });
});

describe("answeringOf", () => {
  test("is the last exchange while it is being answered", () => {
    expect(answeringOf(run(ask(1)))?.id).toBe(1);
  });

  test("is nothing once it has ended", () => {
    expect(answeringOf(run(ask(1), done(1)))).toBeUndefined();
  });
});

describe("retryableOf", () => {
  test.each([
    ["nothing asked", []],
    ["answering", [ask(1)]],
    ["finished", [ask(1), done(1)]],
  ] as const)("offers nothing (%s)", (_case, actions) => {
    expect(retryableOf(run(...actions))).toBeUndefined();
  });

  test("offers the last exchange that ended early", () => {
    expect(retryableOf(run(ask(1), stop(1)))?.id).toBe(1);
  });
});

describe("historyOf", () => {
  test("sends the finished exchanges, oldest first", () => {
    const result = run(
      ask(1),
      text(1, "a1"),
      done(1),
      ask(2),
      text(2, "a2"),
      done(2),
    );

    expect(historyOf(result)).toEqual([
      { question: "q1", answer: "a1" },
      { question: "q2", answer: "a2" },
    ]);
  });

  test("leaves out an exchange without any answer", () => {
    expect(historyOf(run(ask(1), stop(1)))).toEqual([]);
  });

  test("says that a partial answer ended early", () => {
    const result = run(ask(1), text(1, "半分"), stop(1));

    expect(historyOf(result)).toEqual([
      { question: "q1", answer: `半分${UNFINISHED_ANSWER_MARK}` },
    ]);
  });

  test(`sends only the last ${ASSISTANT_TURNS_MAX} exchanges`, () => {
    const actions = Array.from(
      { length: ASSISTANT_TURNS_MAX + 2 },
      (_, index) => [ask(index), text(index, "a"), done(index)],
    ).flat();

    expect(historyOf(run(...actions)).map((turn) => turn.question)).toEqual([
      "q2",
      "q3",
      "q4",
      "q5",
      "q6",
      "q7",
    ]);
  });

  test("cuts a long answer to what the server takes", () => {
    const long = "あ".repeat(ASSISTANT_TURN_TEXT_MAX_LENGTH + 1);
    const result = run(ask(1, long), text(1, long), done(1));

    expect(
      historyOf(result).map(({ question, answer }) => [
        question.length,
        answer.length,
      ]),
    ).toEqual([
      [ASSISTANT_TURN_TEXT_MAX_LENGTH, ASSISTANT_TURN_TEXT_MAX_LENGTH],
    ]);
  });

  test("keeps a partial answer with its mark within the limit", () => {
    const long = "あ".repeat(ASSISTANT_TURN_TEXT_MAX_LENGTH);
    const result = run(ask(1), text(1, long), stop(1));

    expect(historyOf(result)[0]?.answer.length).toBe(
      ASSISTANT_TURN_TEXT_MAX_LENGTH,
    );
  });

  test("does not cut a character of two units in half", () => {
    const long = `${"a".repeat(ASSISTANT_TURN_TEXT_MAX_LENGTH - 1)}😀`;
    const result = run(ask(1), text(1, long), done(1));

    expect(historyOf(result)[0]?.answer).toBe(
      "a".repeat(ASSISTANT_TURN_TEXT_MAX_LENGTH - 1),
    );
  });
});

describe("losesOnReload", () => {
  test.each([
    ["nothing", { open: true, draft: " ", conversation: [] }, false],
    ["a draft", { open: false, draft: "なぜ", conversation: [] }, true],
    [
      "a running answer",
      { open: false, draft: "", conversation: run(ask(1)) },
      true,
    ],
    [
      "a finished conversation in a closed panel",
      { open: false, draft: "", conversation: run(ask(1), done(1)) },
      false,
    ],
    [
      "a finished conversation in an open panel",
      { open: true, draft: "", conversation: run(ask(1), done(1)) },
      true,
    ],
  ])("answers for %s", (_case, state, loses) => {
    expect(losesOnReload(state)).toBe(loses);
  });
});
