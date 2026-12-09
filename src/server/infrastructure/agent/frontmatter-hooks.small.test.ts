import { describe, expect, test } from "bun:test";

import {
  checkFrontmatterHooks,
  MAX_FRONTMATTER_LENGTH,
} from "@/server/infrastructure/agent/frontmatter-hooks";

function document(frontmatter: string, body = "# Body\n"): string {
  return `---\n${frontmatter}\n---\n${body}`;
}

describe("checkFrontmatterHooks", () => {
  test("finds a hooks key with a block value", () => {
    const text = document(
      "name: lint\nhooks:\n  PreToolUse:\n    - hooks:\n        - type: command\n          command: ./run.sh",
    );

    expect(checkFrontmatterHooks(text)).toBe("hooks");
  });

  test("finds a hooks key with an empty value", () => {
    expect(checkFrontmatterHooks(document("name: lint\nhooks:"))).toBe("hooks");
  });

  test.each([
    ["Hooks", "Hooks: {}"],
    ["HOOKS", "HOOKS: {}"],
    ["a full-width spelling", "ｈｏｏｋｓ: {}"],
    ["a quoted key", '"hooks": {}'],
    ["a single-quoted key", "'hooks': {}"],
    ["a complex key", "? hooks\n: {}"],
    ["a flow mapping", "{ name: lint, hooks: {} }"],
    ["a uniformly indented mapping", "  name: lint\n  hooks: {}"],
  ])("finds the key written as %s", (_case, frontmatter) => {
    expect(checkFrontmatterHooks(document(frontmatter))).toBe("hooks");
  });

  test("finds a hooks key brought in by a merge key", () => {
    const frontmatter = "base: &base\n  hooks: {}\n<<: *base";

    expect(checkFrontmatterHooks(document(frontmatter))).toBe("hooks");
  });

  test("finds a hooks key in a frontmatter that is not valid YAML", () => {
    const frontmatter = "description: a: b\nhooks:\n  Stop: []";

    expect(checkFrontmatterHooks(document(frontmatter))).toBe("hooks");
  });

  test("finds a case-folded hooks key in a frontmatter that is not valid YAML", () => {
    const frontmatter = "description: a: b\nHOOKS: {}";

    expect(checkFrontmatterHooks(document(frontmatter))).toBe("hooks");
  });

  test("finds a hooks key inside a flow mapping that is not valid YAML", () => {
    const frontmatter = "{ description: a: b, hooks: {} }";

    expect(checkFrontmatterHooks(document(frontmatter))).toBe("hooks");
  });

  test("reads a frontmatter with CRLF line breaks", () => {
    const text = "---\r\nname: lint\r\nhooks: {}\r\n---\r\nbody\r\n";

    expect(checkFrontmatterHooks(text)).toBe("hooks");
  });

  test("reads a frontmatter after a byte order mark", () => {
    expect(checkFrontmatterHooks(`﻿${document("hooks: {}")}`)).toBe("hooks");
  });

  test("reads a frontmatter that is never closed", () => {
    expect(checkFrontmatterHooks("---\nname: lint\nhooks: {}\n")).toBe("hooks");
  });

  test("does not find hooks in a frontmatter without the key", () => {
    expect(checkFrontmatterHooks(document("name: lint\ndescription: x"))).toBe(
      "none",
    );
  });

  test("does not take a key nested under another key for a top-level key", () => {
    const frontmatter = "name: lint\nmetadata:\n  hooks: documented";

    expect(checkFrontmatterHooks(document(frontmatter))).toBe("none");
  });

  test("does not take the word in a value for a key", () => {
    expect(checkFrontmatterHooks(document("description: runs hooks"))).toBe(
      "none",
    );
  });

  test("does not take the word in an invalid-YAML value for a key", () => {
    const frontmatter = "description: set up hooks: see the docs";

    expect(checkFrontmatterHooks(document(frontmatter))).toBe("none");
  });

  test("does not take a similar key for hooks", () => {
    expect(checkFrontmatterHooks(document("hook: x\nhooks-dir: y"))).toBe(
      "none",
    );
  });

  test("does not find hooks in the body", () => {
    const text = document("name: lint", "hooks:\n  Stop: []\n");

    expect(checkFrontmatterHooks(text)).toBe("none");
  });

  test("finds nothing without a frontmatter", () => {
    expect(checkFrontmatterHooks("hooks: {}\n")).toBe("none");
  });

  test("finds nothing in a document whose first line only starts like a delimiter", () => {
    expect(
      checkFrontmatterHooks("---- not a delimiter\nhooks: {}\n---\n"),
    ).toBe("none");
  });

  test("finds nothing in a frontmatter that is a list", () => {
    expect(checkFrontmatterHooks(document("- hooks\n- name"))).toBe("none");
  });

  test("finds nothing in an empty frontmatter", () => {
    expect(checkFrontmatterHooks("---\n---\nbody\n")).toBe("none");
  });

  describe("delimiters at least as permissive as the reader's", () => {
    // 読み手の正規表現は、`^---\s*\n([\s\S]*?)---\s*\n?`。
    test.each([
      ["a space", " "],
      ["a no-break space", "\u00A0"],
      ["a form feed", "\f"],
      ["a vertical tab", "\v"],
      ["an em space", "\u2003"],
      ["an ideographic space", "\u3000"],
      ["a byte order mark", "\uFEFF"],
      ["a tab and spaces", " \t "],
      ["a lone carriage return and a line feed", "\r"],
    ])("finds hooks after --- followed by %s", (_case, space) => {
      expect(checkFrontmatterHooks(`---${space}\nhooks: {}\n---\n`)).toBe(
        "hooks",
      );
    });

    test("finds hooks after --- followed by two carriage returns and a line feed", () => {
      expect(checkFrontmatterHooks("---\r\r\nhooks: {}\n---\n")).toBe("hooks");
    });

    test("finds hooks after --- followed by a blank line", () => {
      expect(checkFrontmatterHooks("---\n\nhooks: {}\n---\n")).toBe("hooks");
    });

    test("finds hooks when the closing --- has no line break after it", () => {
      expect(checkFrontmatterHooks("---\nhooks: {}\n---")).toBe("hooks");
    });

    test.each([
      ["a space", " "],
      ["a no-break space", "\u00A0"],
      ["an ideographic space", "\u3000"],
    ])(
      "finds hooks when the closing --- is followed by %s and the end",
      (_c, space) => {
        expect(checkFrontmatterHooks(`---\nhooks: {}\n---${space}`)).toBe(
          "hooks",
        );
      },
    );

    test("finds hooks after a byte order mark and blank lines before the first ---", () => {
      expect(checkFrontmatterHooks("\uFEFF\n\n---\nhooks: {}\n---\n")).toBe(
        "hooks",
      );
    });

    test("finds hooks when a --- in the middle of a line would close the reader's frontmatter", () => {
      expect(checkFrontmatterHooks("---\nname: a---b\nhooks: {}\n---\n")).toBe(
        "hooks",
      );
    });

    test("finds hooks that come before a --- in the middle of a line", () => {
      expect(checkFrontmatterHooks("---\nhooks: {}\nname: a---b\n---\n")).toBe(
        "hooks",
      );
    });

    test("finds nothing when no delimiter line opens the file", () => {
      expect(checkFrontmatterHooks("---hooks: {}\n---\n")).toBe("none");
    });
  });

  describe("a frontmatter of several YAML documents", () => {
    test("finds hooks in a later document", () => {
      expect(checkFrontmatterHooks("---\na: 1\n...\nhooks: {}\n---\n")).toBe(
        "hooks",
      );
    });

    test("finds nothing when no document has the key", () => {
      expect(checkFrontmatterHooks("---\na: 1\n...\nb: 2\n---\n")).toBe("none");
    });
  });

  describe("a frontmatter that is not a mapping", () => {
    test("scans the lines of a scalar", () => {
      expect(checkFrontmatterHooks("---\njust text\n---\n")).toBe("none");
    });

    test("scans the lines of a list that has a key-like line", () => {
      expect(checkFrontmatterHooks("---\n- a\n- b: c\n---\n")).toBe("none");
    });
  });

  describe("the text scan of a frontmatter that is not valid YAML", () => {
    test.each([
      ["an indented key", "a: b: c\n  hooks: {}"],
      ["a key in a flow mapping", '{ x: a: b, "hooks": {} }'],
      ["an upper-case key", "a: b: c\nHOOKS: {}"],
    ])("finds %s", (_case, frontmatter) => {
      expect(checkFrontmatterHooks(document(frontmatter))).toBe("hooks");
    });
  });

  describe("a frontmatter that is too long", () => {
    test("is not scanned at the length limit plus one", () => {
      const frontmatter = `name: a: b\n${"x".repeat(MAX_FRONTMATTER_LENGTH)}`;

      expect(checkFrontmatterHooks(document(frontmatter))).toBe("too_large");
    });

    test("is scanned at the length limit", () => {
      const frontmatter = `name: a: b\n${"\n".repeat(MAX_FRONTMATTER_LENGTH - 12)}`;

      expect(checkFrontmatterHooks(document(frontmatter))).toBe("none");
    });

    test("gives up on a file with no closing delimiter and a long body", () => {
      const text = `---\nname: a\n${"x".repeat(MAX_FRONTMATTER_LENGTH)}`;

      expect(checkFrontmatterHooks(text)).toBe("too_large");
    });

    test("does not count a long body after a closing delimiter", () => {
      const text = document("name: a", "x".repeat(2 * MAX_FRONTMATTER_LENGTH));

      expect(checkFrontmatterHooks(text)).toBe("none");
    });

    test.each([
      ["blank lines", "\n"],
      ["spaces", " "],
      ["commas", ","],
      ["braces", "{"],
    ])("answers quickly for a pathological file of %s", (_case, unit) => {
      const text = `---\nname: a: b\n${unit.repeat(1_000_000)}`;
      const started = performance.now();

      checkFrontmatterHooks(text);

      expect(performance.now() - started).toBeLessThan(500);
    });

    test("answers quickly for the longest scanned block of blank lines", () => {
      const frontmatter = `name: a: b${"\n".repeat(MAX_FRONTMATTER_LENGTH - 20)}`;
      const started = performance.now();

      checkFrontmatterHooks(document(frontmatter));

      expect(performance.now() - started).toBeLessThan(500);
    });
  });
});
