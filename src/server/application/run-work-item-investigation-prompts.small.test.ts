import { describe, expect, test } from "bun:test";

import {
  investigationPrompt,
  reportPrompt,
} from "@/server/application/run-work-item-investigation-prompts";

describe("reportPrompt for an answer in text", () => {
  const prompt = reportPrompt(false, "text");

  test("asks for the answer in one json block only", () => {
    expect(prompt).toContain(
      "- 答えは、`json` の囲み1つだけにしてください。前置きも後書きも付けないでください。",
    );
  });

  test("tells what the json value holds", () => {
    expect(prompt).toContain(
      "  - 囲みの中は、`overview`、`scope`、`conclusion`、`confidence`、`confidenceReason`、`unverified`、`nextSteps`、`findings` を持つ、JSON の値1つです。",
    );
  });

  test("tells which fields are lists", () => {
    expect(prompt).toContain(
      "  - `scope`、`unverified`、`nextSteps` は文字列の並びです。`findings` は、`title`、`body`、`references`(文字列の並び)を持つ値の並びです。",
    );
  });

  test("tells how to write a line break in a string", () => {
    expect(prompt).toContain(
      "  - 文字列の中の改行は、`\\n` と書いてください。",
    );
  });

  test("tells the agent not to call a tool", () => {
    expect(prompt).toContain(
      "- この起動では、道具を呼び出さないでください。呼び出しは、すべて断られます。",
    );
  });

  test("is the prompt of the structured answer plus the lines of the format", () => {
    const structured = reportPrompt(false).split("\n");

    expect(
      prompt.split("\n").filter((line) => structured.includes(line)),
    ).toEqual(structured);
  });

  test("does not ask for the format in the structured answer", () => {
    expect(reportPrompt(false, "structured")).not.toContain("```json");
  });

  test("says why it asks again", () => {
    expect(reportPrompt(true, "text")).toStartWith(
      "前の答えは、決まった形ではありませんでした。",
    );
  });

  test("keeps the format when it asks again", () => {
    expect(reportPrompt(true, "text")).toContain(
      "- 答えは、`json` の囲み1つだけにしてください。",
    );
  });
});

describe("investigationPrompt", () => {
  // 調査の実行は、終わった後にファクトリーが検証を流さないので、検証のことは伝えない。
  test("does not tell the agent about the checks that the factory runs", () => {
    const prompt = investigationPrompt(
      { title: "Why is it slow?", description: "Find out." },
      () => "n1",
    );

    expect(prompt).not.toContain("すべての検証を流すのは、ファクトリーです");
  });

  test("hands an audit the uses of the names that the pull request changed", () => {
    const prompt = investigationPrompt(
      { title: "Audit", description: "Look again." },
      () => "n1",
      {
        names: [
          {
            name: "isReady",
            places: [{ path: "src/b.ts", line: 7 }],
            more: 0,
          },
        ],
        omitted: [],
      },
    );

    expect([
      prompt.includes("合わせて直すべきだったのに残っている場所"),
      prompt.endsWith("<name-uses-n1>\nisReady: src/b.ts:7\n</name-uses-n1>"),
    ]).toEqual([true, true]);
  });
});
