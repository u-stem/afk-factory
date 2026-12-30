import { describe, expect, test } from "bun:test";

import { commandText, failureLine, hintText } from "@/cli/lib/message";
import { createStyle } from "@/cli/lib/style";

const DIM = (text: string) => `\u001b[2m${text}\u001b[22m`;
const CYAN = (text: string) => `\u001b[36m${text}\u001b[39m`;

describe("hintText", () => {
  test("returns the text as it is without color", () => {
    expect(
      hintText(createStyle(false), "一覧は afktory list で見られます。"),
    ).toBe("一覧は afktory list で見られます。");
  });

  test("dims the sentence and paints the command cyan", () => {
    expect(
      hintText(createStyle(true), "一覧は afktory list で見られます。"),
    ).toBe(`${DIM("一覧は ")}${CYAN("afktory list")}${DIM(" で見られます。")}`);
  });

  test("keeps the cyan out of the dim", () => {
    const text = hintText(createStyle(true), "afktory list か afktory show で");
    const inDim = text
      .split("\u001b[2m")
      .slice(1)
      .map((part) => part.split("\u001b[22m")[0]);

    expect(inDim.some((part) => part?.includes("\u001b[36m"))).toBe(false);
  });

  test("ends a command at a full-width parenthesis", () => {
    expect(hintText(createStyle(true), "（afktory list --done）")).toBe(
      `${DIM("（")}${CYAN("afktory list --done")}${DIM("）")}`,
    );
  });

  test("leaves the period after a command out of the command", () => {
    expect(hintText(createStyle(true), "試すには afktory setup.")).toBe(
      `${DIM("試すには ")}${CYAN("afktory setup")}${DIM(".")}`,
    );
  });

  test("keeps a placeholder in the command", () => {
    expect(
      hintText(
        createStyle(true),
        "afktory edit 5 --description-file <パス> を使う",
      ),
    ).toBe(
      `${CYAN("afktory edit 5 --description-file <パス>")}${DIM(" を使う")}`,
    );
  });

  test("paints a command at the start without an empty dim", () => {
    expect(hintText(createStyle(true), "afktory list")).toBe(
      CYAN("afktory list"),
    );
  });

  test("dims a sentence that has no command", () => {
    expect(hintText(createStyle(true), "もう一度試してください。")).toBe(
      DIM("もう一度試してください。"),
    );
  });

  test("does not paint a word that only ends with the name of the command", () => {
    expect(hintText(createStyle(true), "bin/afktory list")).toBe(
      DIM("bin/afktory list"),
    );
  });

  test("does not paint the name of the app in a sentence", () => {
    expect(hintText(createStyle(true), "afktory に接続できません")).toBe(
      DIM("afktory に接続できません"),
    );
  });

  test("keeps the text of a sentence that has two commands in order", () => {
    const plain = hintText(
      createStyle(false),
      "afktory list か afktory show で",
    );

    expect(plain).toBe("afktory list か afktory show で");
  });
});

describe("commandText", () => {
  test("returns the text as it is without color", () => {
    expect(
      commandText(createStyle(false), "一覧は afktory list で見られます。"),
    ).toBe("一覧は afktory list で見られます。");
  });

  test("paints only the command and leaves the sentence as it is", () => {
    expect(
      commandText(createStyle(true), "一覧は afktory list で見られます。"),
    ).toBe(`一覧は ${CYAN("afktory list")} で見られます。`);
  });
});

describe("failureLine", () => {
  test("starts with the tool name when the output is not a terminal", () => {
    expect(failureLine(createStyle(false), "見つかりません。")).toBe(
      "afktory: 見つかりません。",
    );
  });

  test("starts with a red mark on a terminal", () => {
    expect(failureLine(createStyle(true), "見つかりません。")).toBe(
      "\u001b[31m✗\u001b[39m 見つかりません。",
    );
  });

  test("starts with a plain mark on a terminal without color", () => {
    expect(failureLine(createStyle(false, true), "見つかりません。")).toBe(
      "✗ 見つかりません。",
    );
  });
});
