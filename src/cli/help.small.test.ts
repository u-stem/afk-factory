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

  test("lists the options that come before a command", () => {
    const lines = renderTopHelp(PLAIN, URL);

    expect(
      lines.slice(lines.indexOf("オプション") + 1, lines.indexOf("例") - 1),
    ).toEqual([
      "  -h, --help      このヘルプを表示する",
      "  -V, --version   バージョンを表示する",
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
      "afktory list",
      "afktory add ログインを直す --kind bug",
      "afktory show 16",
      "afktory hold 3 4",
    ]);
  });

  test("tells that help can be asked in two ways", () => {
    expect(renderTopHelp(PLAIN, URL).at(-1)).toBe(
      "コマンドの使い方: afktory <コマンド> --help（afktory help <コマンド> でも可）",
    );
  });

  test("paints the commands of the examples cyan on a terminal", () => {
    const lines = renderTopHelp(createStyle(true), URL);

    expect(lines.at(lines.indexOf("\u001b[1m例\u001b[22m") + 1)).toBe(
      "  \u001b[36mafktory list\u001b[39m                           \u001b[2m残っているタスクを要対応から表示する\u001b[22m",
    );
  });

  test("paints the commands of the footer cyan on a terminal", () => {
    expect(renderTopHelp(createStyle(true), URL).at(-1)).toBe(
      "\u001b[2mコマンドの使い方: \u001b[22m\u001b[36mafktory <コマンド> --help\u001b[39m\u001b[2m（\u001b[22m\u001b[36mafktory help <コマンド>\u001b[39m\u001b[2m でも可）\u001b[22m",
    );
  });

  test("makes the headings bold on a terminal", () => {
    const lines = renderTopHelp(createStyle(true), URL);

    expect(lines[2]).toBe("\u001b[1m使い方\u001b[22m");
  });
});

// ヘルプの1行の幅の上限。ふつうの端末の幅で、折り返さずに読める。
const MAX_HELP_WIDTH = 80;

// 幅は、全角か半角か決まらない文字を全角と数えて、測る。
const widthOf = (line: string) => displayWidth(line, { ambiguousWide: true });

describe("the width of the help", () => {
  test("keeps every line of the top help within the width of an ordinary terminal", () => {
    const tooWide = renderTopHelp(PLAIN, URL).filter(
      (line) => widthOf(line) > MAX_HELP_WIDTH,
    );

    expect(tooWide).toEqual([]);
  });

  test.each(COMMANDS.map((command) => [command.name, command] as const))(
    "keeps every line of the help of %s within the width of an ordinary terminal",
    (_name, command) => {
      const tooWide = renderCommandHelp(command, PLAIN).filter(
        (line) => widthOf(line) > MAX_HELP_WIDTH,
      );

      expect(tooWide).toEqual([]);
    },
  );

  test("keeps every line of the help of help within the width of an ordinary terminal", () => {
    const tooWide = renderCommandHelp(HELP_COMMAND, PLAIN).filter(
      (line) => widthOf(line) > MAX_HELP_WIDTH,
    );

    expect(tooWide).toEqual([]);
  });
});

describe("renderCommandHelp", () => {
  test("paints the command of an example cyan on a terminal", () => {
    const lines = renderCommandHelp(commandNamed("show"), createStyle(true));
    const first = lines.at(lines.indexOf("\u001b[1m例\u001b[22m") + 1);

    expect(first).toBe(
      `  \u001b[36m${commandNamed("show").examples[0]?.[0]}\u001b[39m`,
    );
  });

  test("shows the usage, the options and the examples", () => {
    const lines = renderCommandHelp(commandNamed("add"), PLAIN);

    expect(lines.slice(0, 7)).toEqual([
      "afktory add — タスクを追加する",
      "",
      "使い方",
      "  afktory add <タイトル> [オプション]",
      "",
      "オプション",
      "  -k, --kind <種別>              feature(既定)、bug、chore、setup、investigation",
    ]);
  });

  test("tells in the help of edit that the kind cannot be changed to or from setup or investigation", () => {
    const lines = renderCommandHelp(commandNamed("edit"), PLAIN);

    expect(
      lines.some((line) => line.endsWith("初期設定・調査とは変更不可")),
    ).toBe(true);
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
      "  -h, --help      このヘルプを表示する",
      "      --no-color  色を使わない（NO_COLOR でも消せる）",
      "",
      "例",
      "  afktory hold 16",
      "    着手されないよう保留にする",
      "  afktory hold 3 4 7",
      "    いくつかをまとめて保留にする",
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
      displayWidth(kind.slice(0, kind.indexOf("feature"))),
    );
  });

  test("describes help itself", () => {
    const lines = renderCommandHelp(HELP_COMMAND, PLAIN);

    expect(lines.slice(0, 5)).toEqual([
      "afktory help — コマンドのヘルプを表示する",
      "",
      "使い方",
      "  afktory help [<コマンド>]",
      "",
    ]);
  });

  test("leaves out the options mark for a command without options", () => {
    const lines = renderCommandHelp(commandNamed("auto"), PLAIN);

    expect(lines).toContain("  afktory auto <on|off>");
  });

  test("marks a value that takes one or more with dots", () => {
    const lines = renderCommandHelp(commandNamed("hold"), PLAIN);

    expect(lines).toContain("  afktory hold <タスク>...");
  });

  test("marks a value that can be left out with brackets", () => {
    const spec: CommandSpec = {
      ...commandNamed("show"),
      positionals: [{ name: "タスク", optional: true }],
    };

    expect(renderCommandHelp(spec, PLAIN)).toContain(
      "  afktory show [<タスク>] [オプション]",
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

    expect(lines).toContain("afktory add -- -fix の挙動を直す");
  });
});
