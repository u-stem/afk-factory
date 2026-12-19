import { describe, expect, test } from "bun:test";

import {
  parseJsonAnswer,
  parsePrTextAnswer,
  PR_TEXT_BODY_MARKER,
  PR_TEXT_TITLE_MARKER,
  withoutJsonAnswer,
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

  test.each([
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

describe("withoutJsonAnswer", () => {
  test("returns a plain text as it is", () => {
    expect(withoutJsonAnswer("It is a plain sentence.")).toBe(
      "It is a plain sentence.",
    );
  });

  test("trims the text", () => {
    expect(withoutJsonAnswer("\n  Sentence.  \n\n")).toBe("Sentence.");
  });

  test("drops a json block and keeps the text before it", () => {
    expect(withoutJsonAnswer('Here it is.\n```json\n{"a":1}\n```')).toBe(
      "Here it is.",
    );
  });

  test("keeps the text after a block", () => {
    expect(withoutJsonAnswer('```json\n{"a":1}\n```\nDone.')).toBe("Done.");
  });

  test("drops a block of another language too", () => {
    expect(withoutJsonAnswer('Text.\n```\n{"a":1}\n```')).toBe("Text.");
  });

  test("drops every block", () => {
    expect(
      withoutJsonAnswer("One.\n```json\n1\n```\nTwo.\n```json\n2\n```\nThree."),
    ).toBe("One.\nTwo.\nThree.");
  });

  test("drops a block that is not closed up to the end", () => {
    expect(withoutJsonAnswer('Text.\n```json\n{"a":')).toBe("Text.");
  });

  test("reads a line break of CRLF as a line break", () => {
    expect(withoutJsonAnswer('Text.\r\n```json\r\n{"a":1}\r\n```\r\n')).toBe(
      "Text.",
    );
  });

  test("returns nothing for a json value that has no block", () => {
    expect(withoutJsonAnswer('{"conclusion":"x"}')).toBe("");
  });

  test("returns nothing for a json array that has no block", () => {
    expect(withoutJsonAnswer('[{"a":1}]')).toBe("");
  });

  test("returns nothing when only a block was written", () => {
    expect(withoutJsonAnswer('```json\n{"a":1}\n```')).toBe("");
  });

  test("drops a json object written after a preface", () => {
    expect(
      withoutJsonAnswer(
        'Here is the report:\n{"overview":"x","conclusion":"y"}',
      ),
    ).toBe("Here is the report:");
  });

  test("drops a json array written after a preface", () => {
    expect(withoutJsonAnswer('Summary\n\n[{"a":1}]')).toBe("Summary");
  });

  test("drops a json value that is spread over lines", () => {
    expect(withoutJsonAnswer('Report.\n  {\n    "a": 1\n  }\nDone.')).toBe(
      "Report.",
    );
  });

  test("drops a tilde block with a language", () => {
    expect(withoutJsonAnswer('Text.\n~~~json\n{"a":1}\n~~~\nDone.')).toBe(
      "Text.\nDone.",
    );
  });

  test("drops a tilde block without a language", () => {
    expect(withoutJsonAnswer("Text.\n~~~\nplain\n~~~")).toBe("Text.");
  });

  test("keeps a prose that has no json", () => {
    expect(withoutJsonAnswer("First line.\nSecond line.")).toBe(
      "First line.\nSecond line.",
    );
  });

  test("keeps a line of a markdown link", () => {
    expect(withoutJsonAnswer("Text.\n[設計の文書](docs/design.md)")).toBe(
      "Text.\n[設計の文書](docs/design.md)",
    );
  });

  test("keeps a line of a reference definition", () => {
    expect(withoutJsonAnswer("Text.\n[1]: https://example.com")).toBe(
      "Text.\n[1]: https://example.com",
    );
  });

  test("keeps a line of a numbered link", () => {
    expect(withoutJsonAnswer("Text.\n[1](docs/design.md)")).toBe(
      "Text.\n[1](docs/design.md)",
    );
  });

  test.each([
    ["a bracket alone", "["],
    ["an array of objects", '[{"a":1}]'],
    ["an array of strings", '["a"]'],
    ["an array of numbers", "[1, 2]"],
    ["a negative number", "[-1]"],
    ["an empty array", "[]"],
    ["a nested array", "[[1]]"],
    ["a bracket and a space", "[ 1 ]"],
  ])("drops a json array that starts with %s", (_case, line) => {
    expect(withoutJsonAnswer(`Text.\n${line}\nMore.`)).toBe("Text.");
  });

  test("keeps a prose that has a bracket in the middle of a line", () => {
    expect(withoutJsonAnswer("See the list [1] and {the map}.")).toBe(
      "See the list [1] and {the map}.",
    );
  });
});
