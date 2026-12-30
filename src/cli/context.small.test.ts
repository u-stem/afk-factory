import { describe, expect, test } from "bun:test";

import { advise, printDetail, printSuccess } from "@/cli/context";
import { fakeContext } from "@/cli/fakes.test-support";
import { createStyle } from "@/cli/lib/style";

describe("printSuccess", () => {
  test("writes the sentence as it is when the output is not a terminal", () => {
    const { context, stdout } = fakeContext();

    printSuccess(context, "#3 を保留にしました。");

    expect(stdout()).toBe("#3 を保留にしました。\n");
  });

  test("puts a green check before the sentence on a terminal", () => {
    const { context, stdout } = fakeContext({}, { style: createStyle(true) });

    printSuccess(context, "#3 を保留にしました。");

    expect(stdout()).toBe("\u001b[32m✓\u001b[39m #3 を保留にしました。\n");
  });

  test("puts the check before the sentence on a terminal without color", () => {
    const { context, stdout } = fakeContext(
      {},
      { style: createStyle(false, true) },
    );

    printSuccess(context, "#3 を保留にしました。");

    expect(stdout()).toBe("✓ #3 を保留にしました。\n");
  });
});

describe("printDetail", () => {
  test("writes the line as it is when the output is not a terminal", () => {
    const { context, stdout } = fakeContext();

    printDetail(context, "画面: http://127.0.0.1:23500");

    expect(stdout()).toBe("画面: http://127.0.0.1:23500\n");
  });

  test("indents the line by the width of the mark on a terminal", () => {
    const { context, stdout } = fakeContext(
      {},
      { style: createStyle(false, true) },
    );

    printDetail(context, "画面: http://127.0.0.1:23500");

    expect(stdout()).toBe("  画面: http://127.0.0.1:23500\n");
  });
});

describe("advise", () => {
  test("writes the line as it is when the output is not a terminal", () => {
    const { context, stderr } = fakeContext();

    advise(context, "戻すには: afktory release 3");

    expect(stderr()).toBe("戻すには: afktory release 3\n");
  });

  test("dims the sentence and paints the command on a terminal", () => {
    const { context, stderr } = fakeContext(
      {},
      { errStyle: createStyle(true) },
    );

    advise(context, "戻すには: afktory release 3");

    expect(stderr()).toBe(
      "\u001b[2m戻すには: \u001b[22m\u001b[36mafktory release 3\u001b[39m\n",
    );
  });

  test("removes control characters before it paints", () => {
    const { context, stderr } = fakeContext(
      {},
      { errStyle: createStyle(true) },
    );

    advise(context, "a\u001b[2Jb afktory list");

    expect(stderr()).toBe(
      "\u001b[2ma[2Jb \u001b[22m\u001b[36mafktory list\u001b[39m\n",
    );
  });
});
