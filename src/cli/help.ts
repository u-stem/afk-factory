import type { CommandSpec, OptionSpec } from "@/cli/command";
import { COMMANDS, GROUP_ORDER } from "@/cli/commands";
import type { Style } from "@/cli/lib/style";
import { displayWidth, padEnd } from "@/cli/lib/text";

/**
 * コマンドの一覧のヘルプ。`afkctl` だけを打ったときと、`--help` に出す。
 *
 * @param style 標準出力の装飾。
 * @param url 今の接続先。
 * @returns 出力する行。
 */
export function renderTopHelp(style: Style, url: string): string[] {
  const nameWidth = Math.max(
    ...COMMANDS.map((command) => displayWidth(command.name)),
  );
  const lines = [
    `${style.bold("afkctl")} — afk-factory を、端末から操作します`,
    "",
    style.bold("使い方"),
    "  afkctl <コマンド> [引数] [オプション]",
  ];
  for (const group of GROUP_ORDER) {
    lines.push("", style.bold(group));
    for (const command of COMMANDS.filter((each) => each.group === group)) {
      lines.push(`  ${padEnd(command.name, nameWidth)}  ${command.summary}`);
    }
  }
  lines.push(
    "",
    style.bold("覚えておくこと"),
    "  作業項目は、番号（16）か、ID の先頭（0192ce07）で指します",
    "  出力は表です。--json を付けると、API の応答をそのまま JSON で出します",
    "  失敗は終了コード 1、使い方の誤りは 2 です",
    `  接続先は ${url} です。AFK_FACTORY_URL で変えられます`,
    "",
    style.dim("コマンドごとの使い方: afkctl <コマンド> --help"),
  );
  return lines;
}

function usageLine(spec: CommandSpec): string {
  const positionals = spec.positionals
    .map((slot) => ` <${slot.name}>`)
    .join("");
  const hasOptions = Object.keys(spec.options).length > 0;
  return `  afkctl ${spec.name}${positionals}${hasOptions ? " [オプション]" : ""}`;
}

function optionLabel(name: string, option: OptionSpec): string {
  const value = option.value === undefined ? "" : ` <${option.value}>`;
  return `--${name}${value}`;
}

/**
 * コマンド1つのヘルプ。使い方、オプション、例を出す。
 *
 * @param spec コマンドの定義。
 * @param style 標準出力の装飾。
 * @returns 出力する行。
 */
export function renderCommandHelp(spec: CommandSpec, style: Style): string[] {
  const options: readonly (readonly [string, string])[] = [
    ...Object.entries(spec.options).map(
      ([name, option]): readonly [string, string] => [
        optionLabel(name, option),
        option.description,
      ],
    ),
    ["-h, --help", "このヘルプを出す"],
  ];
  const labelWidth = Math.max(...options.map(([label]) => displayWidth(label)));
  const lines = [
    `${style.bold(`afkctl ${spec.name}`)} — ${spec.summary}`,
    "",
    style.bold("使い方"),
    usageLine(spec),
    "",
    style.bold("オプション"),
    ...options.map(
      ([label, description]) =>
        `  ${padEnd(label, labelWidth)}  ${description}`,
    ),
  ];
  if (spec.examples.length > 0) {
    lines.push("", style.bold("例"));
    for (const [command, note] of spec.examples) {
      lines.push(`  ${command}`, `    ${style.dim(note)}`);
    }
  }
  return lines;
}
