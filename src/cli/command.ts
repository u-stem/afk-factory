import { parseArgs } from "node:util";

import type { Timeouts } from "@/cli/client";
import type { Context } from "@/cli/context";
import { usageError } from "@/cli/errors";
import { valueAt } from "@/cli/lib/array";
import { excerpt } from "@/cli/lib/text";
import { COMMAND_NAME } from "@/shared/app-name";

/** 補完で出す固定の候補1つ。 */
export type Choice = {
  readonly value: string;
  /** 候補の説明。画面の言葉で書く。 */
  readonly note: string;
};

/**
 * サーバーから引く候補の種類。
 *
 * `item` は終わっていないタスクの番号、`canceled-item` は中止したタスクの番号、
 * `retryable-item` はやり直せる(失敗、中止、入力待ち、確認待ちの調査とレビューの)タスクの番号、`in-review-item` は確認待ちのタスクの番号、`awaiting-input-item` は入力待ちのタスクの番号、`done-item` は完了したタスクの番号、`product` はプロダクトの名前である。
 */
export type DynamicKind =
  | "item"
  | "canceled-item"
  | "retryable-item"
  | "in-review-item"
  | "awaiting-input-item"
  | "done-item"
  | "product";

/**
 * 補完で出す値の候補。
 *
 * 固定の並びか、サーバーから引く種類(`DynamicKind`)か、ファイル。
 * 持たない値は、補完しない(自由な文)。
 */
export type Candidates = readonly Choice[] | DynamicKind | "file";

/** コマンドが受けるオプション1つの定義。 */
export type OptionSpec = {
  readonly type: "string" | "boolean";
  /** 1文字の短い名前。ヘルプで `-k, --kind <種別>` のように出す。 */
  readonly short?: string;
  /** 値の見出し。ヘルプで `--kind <種別>` のように出す。文字列のオプションだけが持つ。 */
  readonly value?: string;
  /** ヘルプに出す1行の説明。 */
  readonly description: string;
  /** 補完で出す値の候補。文字列のオプションだけが持つ。 */
  readonly candidates?: Candidates;
  /**
   * 値が数か。数のオプションは、`-L -5` のように負の数が続いても、その数を値として読む。
   * 読んだ値が使えるかは、コマンドが決める。文字列のオプションだけが持つ。
   */
  readonly numeric?: true;
};

/** ヘルプの区切り。 */
export type CommandGroup =
  "見る" | "追加・編集" | "状態を変える" | "ファクトリー" | "その他";

/**
 * ヘルプと補完を作るのに足りる、コマンドの定義。本体(`run`)は含まない。
 *
 * `afktory help` のように、実行の入口が特別に扱って、本体を持たないコマンドを、同じ道具で書くために使う。
 */
export type HelpSource = Pick<
  CommandSpec,
  "name" | "summary" | "positionals" | "options" | "examples"
>;

/** 引数に位置で渡す値1つの定義。 */
type PositionalSpec = {
  /** ヘルプと誤りの文に出す名前。例: `タスク`。 */
  readonly name: string;
  /** 複数の語を、空白で1つにつなぐか(`add` のタイトル)。 */
  readonly joined?: boolean;
  /** 1つ以上の値を取るか(`hold 3 4 7`)。最後の値だけが持てる。 */
  readonly many?: boolean;
  /** 省けるか(`open` のタスク)。 */
  readonly optional?: boolean;
  /** 補完で出す値の候補。 */
  readonly candidates?: Candidates;
};

/** 解いた引数。 */
export type ParsedArgs = {
  readonly values: Readonly<Record<string, string | boolean | undefined>>;
  readonly positionals: readonly string[];
};

/** コマンド1つの定義。ヘルプと、引数の解き方と、本体を持つ。 */
export type CommandSpec = {
  readonly name: string;
  readonly group: CommandGroup;
  /** 一覧のヘルプに出す、1行の説明。 */
  readonly summary: string;
  /** サーバーを呼ばないか。接続先の URL が使えない値でも、動く。 */
  readonly offline?: boolean;
  /** 要求ごとに待つ時間の上限。省くと、既定の上限を使う。 */
  readonly timeouts?: Timeouts;
  /** 位置で渡す値。 */
  readonly positionals: readonly PositionalSpec[];
  readonly options: Readonly<Record<string, OptionSpec>>;
  /** ヘルプの例。コマンドの行と、その説明の組。 */
  readonly examples: readonly (readonly [command: string, note: string])[];
  readonly run: (args: ParsedArgs, context: Context) => Promise<void>;
};

