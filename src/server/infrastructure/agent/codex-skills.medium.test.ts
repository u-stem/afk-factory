import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { readCodexSkills } from "@/server/infrastructure/agent/codex-skills";

let ext: string;

beforeEach(() => {
  ext = mkdtempSync(join(tmpdir(), "codex-skills-"));
});

afterEach(() => {
  rmSync(ext, { recursive: true, force: true });
});

const pathOf = (name: string) => join(ext, "plugin/skills", name, "SKILL.md");

function write(name: string, text: string): void {
  mkdirSync(dirname(pathOf(name)), { recursive: true });
  writeFileSync(pathOf(name), text);
}

describe("readCodexSkills", () => {
  test("reads what each named skill is for", () => {
    write("lint", "---\nname: lint\ndescription: Lints it.\n---\nSteps");
    write("deploy", "---\ndescription: Deploys it.\n---\nSteps");
    write("another", "---\ndescription: Not handed over.\n---\n");

    expect(readCodexSkills(ext, ["deploy", "lint"])).toEqual([
      { name: "deploy", description: "Deploys it.", path: pathOf("deploy") },
      { name: "lint", description: "Lints it.", path: pathOf("lint") },
    ]);
  });

  test.each([
    ["no head", "Steps", ""],
    ["an empty head", "---\n\n---\nSteps", ""],
    ["another head", "---\nname: a\n---\nSteps", ""],
    [
      "a description of many lines",
      "---\ndescription: |\n  One\n  two\n---\n",
      "One two",
    ],
    [
      "a very long description",
      `---\ndescription: ${"x".repeat(2000)}\n---\n`,
      `${"x".repeat(1024)}…`,
    ],
  ])("takes a skill with %s", (_case, text, description) => {
    write("a", text);

    expect(readCodexSkills(ext, ["a"])).toEqual([
      { name: "a", description, path: pathOf("a") },
    ]);
  });

  test("leaves out a skill that only a person may call", () => {
    write("a", "---\ndisable-model-invocation: true\n---\nSteps");

    expect(readCodexSkills(ext, ["a"])).toEqual([]);
  });

  test("refuses a skill with hooks, which would be skipped in silence", () => {
    write("a", "---\nhooks: { PreToolUse: [] }\n---\nSteps");

    expect(() => readCodexSkills(ext, ["a"])).toThrow(
      "codex cannot run the hooks of the skill a",
    );
  });
});
