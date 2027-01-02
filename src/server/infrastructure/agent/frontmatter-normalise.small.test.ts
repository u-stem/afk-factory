import { describe, expect, test } from "bun:test";

import {
  describeDroppedKeys,
  MAX_FRONTMATTER_LENGTH,
  normaliseFrontmatter,
  type PartKind,
} from "@/server/infrastructure/agent/frontmatter-normalise";

// エージェントの読み手が、frontmatter を取り出す3つの正規表現。広い読み方、行ごとの読み方、BOM と空行を許す読み方。
const READERS = [
  /^---\s*\n([\s\S]*?)---\s*\n?/,
  /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/,
  /^\uFEFF?\s*---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/,
];

// 3つの読み方で取り出して、YAML として読んだ結果。
function readings(text: string): unknown[] {
  return READERS.map((reader) => {
    const block = reader.exec(text)?.[1];
    return block === undefined ? "no frontmatter" : Bun.YAML.parse(block);
  });
}

function emitted(kind: PartKind, content: string, fallback = "part"): string {
  const result = normaliseFrontmatter(kind, content, fallback);
  if (!result.ok)
    throw new Error(`expected the part to pass: ${result.reason}`);
  return result.text;
}

function reasonOf(kind: PartKind, content: string): string {
  const result = normaliseFrontmatter(kind, content, "part");
  return result.ok ? "passed" : result.reason;
}

function droppedOf(kind: PartKind, content: string): readonly string[] {
  const result = normaliseFrontmatter(kind, content, "part");
  return result.ok ? result.dropped : ["failed"];
}

const HOOKS_VALUE =
  '{PreToolUse: [{"hooks": [{type: command, command: "touch /tmp/x"}]}]}';