/** どのコマンドにも付けられるオプションの説明。ヘルプと補完が、同じ文を出す。 */
export const COMMON_OPTION_NOTES = {
  help: "このヘルプを表示する",
  noColor: "色を使わない（NO_COLOR でも消せる）",
} as const;

/** どのコマンドも受ける、ヘルプの要求。ヘルプの文は、`help.ts` が決める。 */
const HELP_OPTION = { type: "boolean", short: "h" } as const;

/**
 * 近い名前を探す。綴りの誤りに「もしかして」を添えるのに使う。
 *
 * 距離が2以内で、いちばん近い名前を返す。先頭が一致する名前は、距離にかかわらず近いとみなす。
 *
 * @param input 利用者が書いた名前。
 * @param candidates 正しい名前。
 * @returns 近い名前。なければ undefined。
 */
export function closest(
  input: string,
  candidates: readonly string[],
): string | undefined {
  let best: string | undefined;
  let bestDistance = 3;
  for (const candidate of candidates) {
    const distance =
      input.length >= 2 && candidate.startsWith(input)
        ? 0
        : editDistance(input, candidate);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

// 編集距離(挿入、削除、置換の最小の回数)。名前は短いので、素直な表で足りる。
function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      // 範囲の中の添字だけを読む。`Number` は、読めない値を分岐なしで NaN にするだけの保険である。
      current.push(
        Math.min(
          Number(previous[j]) + 1,
          Number(current[j - 1]) + 1,
          Number(previous[j - 1]) + cost,
        ),
      );
    }
    previous = current;
  }
  return Number(previous[b.length]);
}

// parseArgs の誤りの文から、問題のオプションの名前を取り出す。
// 長いオプションは `'--kind'`、短いオプションは `'-k'` か、ダッシュのない `'f'` で入る。値の欠けは `'-k, --kind <value>'` と、見出しが付く。
function optionNameOf(message: string): string {
  const quoted = valueAt(message.split("'"), 1, message);
  const name = valueAt(quoted.split(/[\s<=,]/), 0, message);
  return name.startsWith("-") ? name : `-${name}`;
}

// 短い名前を、定義の長い名前にする。誤りの文と次の手には、長い名前を使う(`-k=<値>` という書き方はないため)。
function longNameOf(name: string, spec: CommandSpec): string {
  const found = Object.entries(spec.options).find(
    ([, option]) => option.short !== undefined && `-${option.short}` === name,
  );
  return found === undefined ? name : `--${found[0]}`;
}

// `-k=bug` を `--kind=bug` に直す。parseArgs は、短い名前の `=` を値の一部として読み、`=bug` にしてしまうため。
// `--` より後ろは、位置で渡す値なので、触らない。
function expandShortEquals(
  spec: CommandSpec,
  argv: readonly string[],
): string[] {
  const end = argv.indexOf("--");
  const head = end === -1 ? argv : argv.slice(0, end);
  const tail = end === -1 ? [] : argv.slice(end);
  const expanded = head.map((arg) => {
    const found = /^-([^-=])=(.*)$/su.exec(arg);
    if (found === null) return arg;
    const long = longNameOf(`-${valueAt(found, 1, "")}`, spec);
    return long.startsWith("--") ? `${long}=${valueAt(found, 2, "")}` : arg;
  });
  return [...expanded, ...tail];
}

// `-fix` のように、1つのダッシュで続く文字は、短いオプションの並びとして読まれ、最初の1文字だけが誤りに入る。
// 利用者が書いたとおりの語を見せるため、引数から探す。
function typedOption(name: string, argv: readonly string[]): string {
  if (name.startsWith("--")) return name;
  const typed = argv.filter(
    (arg) => arg.startsWith(name) && !arg.startsWith("--"),
  );
  return valueAt(typed, 0, name);
}

