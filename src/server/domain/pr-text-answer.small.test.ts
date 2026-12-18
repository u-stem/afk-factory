import { describe, expect, test } from "bun:test";

import {
  parseJsonAnswer,
  parsePrTextAnswer,
  PR_TEXT_BODY_MARKER,
  PR_TEXT_TITLE_MARKER,
} from "@/server/domain/pr-text-answer";

function answer(title: string, body: string): string {
  return [PR_TEXT_TITLE_MARKER, title, PR_TEXT_BODY_MARKER, body].join("\n");
}

describe("parsePrTextAnswer", () => {
  test("reads the title", () => {
    expect(parsePrTextAnswer(answer("Add a queue", "Body"))?.title).toBe(
      "Add a queue",
    );
  });

  test("reads the body", () => {
    expect(parsePrTextAnswer(answer("Add a queue", "Body"))?.body).toBe("Body");
  });

  test("keeps the lines of a body that spans several lines", () => {
    const body = "## Summary\n\n- one\n- two";

    expect(parsePrTextAnswer(answer("T", body))?.body).toBe(body);
  });

  test("keeps a line that looks like the body marker inside the body", () => {
    const body = `before\n${PR_TEXT_BODY_MARKER}\nafter`;

    expect(parsePrTextAnswer(answer("T", body))?.body).toBe(body);
  });

  test("keeps a code fence inside the body", () => {
    const body = "```ts\nconst a = 1;\n```";

    expect(parsePrTextAnswer(answer("T", body))?.body).toBe(body);
  });

  test("drops the blank lines around the answer", () => {
    const text = `\n\n${answer("T", "Body")}\n\n`;

    expect(parsePrTextAnswer(text)).toEqual({ title: "T", body: "Body" });
  });

  test("reads an answer with CRLF line breaks", () => {
    const text = answer("T", "a\nb").replaceAll("\n", "\r\n");

    expect(parsePrTextAnswer(text)).toEqual({ title: "T", body: "a\nb" });
  });

  test("trims the spaces around the title", () => {
    expect(parsePrTextAnswer(answer("  T  ", "Body"))?.title).toBe("T");
  });

  test("reads a marker followed by spaces", () => {
    const text = `${PR_TEXT_TITLE_MARKER}  \nT\n${PR_TEXT_BODY_MARKER} \nBody`;

    expect(parsePrTextAnswer(text)).toEqual({ title: "T", body: "Body" });
  });

  test("reads an empty body", () => {
    expect(parsePrTextAnswer(answer("T", ""))?.body).toBe("");
  });

  test.each([
    ["an empty text", ""],
    ["text before the title marker", `Sure.\n${answer("T", "Body")}`],
    ["an answer inside a code fence", `\`\`\`\n${answer("T", "Body")}\n\`\`\``],
    ["a title marker alone", PR_TEXT_TITLE_MARKER],
    ["no title marker", `T\n${PR_TEXT_BODY_MARKER}\nBody`],
    ["no body marker", `${PR_TEXT_TITLE_MARKER}\nT\nBody`],
    ["a blank title", answer("", "Body")],
    ["a title over two lines", answer("T\nmore", "Body")],
    [
      "the body marker on the title line",
      `${PR_TEXT_TITLE_MARKER}\n${PR_TEXT_BODY_MARKER}\nBody`,
    ],
    [
      "text after the body marker on its line",
      `${PR_TEXT_TITLE_MARKER}\nT\n${PR_TEXT_BODY_MARKER} Body`,
    ],
  ])("refuses %s", (_case, text) => {
    expect(parsePrTextAnswer(text)).toBeUndefined();
  });
});

describe("parseJsonAnswer", () => {
  const block = (json: string) => `\`\`\`json\n${json}\n\`\`\``;

  test("reads the JSON of a fenced block", () => {
    expect(parseJsonAnswer(block('{"a":1}'))).toEqual({ a: 1 });
  });

  test("reads a block that spans several lines", () => {
    expect(parseJsonAnswer(block('{\n  "a": [1,\n 2]\n}'))).toEqual({
      a: [1, 2],
    });
  });

  test("ignores the text around the block", () => {
    expect(parseJsonAnswer(`Here.\n\n${block('{"a":1}')}\n\nDone.`)).toEqual({
      a: 1,
    });
  });

  test("reads a block whose string holds a code fence", () => {
    const json = JSON.stringify({ body: "```ts\nconst a = 1;\n```" });

    expect(parseJsonAnswer(block(json))).toEqual({
      body: "```ts\nconst a = 1;\n```",
    });
  });

  test("reads a block with CRLF line breaks", () => {
    expect(parseJsonAnswer(block('{"a":1}').replaceAll("\n", "\r\n"))).toEqual({
      a: 1,
    });
  });

  test("reads an opening fence with spaces around it", () => {
    expect(parseJsonAnswer('  ```json  \n{"a":1}\n  ```  ')).toEqual({ a: 1 });
  });

  test.each([
    ["an empty text", ""],
    ["no block", '{"a":1}'],
    ["a block of another language", '```ts\n{"a":1}\n```'],
    ["a block that is not closed", '```json\n{"a":1}'],
    ["two blocks", `${block('{"a":1}')}\n${block('{"a":2}')}`],
    ["a block that is not JSON", block("{a:1}")],
    ["an empty block", "```json\n```"],
  ])("refuses %s", (_case, text) => {
    expect(parseJsonAnswer(text)).toBeUndefined();
  });
});
