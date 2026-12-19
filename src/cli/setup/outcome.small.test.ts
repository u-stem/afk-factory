import { describe, expect, test } from "bun:test";

import { createStyle } from "@/cli/lib/style";
import { type Outcome, outcomeLines } from "@/cli/setup/outcome";

const PIPE = {
  style: createStyle(false),
  width: undefined,
  place: (path: string) => path,
};

const MARKED = {
  style: createStyle(false, true),
  width: 80,
  place: (path: string) => path.replace("/Users/example", "~"),
};

const COLORED = { ...MARKED, style: createStyle(true) };

const BASE: Outcome = {
  state: "ok",
  label: "GitHub",
  text: "ログインしています",
};

describe("outcomeLines in a pipe", () => {
  test.each([
    ["done", "  [完了]   GitHub      x"],
    ["ok", "  [済み]   GitHub      x"],
    ["needs", "  [要対応] GitHub      x"],
    ["unconfirmed", "  [要確認] GitHub      x"],
    ["skipped", "  [省略]   GitHub      x"],
  ] as const)("labels the state %s", (state, line) => {
    expect(outcomeLines({ ...BASE, state, text: "x" }, PIPE)).toEqual([line]);
  });

  test("adds the value after the text", () => {
    expect(
      outcomeLines({ ...BASE, label: "afkctl", sub: "/a/afkctl" }, PIPE)[0],
    ).toBe("  [済み]   afkctl      ログインしています  /a/afkctl");
  });

  test("puts the next steps under the line, deeper", () => {
    expect(
      outcomeLines(
        {
          ...BASE,
          state: "needs",
          next: [
            "a",
            { command: "gh auth login" },
            { label: "場所", path: "/p" },
          ],
        },
        PIPE,
      ).slice(1),
    ).toEqual(["      a", "      gh auth login", "      場所: /p"]);
  });
});

describe("outcomeLines in a terminal", () => {
  test.each([
    ["done", "  ✓ GitHub      x"],
    ["ok", "  ✓ GitHub      x"],
    ["needs", "  ! GitHub      x"],
    ["unconfirmed", "  ! GitHub      x"],
    ["skipped", "  - GitHub      x"],
  ] as const)("marks the state %s", (state, line) => {
    expect(outcomeLines({ ...BASE, state, text: "x" }, MARKED)).toEqual([line]);
  });

  test("lines the text up after a name of full-width characters", () => {
    expect(
      outcomeLines(
        { ...BASE, label: "サービス", text: "動いています" },
        MARKED,
      ),
    ).toEqual(["  ✓ サービス    動いています"]);
  });

  test("adds the value dimly and shortens a path", () => {
    expect(
      outcomeLines(
        { ...BASE, sub: "/Users/example/.local/bin/afkctl" },
        COLORED,
      )[0],
    ).toBe(
      "  \u001b[32m✓\u001b[39m GitHub      ログインしています  \u001b[2m~/.local/bin/afkctl\u001b[22m",
    );
  });

  test("puts a command under the text in cyan", () => {
    expect(
      outcomeLines(
        { ...BASE, state: "needs", next: [{ command: "gh auth login" }] },
        COLORED,
      )[1],
    ).toBe("                \u001b[36mgh auth login\u001b[39m");
  });

  test("writes a sentence dimly and a command in it in cyan", () => {
    expect(
      outcomeLines(
        { ...BASE, state: "needs", next: ["試すには afkctl setup で"] },
        COLORED,
      )[1],
    ).toBe(
      "                \u001b[2m試すには \u001b[22m\u001b[36mafkctl setup\u001b[39m\u001b[2m で\u001b[22m",
    );
  });

  test("shortens a path in a place line", () => {
    expect(
      outcomeLines(
        {
          ...BASE,
          next: [{ label: "データベース", path: "/Users/example/a.db" }],
        },
        MARKED,
      )[1],
    ).toBe("                データベース: ~/a.db");
  });

  test("wraps a long sentence under the text", () => {
    expect(
      outcomeLines(
        { ...BASE, next: ["あいうえおかきくけこ"] },
        { ...MARKED, width: 16 + 2 + 10 },
      ).slice(1),
    ).toEqual(["                あいうえお", "                かきくけこ"]);
  });

  test("does not wrap when the width is unknown", () => {
    expect(
      outcomeLines(
        { ...BASE, next: ["あいうえおかきくけこ"] },
        { ...MARKED, width: undefined },
      ).slice(1),
    ).toEqual(["                あいうえおかきくけこ"]);
  });

  test("does not cut a command", () => {
    expect(
      outcomeLines(
        { ...BASE, next: [{ command: "x".repeat(90) }] },
        MARKED,
      ).slice(1),
    ).toEqual([`                ${"x".repeat(90)}`]);
  });
});