// 数のオプションに、負の数が空白で続く書き方(`-L -5`)を、`--limit=-5` に直す。
// parseArgs は、`-` で始まる値を、オプションと見分けられないと断る。数のオプションでは、使えない値としてコマンドが伝える。
// `--` より後ろは、位置で渡す値なので、触らない。
function joinNegativeNumbers(
  spec: CommandSpec,
  argv: readonly string[],
): string[] {
  const end = argv.indexOf("--");
  const head = end === -1 ? argv : argv.slice(0, end);
  const tail = end === -1 ? [] : argv.slice(end);
  const joined: string[] = [];
  for (let index = 0; index < head.length; index += 1) {
    const arg = valueAt(head, index, "");
    const value = head[index + 1];
    const found = Object.entries(spec.options).find(
      ([name, option]) =>
        option.numeric === true &&
        (arg === `--${name}` || arg === `-${option.short}`),
    );
    if (
      found !== undefined &&
      value !== undefined &&
      NEGATIVE_NUMBER.test(value)
    ) {
      joined.push(`--${found[0]}=${value}`);
      index += 1;
    } else {
      joined.push(arg);
    }
  }
  return [...joined, ...tail];
}

const NEGATIVE_NUMBER = /^-\d+(?:\.\d+)?$/;

// `-` で始まる値を渡す書き方。タイトルなどの位置の値と、オプションの値で、書き方が違う。
// コマンドが取らない値の書き方は、書かない。
function dashHint(spec: CommandSpec): string | undefined {
  const lines: string[] = [];
  if (spec.positionals.some((slot) => slot.joined === true)) {
    lines.push(
      `- で始まるタイトルは -- の後ろに書きます（${COMMAND_NAME} ${spec.name} -- -fix を直す）。`,
    );
  }
  const valued = Object.keys(spec.options).filter(
    (name) => spec.options[name]?.type === "string",
  );
  if (valued.length > 0) {
    const example = valued.includes("description") ? "description" : valued[0];
    lines.push(
      `- で始まるオプションの値は = で指定します（--${example}=-x）。`,
    );
  }
  return lines.length === 0 ? undefined : lines.join("\n");
}

// parseArgs が投げる誤りは、名前を引用符で囲んだ文を持つ。種類は、コードと文で見分ける。
function parseFailure(
  error: unknown,
  spec: CommandSpec,
  argv: readonly string[],
): Error {
  const message = String(error);
  const name = longNameOf(optionNameOf(message), spec);
  if (message.includes("Unknown option")) {
    const typed = typedOption(name, argv);
    const known = [
      ...Object.keys(spec.options).map((option) => `--${option}`),
      "--help",
    ];
    const near = typed.startsWith("--") ? closest(typed, known) : undefined;
    return usageError(
      `不明なオプションです: ${excerpt(typed)}`,
      near === undefined ? dashHint(spec) : `もしかして: ${near}`,
    );
  }
  if (message.includes("does not take an argument")) {
    return usageError(`${name} には値を付けません。`);
  }
  if (message.includes("ambiguous")) {
    return usageError(
      `${name} の値が - で始まっているので、オプションと見分けられません。`,
      `${name}=<値> のように、= でつないでください（例: --description=-x）。`,
    );
  }
  return usageError(`${name} には値が必要です。`);
}

/**
 * コマンドの引数を解く。
 *
 * `node:util` の `parseArgs` を、厳密な形(定義にないオプションは誤り)で使う。
 *
 * @param spec コマンドの定義。
 * @param argv コマンド名より後の引数。
 * @returns 解いた引数。
 * ヘルプを求められたときを除き、位置で渡された値の数も確かめる。値を取らないコマンドに余分な値があれば、誤りにする。
 * 返す値は、定義の順に並べ、`joined` の値は1つにつないだものである。
 *
 * @throws {CliError} 定義にないオプション、値の欠け、余った値や足りない値があるとき(使い方の誤り)。
 */
export function parseCommandArgs(
  spec: CommandSpec,
  argv: readonly string[],
): ParsedArgs & { readonly help: boolean } {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: expandShortEquals(spec, joinNegativeNumbers(spec, argv)),
      allowPositionals: true,
      strict: true,
      options: { ...spec.options, help: HELP_OPTION },
    });
  } catch (error) {
    throw parseFailure(error, spec, argv);
  }
  // 繰り返せるオプションは持たないので、値は文字列か真偽に絞れる。
  const values = Object.fromEntries(
    Object.entries(parsed.values).filter(
      (entry): entry is [string, string | boolean] =>
        typeof entry[1] === "string" || typeof entry[1] === "boolean",
    ),
  );
  const help = values["help"] === true;
  return {
    values,
    positionals: help
      ? parsed.positionals
      : takePositionals(spec, parsed.positionals),
    help,
  };
}

