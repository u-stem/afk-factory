import { describe, expect, test } from "bun:test";

import { type CommandSpec, HELP_COMMAND } from "@/cli/command";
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

  test("stays short enough to read in a tall terminal", () => {
    expect(renderTopHelp(PLAIN, URL).length).toBeLessThanOrEqual(52);
  });

  test("lists the options that come before a command", () => {
    const lines = renderTopHelp(PLAIN, URL);

    expect(
      lines.slice(lines.indexOf("オプション") + 1, lines.indexOf("例") - 1),
    ).toEqual([
      "  -h, --help      このヘルプを出す",
      "  -V, --version   版を出す",
      "      --no-color  色を使わない（NO_COLOR でも消せる）",
    ]);
  });

  test("shows the calls that are used most", () => {
    const lines = renderTopHelp(PLAIN, URL);

    expect(
      lines
        .slice(lines.indexOf("例") + 1, lines.indexOf("覚えておくこと") - 1)
        .map((line) => line.trim().split("  ")[0]),
    ).toEqual([
      "afkctl list",
      "afkctl add ログインを直す --kind bug",
      "afkctl show 16",
      "afkctl hold 3 4",
    ]);
  });

  test("tells that help can be asked in two ways", () => {
    expect(renderTopHelp(PLAIN, URL).at(-1)).toBe(
      "コマンドごとの使い方: afkctl <コマンド> --help（afkctl help <コマンド> でも同じ）",
    );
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
      "  -k, --kind <種別>              機能 (feature)、不具合 (bug)、改善 (chore)。省くと feature",
    ]);
  });

  test("lines up an option without a short name under the long names", () => {
    const lines = renderCommandHelp(commandNamed("add"), PLAIN);

    expect(lines.some((line) => line.startsWith("      --hold  "))).toBe(true);
  });

  test("aligns the descriptions of the options", () => {
    const spec = commandNamed("add");
    const lines = renderCommandHelp(spec, PLAIN);

    const columns = new Set(
      Object.values(spec.options).map((option) => {
        const line = lines.find((each) => each.endsWith(option.description));
        return displayWidth((line ?? "").slice(0, -option.description.length));
      }),
    );

    expect(columns.size).toBe(1);
  });

  test("lists the options that every command takes in a section of their own", () => {
    const lines = renderCommandHelp(commandNamed("hold"), PLAIN);

    expect(lines.slice(lines.indexOf("共通のオプション"))).toEqual([
      "共通のオプション",
      "  -h, --help      このヘルプを出す",
      "      --no-color  色を使わない（NO_COLOR でも消せる）",
      "",
      "例",
      "  afkctl hold 16",
      "    着手されないよう、保留にする",
      "  afkctl hold 3 4 7",
      "    いくつかをまとめて、保留にする",
    ]);
  });

  test("leaves out the section of the options for a command without any", () => {
    const lines = renderCommandHelp(commandNamed("hold"), PLAIN);

    expect(lines.includes("オプション")).toBe(false);
  });

  test("lines up the common options under the options of the command", () => {
    const lines = renderCommandHelp(commandNamed("add"), PLAIN);

    const help = lines.find((line) => line.includes("-h, --help")) ?? "";
    const kind = lines.find((line) => line.includes("--kind")) ?? "";
    expect(displayWidth(help.slice(0, help.indexOf("このヘルプ")))).toBe(
      displayWidth(kind.slice(0, kind.indexOf("機能"))),
    );
  });

  test("describes help itself", () => {
    const lines = renderCommandHelp(HELP_COMMAND, PLAIN);

    expect(lines.slice(0, 5)).toEqual([
      "afkctl help — コマンドのヘルプを出す",
      "",
      "使い方",
      "  afkctl help [<コマンド>]",
      "",
    ]);
  });

  test("leaves out the options mark for a command without options", () => {
    const lines = renderCommandHelp(commandNamed("auto"), PLAIN);

    expect(lines).toContain("  afkctl auto <on|off>");
  });

  test("marks a value that takes one or more with dots", () => {
    const lines = renderCommandHelp(commandNamed("hold"), PLAIN);

    expect(lines).toContain("  afkctl hold <項目>...");
  });

  test("marks a value that can be left out with brackets", () => {
    const spec: CommandSpec = {
      ...commandNamed("show"),
      positionals: [{ name: "項目", optional: true }],
    };

    expect(renderCommandHelp(spec, PLAIN)).toContain(
      "  afkctl show [<項目>] [オプション]",
    );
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

  test("tells how to write a title that starts with a dash in the help of add", () => {
    const lines = renderCommandHelp(commandNamed("add"), PLAIN).join("\n");

    expect(lines).toContain("afkctl add -- -fix の挙動を直す");
  });
});
