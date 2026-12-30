import { describe, expect, test } from "bun:test";

import { COMMANDS } from "@/cli/commands";
import { renderCompletion, SHELLS } from "@/cli/completion";

const SCRIPTS = SHELLS.map(
  (shell) => [shell, renderCompletion(shell, COMMANDS).join("\n")] as const,
);

describe("renderCompletion", () => {
  test.each(SCRIPTS)("names every command (%s)", (_shell, script) => {
    const missing = COMMANDS.filter(
      (command) => !script.includes(command.name),
    ).map((command) => command.name);

    expect(missing).toEqual([]);
  });

  test.each(SCRIPTS.filter(([shell]) => shell !== "bash"))(
    "gives every command its one-line description (%s)",
    (_shell, script) => {
      const missing = COMMANDS.filter(
        (command) => !script.includes(command.summary),
      ).map((command) => command.name);

      expect(missing).toEqual([]);
    },
  );

  test.each(SCRIPTS)(
    "names every option with its short name (%s)",
    (_shell, script) => {
      const missing = COMMANDS.flatMap((command) =>
        Object.entries(command.options).flatMap(([name, option]) =>
          [name, ...(option.short === undefined ? [] : [option.short])].filter(
            (text) => !script.includes(text),
          ),
        ),
      );

      expect(missing).toEqual([]);
    },
  );

  test.each(SCRIPTS.filter(([shell]) => shell !== "bash"))(
    "gives every option its description (%s)",
    (_shell, script) => {
      const missing = COMMANDS.flatMap((command) =>
        Object.values(command.options)
          .map((option) => option.description)
          .filter((text) => !script.includes(text.replaceAll("'", ""))),
      );

      expect(missing).toEqual([]);
    },
  );

  test.each(SCRIPTS)(
    "names the options of the tool itself (%s)",
    (_shell, script) => {
      const missing = ["help", "version", "no-color"].filter(
        (name) => !script.includes(name),
      );

      expect(missing).toEqual([]);
    },
  );

  test.each(SCRIPTS)(
    "offers the fixed values of the options and the arguments (%s)",
    (_shell, script) => {
      const values = [
        "feature",
        "bug",
        "chore",
        "on_hold",
        "in_review",
        "on",
        "off",
        "zsh",
        "bash",
      ];

      expect(values.filter((value) => !script.includes(value))).toEqual([]);
    },
  );

  test.each([
    ["zsh", "afktory __complete item", "afktory __complete product"],
    ["bash", "__afktory_dynamic item", "__afktory_dynamic product"],
  ] as const)(
    "asks the tool itself for the items and the products (%s)",
    (shell, item, product) => {
      const script = renderCompletion(shell, COMMANDS).join("\n");

      expect([script.includes(item), script.includes(product)]).toEqual([
        true,
        true,
      ]);
    },
  );

  test.each(SCRIPTS)(
    "does not offer the hidden command (%s)",
    (_shell, script) => {
      const offered = script
        .split("\n")
        .filter((line) => !line.startsWith("#"))
        .filter((line) => line.includes("__complete"))
        .filter((line) => !line.includes("command afktory __complete"));

      expect(offered).toEqual([]);
    },
  );

  test("defines each function of zsh once", () => {
    const zsh = renderCompletion("zsh", COMMANDS);
    const names = zsh
      .filter((line) => /^_afktory\w*\(\) \{$/.test(line))
      .map((line) => line.replace("() {", ""));

    expect(new Set(names).size).toBe(names.length);
  });

  test("completes the command names after help in zsh", () => {
    const zsh = renderCompletion("zsh", COMMANDS).join("\n");

    expect(zsh).toContain("_afktory_cmd_help() {");
  });

  test("offers help itself among the names after help", () => {
    const bash = renderCompletion("bash", COMMANDS).join("\n");

    expect(bash).toMatch(/help\)[\s\S]*compgen -W '[^']*\bhelp\b/);
  });

  test("offers --no-color for every command, help included", () => {
    const missing = [...COMMANDS.map((command) => command.name), "help"].filter(
      (name) => {
        const bash = renderCompletion("bash", COMMANDS).join("\n");
        const start = bash.indexOf(`    ${name})`);
        const end = bash.indexOf("      ;;", start);
        return !bash.slice(start, end).includes("--no-color");
      },
    );

    expect(missing).toEqual([]);
  });

  test("does not quote with printf %q, which breaks Japanese names on bash 3.2", () => {
    const code = renderCompletion("bash", COMMANDS).filter(
      (line) => !line.startsWith("#"),
    );

    expect(code.filter((line) => line.includes("%q"))).toEqual([]);
  });

  test("does not start a process for each candidate in bash", () => {
    const script = renderCompletion("bash", COMMANDS);
    const start = script.indexOf("__afktory_dynamic() {");
    const body = script.slice(start, script.indexOf("}", start));

    expect(body.filter((line) => line.includes("$("))).toEqual([]);
  });

  test("completes retry and uncancel from the items they can act on", () => {
    const zsh = renderCompletion("zsh", COMMANDS).join("\n");

    expect(
      [
        "_afktory_retryable_items() {",
        "_afktory_canceled_items() {",
        "afktory __complete retryable-item",
        "afktory __complete canceled-item",
      ].filter((text) => !zsh.includes(text)),
    ).toEqual([]);
  });

  test("completes the change request commands from the items in review", () => {
    const zsh = renderCompletion("zsh", COMMANDS).join("\n");

    expect(
      [
        "_afktory_in_review_items() {",
        "afktory __complete in-review-item",
      ].filter((text) => !zsh.includes(text)),
    ).toEqual([]);
  });

  test("completes continue from the items that wait for input", () => {
    const zsh = renderCompletion("zsh", COMMANDS).join("\n");

    expect(
      [
        "_afktory_awaiting_input_items() {",
        "afktory __complete awaiting-input-item",
      ].filter((text) => !zsh.includes(text)),
    ).toEqual([]);
  });

  test("completes request-audit from the done items", () => {
    const zsh = renderCompletion("zsh", COMMANDS).join("\n");

    expect(
      ["_afktory_done_items() {", "afktory __complete done-item"].filter(
        (text) => !zsh.includes(text),
      ),
    ).toEqual([]);
  });

  // zsh では、説明の文にも条件の名前が入るので、値の候補の形まで照らす。
  test.each([
    ["zsh", /checkable\\:"[^"]*" pull-request\\:"/],
    ["bash", /--for\) .*compgen -W 'checkable pull-request'/],
  ] as const)(
    "completes the conditions to wait for in %s",
    (shell, candidates) => {
      const script = renderCompletion(shell, COMMANDS).join("\n");

      expect(script).toMatch(candidates);
    },
  );

  test("tells zsh which command the file completes", () => {
    expect(renderCompletion("zsh", COMMANDS)[0]).toBe("#compdef afktory");
  });

  test("registers the function for bash", () => {
    expect(renderCompletion("bash", COMMANDS).at(-1)).toBe(
      "complete -F _afktory afktory",
    );
  });

  test("leaves out the values of an option that takes free text", () => {
    const zsh = renderCompletion("zsh", COMMANDS).join("\n");

    expect(zsh).toContain(
      "[使うリポジトリ。プロダクトのリポジトリから選ぶ]:owner/name: '",
    );
  });

  test("escapes the quotes of the descriptions for zsh", () => {
    const [list] = COMMANDS;
    if (list === undefined) throw new Error("no commands");
    const quoted = {
      ...list,
      summary: "it's",
      options: {
        odd: {
          type: "string" as const,
          value: "v",
          description: "it's",
          candidates: [{ value: "x", note: 'say "hi" $HOME' }],
        },
      },
    };

    expect(renderCompletion("zsh", [quoted]).join("\n")).toContain(
      `'(--odd)'--odd='[it'\\''s]:v:((x\\:"say \\"hi\\" \\$HOME"))'`,
    );
  });

  test("escapes the brackets of the descriptions for zsh", () => {
    const [list] = COMMANDS;
    if (list === undefined) throw new Error("no commands");
    const odd = {
      ...list,
      options: {
        odd: { type: "boolean" as const, description: "a [b] c\\d" },
      },
    };

    expect(renderCompletion("zsh", [odd]).join("\n")).toContain(
      "[a \\[b\\] c\\\\d]",
    );
  });

  test.each([
    ["zsh", ":パス:_files", ":プロダクト:_afktory_products"],
    ["bash", "compgen -f", "__afktory_dynamic product"],
  ] as const)(
    "completes an argument that is a file or a product (%s)",
    (shell, file, product) => {
      const [list] = COMMANDS;
      if (list === undefined) throw new Error("no commands");
      const odd = (candidates: "file" | "product") => ({
        ...list,
        positionals: [
          { name: candidates === "file" ? "パス" : "プロダクト", candidates },
        ],
      });

      const scripts = (["file", "product"] as const).map((candidates) =>
        renderCompletion(shell, [odd(candidates)]).join("\n"),
      );

      expect([
        scripts[0]?.includes(file),
        scripts[1]?.includes(product),
      ]).toEqual([true, true]);
    },
  );

  test("escapes the colons of the names that zsh separates by colons", () => {
    const [list] = COMMANDS;
    if (list === undefined) throw new Error("no commands");
    const odd = {
      ...list,
      options: {
        odd: { type: "string" as const, value: "a:b", description: "x" },
      },
    };

    expect(renderCompletion("zsh", [odd]).join("\n")).toContain("]:a\\:b: '");
  });
});
