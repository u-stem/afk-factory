import { describe, expect, test } from "bun:test";

import {
  parseJsonAnswer,
  parsePrTextAnswer,
  PR_TEXT_BODY_MARKER,
  PR_TEXT_OMITTED_MARKER,
  PR_TEXT_TITLE_MARKER,
  proseOrNothing,
  proseWithoutJson,
  withoutPrTextMarkers,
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

  test("ignores the text before the title marker", () => {
    const text = `Sure, here it is:\n\n${answer("T", "Body")}`;

    expect(parsePrTextAnswer(text)).toEqual({ title: "T", body: "Body" });
  });

  test("reads an answer wrapped in one code fence", () => {
    const text = `\`\`\`\n${answer("T", "a\nb")}\n\`\`\``;

    expect(parsePrTextAnswer(text)).toEqual({ title: "T", body: "a\nb" });
  });

  test("reads an answer wrapped in a code fence with a language", () => {
    const text = `\`\`\`markdown\n${answer("T", "Body")}\n\`\`\`\n`;

    expect(parsePrTextAnswer(text)).toEqual({ title: "T", body: "Body" });
  });

  test("keeps a code fence at the end of the body of an answer that is not wrapped", () => {
    const body = "```ts\nconst a = 1;\n```";

    expect(parsePrTextAnswer(`Here.\n${answer("T", body)}`)?.body).toBe(body);
  });

  test("reads an answer whose fence is not closed", () => {
    const text = `\`\`\`\n${answer("T", "Body")}`;

    expect(parsePrTextAnswer(text)).toEqual({ title: "T", body: "Body" });
  });

  test("reads blank lines between the markers and the title", () => {
    const text = `${PR_TEXT_TITLE_MARKER}\n\n\nT\n\n${PR_TEXT_BODY_MARKER}\n\nBody`;

    expect(parsePrTextAnswer(text)).toEqual({ title: "T", body: "Body" });
  });

  test("reads the text of the left out parts between the title and the body", () => {
    const text = [
      PR_TEXT_TITLE_MARKER,
      "T",
      PR_TEXT_OMITTED_MARKER,
      "[",
      "  {}",
      "]",
      PR_TEXT_BODY_MARKER,
      "Body",
    ].join("\n");

    expect(parsePrTextAnswer(text)).toEqual({
      title: "T",
      body: "Body",
      omitted: "[\n  {}\n]",
    });
  });

  test("reads an empty text of the left out parts", () => {
    const text = `${PR_TEXT_TITLE_MARKER}\nT\n\n${PR_TEXT_OMITTED_MARKER}\n${PR_TEXT_BODY_MARKER}\nBody`;

    expect(parsePrTextAnswer(text)).toEqual({
      title: "T",
      body: "Body",
      omitted: "",
    });
  });

  test("leaves the left out parts out when the answer has no marker for them", () => {
    expect(parsePrTextAnswer(answer("T", "Body"))).not.toHaveProperty(
      "omitted",
    );
  });

  test.each([
    [
      "the left out parts without the body marker",
      `${PR_TEXT_TITLE_MARKER}\nT\n${PR_TEXT_OMITTED_MARKER}\n[]\nBody`,
    ],
    ["an empty text", ""],
    ["a fence alone", "```"],
    [
      "the title marker as the title",
      `${PR_TEXT_TITLE_MARKER}\n${PR_TEXT_TITLE_MARKER}\n${PR_TEXT_BODY_MARKER}\nBody`,
    ],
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

describe("withoutPrTextMarkers", () => {
  test("removes both marker lines", () => {
    expect(withoutPrTextMarkers(answer("T", "Body"))).toBe("T\nBody");
  });

  test("removes the marker line of the left out parts when no body marker follows", () => {
    expect(withoutPrTextMarkers(`${PR_TEXT_OMITTED_MARKER}\n[]`)).toBe("[]");
  });

  test("removes the left out parts up to the body marker", () => {
    expect(
      withoutPrTextMarkers(
        [
          PR_TEXT_TITLE_MARKER,
          "T",
          PR_TEXT_OMITTED_MARKER,
          '[{"part":"a","reason":"b","decidedBy":"agent"}]',
          "",
          PR_TEXT_BODY_MARKER,
          "Body",
        ].join("\n"),
      ),
    ).toBe("T\nBody");
  });

  test("removes a marker line with spaces around it", () => {
    expect(withoutPrTextMarkers(`  ${PR_TEXT_BODY_MARKER} \nBody`)).toBe(
      "Body",
    );
  });

  test("keeps a line that only contains a marker", () => {
    expect(withoutPrTextMarkers(`see ${PR_TEXT_BODY_MARKER} here`)).toBe(
      `see ${PR_TEXT_BODY_MARKER} here`,
    );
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

describe("proseOrNothing", () => {
  test("trims the text", () => {
    expect(proseOrNothing("\n  Sentence.  \n\n")).toBe("Sentence.");
  });

  test("reads a line break of CRLF as a line break", () => {
    expect(proseOrNothing("One.\r\nTwo.\r\n")).toBe("One.\nTwo.");
  });

  test.each([
    ["a json block", 'Here it is.\n```json\n{"a":1}\n```'],
    ["a block without a language", 'Text.\n```\n{"a":1}\n```'],
    ["a tilde block", 'Text.\n~~~json\n{"a":1}\n~~~'],
    ["a tilde block without a language", "Text.\n~~~\nplain\n~~~"],
    ["a block that is not closed", 'Text.\n```json\n{"a":'],
    ["a long fence", 'Text.\n````json\n{"a":1}\n````'],
    ["an indented fence", 'Text.\n  ```json\n{"a":1}\n  ```'],
    [
      "a block that a tilde fence closes",
      'Text.\n```json\n{"a":1}\n~~~\n{"b":2}',
    ],
    ["a quoted fence", 'Text.\n> ```json\n> {"a":1}\n> ```'],
    ["a block of CRLF", 'Text.\r\n```json\r\n{"a":1}\r\n```\r\n'],
  ])("returns nothing for %s", (_case, text) => {
    expect(proseOrNothing(text)).toBe("");
  });

  test.each([
    ["an object alone", '{"conclusion":"x"}'],
    ["an object after a preface", 'intro\n{"a":1}'],
    ["an object whose first key is on the next line", 'intro\n{\n  "a": 1\n}'],
    ["an empty object", "intro\n{}"],
    ["an array of objects after a preface", 'intro\n[{"a":1}]'],
    ["an array of strings", 'intro\n["a"]'],
    ["an array of numbers", "intro\n[1, 2]"],
    ["a negative number", "intro\n[-1]"],
    ["an empty array", "intro\n[]"],
    ["a nested array", "intro\n[[1]]"],
    ["a bracket alone", "intro\n[\n1\n]"],
    ["an indented value", 'intro\n   {"a":1}'],
  ])("returns nothing for %s", (_case, text) => {
    expect(proseOrNothing(text)).toBe("");
  });

  test.each([
    ["a plain sentence", "It is a plain sentence."],
    ["two lines", "First line.\nSecond line."],
    ["a numbered line", "[1] foo\nbar"],
    ["an empty checkbox line", "[ ] todo\nmore"],
    ["a checkbox in a list", "- [ ] a"],
    ["a label in brackets", "[注意] 重要"],
    ["a line of a date in brackets", "[2024-01-01] 記録"],
    ["a template", "{{template}} を使う"],
    ["a variable in braces", "{ここ} は変数"],
    ["a markdown link", "[設計](x)"],
    ["a reference definition", "[1]: http://x"],
    ["a table", "| a | b |\n| - | - |\n| 1 | 2 |"],
    ["a json value in the middle of a line", '結論です。{"a":1}'],
  ])("returns the text as it is for %s", (_case, text) => {
    expect(proseOrNothing(text)).toBe(text);
  });
});

describe("proseWithoutJson", () => {
  test("trims the text", () => {
    expect(proseWithoutJson("\n  Sentence.  \n\n")).toBe("Sentence.");
  });

  test("reads a line break of CRLF as a line break", () => {
    expect(proseWithoutJson("One.\r\nTwo.\r\n")).toBe("One.\nTwo.");
  });

  test.each([
    ["a json block", 'Here it is.\n```json\n{"a":1}\n```'],
    ["a json block in capitals", "Text.\n```JSON\nx\n```"],
    ["a tilde json block", "Text.\n~~~json\nx\n~~~"],
    ["a json block that is not closed", "Text.\n```json\nx"],
    ["a long json fence", "Text.\n````json\nx\n````"],
    ["an indented json fence", "Text.\n  ``` json\nx\n  ```"],
    ["a quoted json fence", "Text.\n> ```json\n> x\n> ```"],
    ["a json block with attributes", "Text.\n```json title\nx\n```"],
    ["an object in a block without a language", 'Text.\n```\n{"a":1}\n```'],
    ["an object alone", '{"conclusion":"x"}'],
    ["an array after a preface", 'intro\n[{"a":1}]'],
  ])("returns nothing for %s", (_case, text) => {
    expect(proseWithoutJson(text)).toBe("");
  });

  test.each([
    ["a plain sentence", "It is a plain sentence."],
    [
      "the output of a command in a block without a language",
      "Ran the tests.\n```\n3 pass\n0 fail\n```\nAll passed.",
    ],
    ["a block of another language", "Text.\n```ts\nconst a = 1;\n```"],
    ["a block of a language that starts with json", "Text.\n```jsonc\nx\n```"],
    ["a tilde block", "Text.\n~~~\nplain\n~~~"],
    ["a numbered line", "[1] foo\nbar"],
    ["a json value in the middle of a line", '結論です。{"a":1}'],
  ])("returns the text as it is for %s", (_case, text) => {
    expect(proseWithoutJson(text)).toBe(text);
  });
});