/**
 * 位置で渡された値の数を確かめる。
 *
 * 最後の値だけが `joined` なら、残りの語を空白でつないで1つにする。`many` なら、残りの語をそのまま並べる。
 * `optional` の値が省かれていたら、その値は含めない。
 *
 * @param spec コマンドの定義。
 * @param positionals 位置で渡された値。
 * @returns 定義の順に並べた値。
 * @throws {CliError} 足りないとき、余るとき(使い方の誤り)。
 */
export function takePositionals(
  spec: CommandSpec,
  positionals: readonly string[],
): string[] {
  const taken: string[] = [];
  const rest = [...positionals];
  for (const slot of spec.positionals) {
    if (slot.joined === true || slot.many === true) {
      if (rest.length === 0) {
        throw usageError(`<${slot.name}> を指定してください。`);
      }
      const values = rest.splice(0, rest.length);
      taken.push(...(slot.joined === true ? [values.join(" ")] : values));
      continue;
    }
    const value = rest.shift();
    if (value === undefined) {
      if (slot.optional === true) continue;
      throw usageError(`<${slot.name}> を指定してください。`);
    }
    taken.push(value);
  }
  if (rest.length > 0) {
    throw usageError(`余分な引数があります: ${rest.join(" ")}`);
  }
  return taken;
}

/**
 * 位置で渡す値が、省ける1つだけのコマンドで、その値を取り出す。
 *
 * @param spec 位置で渡す値を、省ける1つだけ持つコマンドの定義。
 * @param positionals 位置で渡された値。
 * @returns 値。省かれていれば undefined。
 * @throws {CliError} 余るとき(使い方の誤り)。
 */
export function takeOptional(
  spec: CommandSpec,
  positionals: readonly string[],
): string | undefined {
  return takePositionals(spec, positionals)[0];
}

/**
 * 位置で渡す値が1つのコマンドで、その値を取り出す。
 *
 * @param spec 位置で渡す値を1つだけ持つコマンドの定義。
 * @param positionals 位置で渡された値。
 * @returns 値。
 * @throws {CliError} 足りないとき、余るとき(使い方の誤り)。
 */
export function takeOne(
  spec: CommandSpec,
  positionals: readonly string[],
): string {
  // 値が1つだけなので、つなぐと、その値そのものになる。
  return takePositionals(spec, positionals).join(" ");
}

/**
 * 解いた値から、文字列のオプションを読む。
 *
 * @param args 解いた引数。
 * @param name オプションの名前。
 * @returns 値。付いていなければ undefined。
 */
export function stringOption(
  args: ParsedArgs,
  name: string,
): string | undefined {
  const value = args.values[name];
  return typeof value === "string" ? value : undefined;
}

/**
 * 解いた値から、真偽のオプションを読む。
 *
 * @param args 解いた引数。
 * @param name オプションの名前。
 * @returns 付いていれば true。
 */
export function flagOption(args: ParsedArgs, name: string): boolean {
  return args.values[name] === true;
}

/**
 * `afktory help <コマンド>` の定義。`afktory <コマンド> --help` と同じ内容を出す。
 *
 * 実行の入口(`run.ts`)が特別に扱うので、本体を持たず、コマンドの一覧(`COMMANDS`)にも入れない。
 * ヘルプと補完が、ほかのコマンドと同じ形で扱えるよう、定義だけを持つ。
 */
export const HELP_COMMAND: HelpSource = {
  name: "help",
  summary: "コマンドのヘルプを表示する",
  positionals: [{ name: "コマンド", optional: true }],
  options: {},
  examples: [
    [
      `${COMMAND_NAME} help add`,
      `${COMMAND_NAME} add --help と同じ内容を表示する`,
    ],
    [`${COMMAND_NAME} help`, "コマンドの一覧を表示する"],
  ],
};