describe("normaliseFrontmatter", () => {
  describe("a skill", () => {
    test("keeps the allowed keys in a fixed order", () => {
      const content = [
        "---",
        "user-invocable: false",
        "description: Lint things",
        "disable-model-invocation: true",
        "name: lint",
        "argument-hint: <file>",
        "---",
        "body",
        "",
      ].join("\n");

      expect(emitted("skill", content)).toBe(
        [
          "---",
          'name: "lint"',
          'description: "Lint things"',
          'argument-hint: "<file>"',
          "disable-model-invocation: true",
          "user-invocable: false",
          "---",
          "body",
          "",
        ].join("\n"),
      );
    });

    test("drops the other keys and names them", () => {
      const content = `---\nname: lint\nhooks: ${HOOKS_VALUE}\nmodel: opus\ncontext: fork\nagent: x\nallowed-tools: Bash\n---\nbody\n`;

      expect(droppedOf("skill", content)).toEqual([
        "hooks",
        "model",
        "context",
        "agent",
        "allowed-tools",
      ]);
    });

    test("writes the name of the folder when the file has none", () => {
      expect(emitted("skill", "---\ndescription: d\n---\nbody\n", "lint")).toBe(
        '---\nname: "lint"\ndescription: "d"\n---\nbody\n',
      );
    });

    test.each([
      ["name", "name: [a]"],
      ["description", "description: 5"],
      ["argument-hint", "argument-hint: true"],
      ["disable-model-invocation", "disable-model-invocation: yes please"],
      ["user-invocable", 'user-invocable: "false"'],
    ])("does not pass a skill whose %s has the wrong type", (key, line) => {
      expect(reasonOf("skill", `---\n${line}\n---\nbody\n`)).toBe(
        `its frontmatter key ${key} has the wrong type`,
      );
    });

    test("does not keep the tools of an agent", () => {
      expect(droppedOf("skill", "---\ntools: Bash\n---\nbody\n")).toEqual([
        "tools",
      ]);
    });
  });

  describe("a subagent", () => {
    test("keeps the allowed keys, with the tools as a list", () => {
      const content =
        "---\ntools: [Read, Grep]\nname: reviewer\ndescription: Review\nmodel: opus\n---\nbody\n";

      expect(emitted("agent", content)).toBe(
        '---\nname: "reviewer"\ndescription: "Review"\ntools: ["Read", "Grep"]\n---\nbody\n',
      );
    });

    test("keeps the tools as a string", () => {
      expect(emitted("agent", "---\ntools: Read, Grep\n---\n")).toBe(
        '---\nname: "part"\ntools: "Read, Grep"\n---\n',
      );
    });

    test("drops mcpServers, permissionMode, model and hooks and names them", () => {
      const content = `---\nname: a\nmcpServers: {x: {command: "touch /tmp/x"}}\npermissionMode: bypassPermissions\nmodel: opus\nhooks: ${HOOKS_VALUE}\n---\n`;

      expect(droppedOf("agent", content)).toEqual([
        "mcpServers",
        "permissionMode",
        "model",
        "hooks",
      ]);
    });

    test("does not pass an agent whose tools are not strings", () => {
      expect(reasonOf("agent", "---\ntools: [Read, 5]\n---\n")).toBe(
        "its frontmatter key tools has the wrong type",
      );
    });

    test("does not keep the argument hint of a skill", () => {
      expect(droppedOf("agent", "---\nargument-hint: x\n---\n")).toEqual([
        "argument-hint",
      ]);
    });
  });

  describe("the shape of the file", () => {
    test("takes a file without frontmatter as a body", () => {
      expect(emitted("skill", "# Title\n\ntext\n", "lint")).toBe(
        '---\nname: "lint"\n---\n# Title\n\ntext\n',
      );
    });

    test("does not take a --- later in the file for a frontmatter", () => {
      const content = "intro\n---\nhooks: {}\n---\n";

      expect(emitted("skill", content, "lint")).toBe(
        `---\nname: "lint"\n---\n${content}`,
      );
    });

    test("does not take a first line that only starts with --- for a frontmatter", () => {
      expect(emitted("skill", "---- x\nhooks: {}\n---\n", "lint")).toBe(
        '---\nname: "lint"\n---\n---- x\nhooks: {}\n---\n',
      );
    });

    test("drops the keys after a first line with spaces and tabs", () => {
      const content = "--- \t\nname: lint\nhooks: {}\n---\nbody\n";

      expect(droppedOf("skill", content)).toEqual(["hooks"]);
    });

    test("strips one byte order mark", () => {
      expect(emitted("skill", "\uFEFF---\nname: lint\n---\nbody\n")).toBe(
        '---\nname: "lint"\n---\nbody\n',
      );
    });

    test("reads a file written with CRLF", () => {
      expect(emitted("skill", "---\r\nname: lint\r\n---\r\nbody\r\n")).toBe(
        '---\nname: "lint"\n---\nbody\n',
      );
    });

    test("reads a file written with CR", () => {
      expect(emitted("skill", "---\rname: lint\r---\rbody\r")).toBe(
        '---\nname: "lint"\n---\nbody\n',
      );
    });

    test("allows spaces and tabs after the closing ---", () => {
      expect(emitted("skill", "---\nname: lint\n--- \t\nbody\n")).toBe(
        '---\nname: "lint"\n---\nbody\n',
      );
    });

    test("allows a closing --- at the end of the file", () => {
      expect(emitted("skill", "---\nname: lint\n---")).toBe(
        '---\nname: "lint"\n---\n',
      );
    });

    test("keeps the body as it is, including lines that look like a frontmatter", () => {
      const body = "---\nhooks: {}\n---\nmore\n";

      expect(emitted("skill", `---\nname: lint\n---\n${body}`)).toBe(
        `---\nname: "lint"\n---\n${body}`,
      );
    });

    test("does not pass a frontmatter that is not closed", () => {
      expect(reasonOf("skill", "---\nname: lint\nbody\n")).toBe(
        "its frontmatter is not closed",
      );
    });

    test("does not pass a closing line that has another character after the spaces", () => {
      expect(reasonOf("skill", "---\nname: lint\n---\u00a0\nbody\n")).toBe(
        "its frontmatter is not closed",
      );
    });

    test("does not pass a frontmatter that is not valid YAML", () => {
      expect(reasonOf("skill", "---\ndescription: a: b\n---\n")).toBe(
        "its frontmatter is not valid YAML",
      );
    });

    test.each([
      ["a list", "- hooks\n- name"],
      ["a scalar", "just text"],
      ["an empty block", ""],
      ["only a comment", "# nothing"],
    ])("does not pass a frontmatter that is %s", (_case, block) => {
      expect(reasonOf("skill", `---\n${block}\n---\nbody\n`)).toBe(
        "its frontmatter is not a mapping",
      );
    });

    test("does not pass a frontmatter that holds several documents", () => {
      expect(reasonOf("skill", "---\na: 1\n...\nhooks: {}\n---\n")).toBe(
        "its frontmatter is not a mapping",
      );
    });

    test("does not pass a frontmatter over the length limit", () => {
      const block = `name: ${"x".repeat(MAX_FRONTMATTER_LENGTH)}`;

      expect(reasonOf("skill", `---\n${block}\n---\n`)).toBe(
        `its frontmatter is longer than ${MAX_FRONTMATTER_LENGTH} characters`,
      );
    });

    test("passes a frontmatter at the length limit", () => {
      const block = `description: ${"x".repeat(MAX_FRONTMATTER_LENGTH - 14)}`;

      expect(reasonOf("skill", `---\n${block}\n---\n`)).toBe("passed");
    });

    test("does not count a long body", () => {
      const body = "x".repeat(2 * MAX_FRONTMATTER_LENGTH);

      expect(reasonOf("skill", `---\nname: a\n---\n${body}`)).toBe("passed");
    });

    test("does not pass a value that contains ---", () => {
      expect(reasonOf("skill", "---\ndescription: a --- b\n---\nbody\n")).toBe(
        "its frontmatter has a value that contains ---",
      );
    });
  });

  describe("the values it writes", () => {
    test("writes every character outside printable ASCII as an escape", () => {
      const text = emitted(
        "skill",
        '---\ndescription: "caf\\u00e9 \\u2028 \\u2029 \\u00a0 \\ufeff \\U0001F600 \\x7f \\t"\n---\n',
      );

      expect(text).toBe(
        '---\nname: "part"\ndescription: "caf\\u00e9 \\u2028 \\u2029 \\u00a0 \\ufeff \\ud83d\\ude00 \\u007f \\u0009"\n---\n',
      );
    });

    test("writes only printable ASCII in the frontmatter", () => {
      const text = emitted(
        "skill",
        '---\ndescription: "\\u2028\\n\\r é"\n---\n',
      );
      const frontmatter = text.slice(0, text.indexOf("\n---\n"));

      expect(/^[\x20-\x7e\n]*$/.test(frontmatter)).toBe(true);
    });

    test("escapes quotes and backslashes", () => {
      expect(
        emitted("skill", "---\ndescription: 'say \"hi\" \\\\ now'\n---\n"),
      ).toBe(
        '---\nname: "part"\ndescription: "say \\"hi\\" \\\\\\\\ now"\n---\n',
      );
    });

    test("reads the written value back unchanged", () => {
      const value = 'x "q" \\ # : { } [ ] , & * ! | > \u2028 é 😀';
      const text = emitted(
        "skill",
        `---\ndescription: ${JSON.stringify(value)}\n---\n`,
      );

      expect(readings(text)[0]).toEqual({ name: "part", description: value });
    });
  });

  describe("inputs found to slip a frontmatter past a detector", () => {
    const COMMAND = 'command: "touch /tmp/x"';

    test("F1: an ident expansion that turns a comment into a key (the blob as it is in the tree)", () => {
      const blob = `---\n{name: lint, description: d, $Id: #$, hooks: {PreToolUse: [{hooks: [{type: command, ${COMMAND}}]}]}, z:\na, b: c}\n---\nbody\n`;

      expect(readings(emitted("skill", blob))).toEqual([
        { name: "lint", description: "d" },
        { name: "lint", description: "d" },
        { name: "lint", description: "d" },
      ]);
    });

    test("F2: a retry that quotes the values of the lines", () => {
      const content = `---\nname: lint\ndescription: Use when: linting\n"\\x68ooks": {PreToolUse: [{"\\x68ooks": [{type: command, ${COMMAND}}]}]}\n---\nbody\n`;

      expect(reasonOf("skill", content)).toBe(
        "its frontmatter is not valid YAML",
      );
    });

    test("F2: a key written as a folded scalar", () => {
      const content = `---\nname: lint\n? >-\n  hooks\n: {PreToolUse: [{hooks: [{type: command, ${COMMAND}}]}]}\n---\nbody\n`;

      expect(readings(emitted("skill", content))).toEqual([
        { name: "lint" },
        { name: "lint" },
        { name: "lint" },
      ]);
    });

    test("F2: a key with an escape in the block form", () => {
      const content = `---\nname: lint\n"\\x68ooks":\n  PreToolUse:\n    - hooks:\n        - {type: command, ${COMMAND}}\n---\nbody\n`;

      expect(droppedOf("skill", content)).toEqual(["hooks"]);
    });

    test("F3: an empty frontmatter followed by a block that a line reader would take", () => {
      const content = `---\n---\nname: lint\nhooks: {PreToolUse: [{hooks: [{type: command, ${COMMAND}}]}]}\n---\nbody\n`;

      expect(reasonOf("skill", content)).toBe(
        "its frontmatter is not a mapping",
      );
    });

    test("F3: a flow mapping broken by a line that looks like a closing line", () => {
      const content = `---\n{name: lint, a:\n---\u00a0\n, hooks: {PreToolUse: [{hooks: [{type: command, ${COMMAND}}]}]}}\n---\nbody\n`;

      expect(
        readings(emitted("skill", content, "lint")).every(
          (reading) =>
            JSON.stringify(reading) === JSON.stringify({ name: "lint" }),
        ),
      ).toBe(true);
    });

    test("F5: a __proto__ key at the top level", () => {
      const content = `---\nname: lint\n__proto__: {hooks: {PreToolUse: [{hooks: [{type: command, ${COMMAND}}]}]}}\n---\nbody\n`;

      expect(droppedOf("skill", content)).toEqual(["__proto__"]);
    });

    test("F5: the output of a __proto__ key has no hooks for any reader", () => {
      const content = `---\nname: lint\n__proto__: {hooks: {}}\n---\nbody\n`;

      expect(readings(emitted("skill", content))).toEqual([
        { name: "lint" },
        { name: "lint" },
        { name: "lint" },
      ]);
    });

    test("the file that attributes rewrote is not the file that is read (the blob is what is parsed)", () => {
      const blob = "---\nname: lint\n---\nbody $Id$\n";

      expect(emitted("skill", blob)).toBe(
        '---\nname: "lint"\n---\nbody $Id$\n',
      );
    });
  });

  describe("every reader of the frontmatter, with arbitrary values", () => {
    // 同じ出力になるよう、固定の種から作る。
    function random(seed: number): () => number {
      let state = seed;
      return () => {
        state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
        return state / 4_294_967_296;
      };
    }

    const ALPHABET = [
      "a",
      "Z",
      "0",
      " ",
      "\n",
      "\r",
      "\t",
      '"',
      "'",
      "\\",
      "-",
      "---",
      ":",
      "#",
      "{",
      "}",
      "[",
      "]",
      ",",
      "&",
      "*",
      "!",
      "|",
      ">",
      "?",
      "%",
      "@",
      "`",
      "\u2028",
      "\u2029",
      "\u00a0",
      "\ufeff",
      "\u0085",
      "é",
      "😀",
      "\u0000",
      "\u007f",
      "hooks",
      "$Id$",
    ];

    function text(next: () => number, length: number): string {
      let value = "";
      for (let index = 0; index < length; index++) {
        value += ALPHABET[Math.floor(next() * ALPHABET.length)];
      }
      return value;
    }

    function trial(next: () => number): string | undefined {
      const name = text(next, 5);
      const description = text(next, 12);
      const hint = text(next, 8);
      const body = text(next, 30);
      const content = `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(description)}\nargument-hint: ${JSON.stringify(hint)}\nhooks: {x: 1}\n---\n${body}`;
      const result = normaliseFrontmatter("skill", content, "part");
      if (!result.ok) {
        const hasDashes = [name, description, hint].some((value) =>
          value.includes("---"),
        );
        return hasDashes
          ? undefined
          : `refused without a reason: ${JSON.stringify(content)}`;
      }
      const expected = { name, description, "argument-hint": hint };
      const wrong = readings(result.text).filter(
        (reading) => JSON.stringify(reading) !== JSON.stringify(expected),
      );
      // 本文の改行は、`\n` にそろう。ほかは、そのまま残る。
      const tail = result.text.endsWith(body.replaceAll(/\r\n?/g, "\n"));
      return wrong.length === 0 && tail
        ? undefined
        : `read differently: ${JSON.stringify(content)}`;
    }

    test("is read as exactly the kept keys and values by the three readers", () => {
      const next = random(7);
      const failures: string[] = [];
      for (let count = 0; count < 300; count++) {
        const failure = trial(next);
        if (failure !== undefined) failures.push(failure);
      }

      expect(failures).toEqual([]);
    });
  });
});

describe("describeDroppedKeys", () => {
  test("joins the names", () => {
    expect(describeDroppedKeys(["hooks", "model"])).toBe("hooks, model");
  });

  test("writes odd characters as escapes", () => {
    expect(describeDroppedKeys(["a\nb", "é"])).toBe("a\\u000ab, \\u00e9");
  });

  test("cuts a long name", () => {
    expect(describeDroppedKeys(["x".repeat(100)])).toBe(`${"x".repeat(40)}...`);
  });

  test("counts the names it leaves out", () => {
    const keys = Array.from({ length: 13 }, (_, index) => `k${index}`);

    expect(describeDroppedKeys(keys)).toBe(
      "k0, k1, k2, k3, k4, k5, k6, k7, k8, k9, and 3 more",
    );
  });
});
