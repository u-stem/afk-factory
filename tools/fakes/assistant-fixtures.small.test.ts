import { describe, expect, test } from "bun:test";

import { assistantQuestionPrompt } from "@/server/application/assistant-prompts";
import { viewPart } from "@/server/application/assistant-status";
import { createAnswerFilter, resolveSources } from "@/server/domain/assistant";
import { readAssistantLine } from "@/server/infrastructure/agent/assistant-stream";

import { assistantAnswerText, assistantSteps } from "./assistant-fixtures";
import { assistantStepEvent } from "./fake-claude";

// 本物の頼む文から選んだ筋書きを、サーバーの読み手に通す。形がずれると、画面に何も出ないので、ここで落とす。
function eventsFor(question: string, viewed?: number) {
  const prompt = assistantQuestionPrompt(
    {
      status: [viewPart(viewed === undefined ? "/" : "/items/a", viewed)],
      turns: [],
      question,
    },
    () => "n1",
  );
  return assistantSteps(prompt).steps.flatMap((step) =>
    readAssistantLine(JSON.stringify(assistantStepEvent(step))),
  );
}

function toolsOf(question: string, viewed?: number) {
  return eventsFor(question, viewed).filter(({ type }) => type === "tool");
}

describe("the script of the fake claude for a question", () => {
  test("reads the item that the question names", () => {
    expect(toolsOf("AFK-21 はどう？")).toEqual([
      { type: "tool", tool: "read_work_item", number: 21 },
    ]);
  });

  test("reads the item that the screen shows", () => {
    expect(toolsOf("このタスクは、今どうなっていますか？", 9)).toEqual([
      { type: "tool", tool: "read_work_item", number: 9 },
    ]);
  });

  test("looks into the documents", () => {
    expect(toolsOf("通知の入れ方は？")).toEqual([
      { type: "tool", tool: "search_docs" },
      { type: "tool", tool: "read_doc" },
    ]);
  });

  test("answers other questions without a tool", () => {
    expect(toolsOf("今、私がすることはありますか？")).toEqual([]);
  });

  test("ends with a line of the sources that the server reads", () => {
    const filter = createAnswerFilter();
    for (const event of eventsFor("なぜ始まらない？")) {
      if (event.type === "text") filter.push(event.text);
    }

    expect(
      resolveSources(
        filter.sources(),
        [{ name: "auto-run", markdown: "# 自動進行" }],
        () => undefined,
      ),
    ).toEqual([{ type: "doc", page: "auto-run", heading: null }]);
  });

  test.each([
    ["止まるまで待って", true],
    ["今どう？", false],
  ])("waits only when it is asked to (%s)", (question, waits) => {
    const prompt = assistantQuestionPrompt(
      { status: [], turns: [], question },
      () => "n1",
    );

    expect(assistantSteps(prompt).waits).toBe(waits);
  });
});

describe("assistantAnswerText", () => {
  test("joins only the text after the last tool", () => {
    expect(
      assistantAnswerText([
        { text: "調べます" },
        { tool: "search_docs", input: {} },
        { text: "は" },
        { text: "い" },
      ]),
    ).toBe("はい");
  });
});
