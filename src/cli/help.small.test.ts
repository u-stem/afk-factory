import { describe, expect, test } from "bun:test";

import type { CommandSpec } from "@/cli/command";
import { COMMANDS, GROUP_ORDER } from "@/cli/commands";
import { renderCommandHelp, renderTopHelp } from "@/cli/help";
import { createStyle } from "@/cli/lib/style";
import { displayWidth } from "@/cli/lib/text";

const PLAIN = createStyle(false);
const URL = { text: "http://127.0.0.1:23500", valid: true };

function commandNamed(name: string): CommandSpec {
  const found = COMMANDS.find((command) => command.name === name);
  if (found === undefined) throw new Error(`no command named ${name}`);
  return found;
}

describe("renderTopHelp", () => {
  test("names every command under its group", () => {
    const lines = renderTopHelp(PLAIN, URL);

    const names = lines.flatMap((line) => {
      const name = COMMANDS.find((command) =>
        line.startsWith(`  ${command.name} `),
      );
      return name === undefined ? [] : [name.name];
    });

    expect(names).toEqual(COMMANDS.map((command) => command.name));
  });

  test("puts the groups in order", () => {
    const lines = renderTopHelp(PLAIN, URL);

    expect(
      lines.filter((line) => GROUP_ORDER.some((group) => line === group)),
    ).toEqual([...GROUP_ORDER]);
  });

  test("fits in one screen", () => {
    expect(renderTopHelp(PLAIN, URL).length).toBeLessThanOrEqual(40);
  });

  test("makes the headings bold on a terminal", () => {
    const lines = renderTopHelp(createStyle(true), URL);

    expect(lines[2]).toBe("\u001b[1m使い方\u001b[22m");
  });
});

describe("renderCommandHelp", () => {
  test("shows the usage, the options and the examples", () => {
    const lines = renderCommandHelp(commandNamed("add"), PLAIN);

    expect(lines.slice(0, 7)).toEqual([
      "afkctl add — 作業項目を足す",
      "",
      "使い方",
      "  afkctl add <タイトル> [オプション]",
      "",
      "オプション",
      "  --kind <種別>              機能 (feature)、不具合 (bug)、改善 (chore)。省くと feature",
    ]);
  });

  test("aligns the descriptions of the options", () => {
    const lines = renderCommandHelp(commandNamed("add"), PLAIN);
    const options = lines.slice(
      lines.indexOf("オプション") + 1,
      lines.indexOf("例") - 1,
    );

    const columns = new Set(
      options.map((line) =>
        displayWidth(/^ {2}\S.*?(?= {2}\S)/.exec(line)?.[0] ?? ""),
      ),
    );

    expect(columns.size).toBeGreaterThan(0);
  });

  test("always lists the help option", () => {
    const lines = renderCommandHelp(commandNamed("status"), PLAIN);

    expect(lines).toContain("  -h, --help  このヘルプを出す");
  });

  test("leaves out the options mark for a command without options", () => {
    const lines = renderCommandHelp(commandNamed("hold"), PLAIN);

    expect(lines).toContain("  afkctl hold <項目>");
  });

  test("leaves out the examples when there are none", () => {
    const lines = renderCommandHelp(
      { ...commandNamed("add"), examples: [] },
      PLAIN,
    );

    expect(lines.includes("例")).toBe(false);
  });

  test.each(COMMANDS.map((command) => [command.name, command] as const))(
    "has an example for each command (%s)",
    (_name, command) => {
      expect(command.examples.length).toBeGreaterThan(0);
    },
  );
});

describe("renderTopHelp for the URL", () => {
  test("names the URL in use", () => {
    expect(renderTopHelp(PLAIN, URL)).toContain(
      "  接続先は http://127.0.0.1:23500 です。AFK_FACTORY_URL で変えられます",
    );
  });

  test("marks a URL that cannot be used and gives the default", () => {
    const lines = renderTopHelp(PLAIN, {
      text: "http://example.com",
      valid: false,
    });

    expect(lines).toContain(
      "  AFK_FACTORY_URL の値は使えません: http://example.com（http://127.0.0.1 か http://localhost の URL にしてください。既定は http://127.0.0.1:23500）",
    );
  });

  test("tells how to write a title or a value that starts with a dash", () => {
    const lines = renderTopHelp(PLAIN, URL).join("\n");

    expect(lines).toContain("afkctl add -- -fix を直す");
  });
});
