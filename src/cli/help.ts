import { DEFAULT_URL } from "@/cli/client";
import {
  COMMON_OPTION_NOTES,
  type HelpSource,
  type OptionSpec,
} from "@/cli/command";
import { COMMANDS, GROUP_ORDER } from "@/cli/commands";
import { hintText } from "@/cli/lib/message";
import type { Style } from "@/cli/lib/style";
import { displayWidth, padEnd } from "@/cli/lib/text";
import { COMMAND_NAME } from "@/shared/app-name";

// コマンドの名前の前後に付けられるオプション。
const TOP_OPTIONS: readonly (readonly [string, string])[] = [
  ["-h, --help", COMMON_OPTION_NOTES.help],
  ["-V, --version", "バージョンを表示する"],
  ["    --no-color", COMMON_OPTION_NOTES.noColor],
];

// よく使う呼び方。コマンドごとの例は、`afktory <コマンド> --help` にある。
const TOP_EXAMPLES: readonly (readonly [string, string])[] = [
  [`${COMMAND_NAME} list`, "残っているタスクを要対応から表示する"],
  [`${COMMAND_NAME} add ログインを直す --kind bug`, "タスクを追加する"],
  [`${COMMAND_NAME} show 16`, "タスクの説明と実行の履歴を表示する"],
  [`${COMMAND_NAME} hold 3 4`, "いくつかをまとめて保留にする"],
];

// 幅をそろえる空白には、色を掛けない。色は、文字にだけ掛ける。
function paintPadded(
  paint: (text: string) => string,
  text: string,
  width: number,
): string {
  return paint(text) + " ".repeat(Math.max(0, width - displayWidth(text)));
}

/**
 * コマンドの一覧のヘルプ。`afktory` だけを打ったときと、`--help` に出す。
 *
 * 接続先の値が使えなくても、ヘルプは出す。使えない値は、印を付けて見せる。
 *
 * @param style 標準出力の装飾。
 * @param url 今の接続先。`valid` が false なら、`text` は、使えない値(洗って切ったもの)。
 * @returns 出力する行。
 */
export function renderTopHelp(
  style: Style,
  url: { readonly text: string; readonly valid: boolean },
): string[] {
  const nameWidth = Math.max(
    ...COMMANDS.map((command) => displayWidth(command.name)),
  );
  const lines = [
    `${style.bold(COMMAND_NAME)} — タスクとサービスを端末から操作します`,
    "",
    style.bold("使い方"),
    `  ${COMMAND_NAME} <コマンド> [引数] [オプション]`,
  ];
  for (const group of GROUP_ORDER) {
    lines.push("", style.bold(group));
    for (const command of COMMANDS.filter((each) => each.group === group)) {
      lines.push(`  ${padEnd(command.name, nameWidth)}  ${command.summary}`);
    }
  }
  const optionWidth = Math.max(
    ...TOP_OPTIONS.map(([label]) => displayWidth(label)),
  );
  lines.push(
    "",
    style.bold("オプション"),
    ...TOP_OPTIONS.map(
      ([label, description]) =>
        `  ${padEnd(label, optionWidth)}  ${description}`,
    ),
  );
  const exampleWidth = Math.max(
    ...TOP_EXAMPLES.map(([command]) => displayWidth(command)),
  );
  lines.push(
    "",
    style.bold("例"),
    ...TOP_EXAMPLES.map(
      ([command, note]) =>
        `  ${paintPadded(style.cyan, command, exampleWidth)}  ${style.dim(note)}`,
    ),
  );
  lines.push(
    "",
    style.bold("覚えておくこと"),
    "  タスクは番号（16）か、ID の先頭（01a24f38）で指します",
    "  失敗は終了コード 1、使い方の誤りは 2 です",
    "  5 はサーバーに届かず何も変わっていないので、そのままやり直せます",
    url.valid
      ? `  接続先は ${url.text} です。AFK_FACTORY_URL で変えられます`
      : `  AFK_FACTORY_URL の値は使えません: ${url.text}（http://127.0.0.1 か http://localhost の URL にしてください。既定は ${DEFAULT_URL}）`,
    "",
    hintText(
      style,
      `コマンドの使い方: ${COMMAND_NAME} <コマンド> --help（${COMMAND_NAME} help <コマンド> でも可）`,
    ),
  );
  return lines;
}

const OPTIONS_MARK = "[オプション]";

// ヘルプの1行の幅の上限。ふつうの端末の桁数である。
const MAX_WIDTH = 80;

// どのコマンドにも付けられるオプション。コマンドごとのオプションとは分けて、末尾の節に出す。
const COMMON_OPTIONS: readonly (readonly [string, string])[] = [
  ["-h, --help", COMMON_OPTION_NOTES.help],
  ["    --no-color", COMMON_OPTION_NOTES.noColor],
];

// 使い方の行。端末の幅を超えるときは、オプションの印を次の行に送る。
function usageLines(spec: HelpSource): string[] {
  const positionals = spec.positionals
    .map((slot) => {
      const name = `<${slot.name}>${slot.many === true ? "..." : ""}`;
      return slot.optional === true ? ` [${name}]` : ` ${name}`;
    })
    .join("");
  const hasOptions = Object.keys(spec.options).length > 0;
  const usage = `  ${COMMAND_NAME} ${spec.name}${positionals}`;
  if (!hasOptions) return [usage];
  const line = `${usage} ${OPTIONS_MARK}`;
  return displayWidth(line) <= MAX_WIDTH
    ? [line]
    : [usage, `    ${OPTIONS_MARK}`];
}

// 短い名前のないオプションは、長い名前の頭を、短い名前のあるオプションにそろえる(`-k, --kind` と `    --hold`)。
function optionLabel(name: string, option: OptionSpec): string {
  const value = option.value === undefined ? "" : ` <${option.value}>`;
  const short = option.short === undefined ? "    " : `-${option.short}, `;
  return `${short}--${name}${value}`;
}

/**
 * コマンド1つのヘルプ。使い方、オプション、共通のオプション、例を出す。
 *
 * コマンドのオプションがなければ、その節は出さない。`-h` と `--no-color` は、どのコマンドにも付けられるので、共通の節に出す。
 *
 * @param spec コマンドの定義。
 * @param style 標準出力の装飾。
 * @returns 出力する行。
 */
export function renderCommandHelp(spec: HelpSource, style: Style): string[] {
  const own = Object.entries(spec.options).map(
    ([name, option]): readonly [string, string] => [
      optionLabel(name, option),
      option.description,
    ],
  );
  // 2つの節の説明を、同じ桁にそろえる。
  const labelWidth = Math.max(
    ...[...own, ...COMMON_OPTIONS].map(([label]) => displayWidth(label)),
  );
  const section = (
    heading: string,
    rows: readonly (readonly [string, string])[],
  ) => [
    "",
    style.bold(heading),
    ...rows.map(
      ([label, description]) =>
        `  ${padEnd(label, labelWidth)}  ${description}`,
    ),
  ];
  const lines = [
    `${style.bold(`${COMMAND_NAME} ${spec.name}`)} — ${spec.summary}`,
    "",
    style.bold("使い方"),
    ...usageLines(spec),
    ...(own.length === 0 ? [] : section("オプション", own)),
    ...section("共通のオプション", COMMON_OPTIONS),
  ];
  if (spec.examples.length > 0) {
    lines.push("", style.bold("例"));
    for (const [command, note] of spec.examples) {
      lines.push(`  ${style.cyan(command)}`, `    ${style.dim(note)}`);
    }
  }
  return lines;
}
