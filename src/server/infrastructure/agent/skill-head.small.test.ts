import { describe, expect, test } from "bun:test";

import { readSkillHead } from "@/server/infrastructure/agent/skill-head";

const NOTHING = { purpose: "", personOnly: false, hooks: false };
const LINT = { ...NOTHING, purpose: "Lints it." };

describe("readSkillHead", () => {
  test.each([
    ["plain", "---\ndescription: Lints it.\n---\nSteps"],
    ["a byte order mark", "\ufeff---\ndescription: Lints it.\n---\n"],
    ["spaces after the first ---", "--- \t\ndescription: Lints it.\n---\n"],
    ["CRLF", "---\r\ndescription: Lints it.\r\n---\r\nSteps"],
  ])("finds the frontmatter of a file with %s", (_case, content) => {
    expect(readSkillHead(content)).toEqual(LINT);
  });

  test.each([
    ["the first paragraph without a description", "---\nname: a\n---\n"],
    ["the first paragraph without a frontmatter", ""],
  ])("takes %s", (_case, head) => {
    const body = "# Lint\n\nLints\nit.\n\nAnother paragraph.\n";

    expect(readSkillHead(`${head}${body}`).purpose).toBe("Lints\nit.");
  });

  test("puts when to use it after what it is", () => {
    const content =
      "---\ndescription: Lints it.\nwhen_to_use: Before a commit.\n---\n";

    expect(readSkillHead(content).purpose).toBe("Lints it. Before a commit.");
  });

  test.each([
    ["an empty file", ""],
    ["an empty frontmatter", "---\n---\n"],
    ["a list as the frontmatter", "---\n- hooks\n---\n"],
    ["values of other types", "---\ndescription: [a]\n---\n"],
  ])("finds nothing in %s", (_case, content) => {
    expect(readSkillHead(content)).toEqual(NOTHING);
  });

  test("takes a frontmatter that is not closed as the body", () => {
    expect(readSkillHead("---\nname: a\n\nLints it.")).toEqual({
      ...NOTHING,
      purpose: "---\nname: a",
    });
  });

  // Claude Code は、行の途中の `---` でも閉じる。見落とすと、Claude では動くフックを、黙って飛ばす。
  test.each([["  ---"], ["--- # end"]])(
    "finds the hooks before a closing line that it does not know (%j)",
    (closing) => {
      const content = `---\nhooks: {}\n${closing}\nSteps`;

      expect(readSkillHead(content).hooks).toBe(true);
    },
  );

  test("finds a skill that only a person may call", () => {
    const content = "---\ndisable-model-invocation: true\n---\n";

    expect(readSkillHead(content).personOnly).toBe(true);
  });

  test.each([
    ["the flow form", "---\nhooks: { PreToolUse: [] }\n---\n"],
    ["the block form", "---\nhooks:\n  PreToolUse: []\n---\n"],
    ["an empty value", "---\nhooks:\n---\n"],
    ["spaces after the first ---", "---  \nhooks: {}\n---\n"],
    ["a byte order mark", "\ufeff---\nhooks: {}\n---\n"],
  ])("finds the hooks in %s", (_case, content) => {
    expect(readSkillHead(content).hooks).toBe(true);
  });

  // Claude Code は、読めない frontmatter を捨てずに、値を引用符で包んで読み直す。
  describe("of a frontmatter that is not valid YAML", () => {
    const BROKEN = "description: Deploys it. Use when: asked";

    test("reads the values of the lines as they are", () => {
      expect(readSkillHead(`---\n${BROKEN}\n---\n`)).toEqual({
        ...NOTHING,
        purpose: "Deploys it. Use when: asked",
      });
    });

    test.each([["true"], ["true "], ['"true"'], ["true # only me"]])(
      "finds a skill that only a person may call (%j)",
      (value) => {
        const content = `---\n${BROKEN}\ndisable-model-invocation: ${value}\n---\n`;

        expect(readSkillHead(content).personOnly).toBe(true);
      },
    );

    test.each([["|"], [">-"]])(
      "takes the first paragraph for a description of many lines (%s)",
      (mark) => {
        const content = `---\nargument-hint: [a] [b]\ndescription: ${mark}\n  Deploys it.\n---\nSteps`;

        expect(readSkillHead(content).purpose).toBe("Steps");
      },
    );

    test.each([["hooks: {}"], ['"hooks": {}'], ["hooks:\n  Stop: []"]])(
      "finds the hooks in %j",
      (hooks) => {
        expect(readSkillHead(`---\n${BROKEN}\n${hooks}\n---\n`).hooks).toBe(
          true,
        );
      },
    );

    test("does not take a value that names hooks for hooks", () => {
      const content = `---\n${BROKEN} about hooks: a\n---\n`;

      expect(readSkillHead(content).hooks).toBe(false);
    });
  });
});
