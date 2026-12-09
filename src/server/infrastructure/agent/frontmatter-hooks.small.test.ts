import { describe, expect, test } from "bun:test";

import { hasFrontmatterHooks } from "@/server/infrastructure/agent/frontmatter-hooks";

function document(frontmatter: string, body = "# Body\n"): string {
  return `---\n${frontmatter}\n---\n${body}`;
}

describe("hasFrontmatterHooks", () => {
  test("finds a hooks key with a block value", () => {
    const text = document(
      "name: lint\nhooks:\n  PreToolUse:\n    - hooks:\n        - type: command\n          command: ./run.sh",
    );

    expect(hasFrontmatterHooks(text)).toBe(true);
  });

  test("finds a hooks key with an empty value", () => {
    expect(hasFrontmatterHooks(document("name: lint\nhooks:"))).toBe(true);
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
    expect(hasFrontmatterHooks(document(frontmatter))).toBe(true);
  });

  test("finds a hooks key brought in by a merge key", () => {
    const frontmatter = "base: &base\n  hooks: {}\n<<: *base";

    expect(hasFrontmatterHooks(document(frontmatter))).toBe(true);
  });

  test("finds a hooks key in a frontmatter that is not valid YAML", () => {
    const frontmatter = "description: a: b\nhooks:\n  Stop: []";

    expect(hasFrontmatterHooks(document(frontmatter))).toBe(true);
  });

  test("finds a case-folded hooks key in a frontmatter that is not valid YAML", () => {
    const frontmatter = "description: a: b\nHOOKS: {}";

    expect(hasFrontmatterHooks(document(frontmatter))).toBe(true);
  });

  test("finds a hooks key inside a flow mapping that is not valid YAML", () => {
    const frontmatter = "{ description: a: b, hooks: {} }";

    expect(hasFrontmatterHooks(document(frontmatter))).toBe(true);
  });

  test("reads a frontmatter with CRLF line breaks", () => {
    const text = "---\r\nname: lint\r\nhooks: {}\r\n---\r\nbody\r\n";

    expect(hasFrontmatterHooks(text)).toBe(true);
  });

  test("reads a frontmatter after a byte order mark", () => {
    expect(hasFrontmatterHooks(`﻿${document("hooks: {}")}`)).toBe(true);
  });

  test("reads a frontmatter that is never closed", () => {
    expect(hasFrontmatterHooks("---\nname: lint\nhooks: {}\n")).toBe(true);
  });

  test("does not find hooks in a frontmatter without the key", () => {
    expect(hasFrontmatterHooks(document("name: lint\ndescription: x"))).toBe(
      false,
    );
  });

  test("does not take a key nested under another key for a top-level key", () => {
    const frontmatter = "name: lint\nmetadata:\n  hooks: documented";

    expect(hasFrontmatterHooks(document(frontmatter))).toBe(false);
  });

  test("does not take the word in a value for a key", () => {
    expect(hasFrontmatterHooks(document("description: runs hooks"))).toBe(
      false,
    );
  });

  test("does not take the word in an invalid-YAML value for a key", () => {
    const frontmatter = "description: set up hooks: see the docs";

    expect(hasFrontmatterHooks(document(frontmatter))).toBe(false);
  });

  test("does not take a similar key for hooks", () => {
    expect(hasFrontmatterHooks(document("hook: x\nhooks-dir: y"))).toBe(false);
  });

  test("does not find hooks in the body", () => {
    const text = document("name: lint", "hooks:\n  Stop: []\n");

    expect(hasFrontmatterHooks(text)).toBe(false);
  });

  test("finds nothing without a frontmatter", () => {
    expect(hasFrontmatterHooks("hooks: {}\n")).toBe(false);
  });

  test("finds nothing in a document whose first line only starts like a delimiter", () => {
    expect(hasFrontmatterHooks("---- not a delimiter\nhooks: {}\n---\n")).toBe(
      false,
    );
  });

  test("finds nothing in a frontmatter that is a list", () => {
    expect(hasFrontmatterHooks(document("- hooks\n- name"))).toBe(false);
  });

  test("finds nothing in an empty frontmatter", () => {
    expect(hasFrontmatterHooks("---\n---\nbody\n")).toBe(false);
  });
});
