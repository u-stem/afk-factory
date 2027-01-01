import type { FieldErrors, Product, WorkItemDetail } from "@/cli/client";
import {
  type Choice,
  flagOption,
  type OptionSpec,
  type ParsedArgs,
  stringOption,
} from "@/cli/command";
import { advise, type Context, printDetail } from "@/cli/context";
import { type CliError, failure, usageError } from "@/cli/errors";
import { parseLocalDateTime } from "@/cli/lib/local-date-time";
import { type Safe, toSafe } from "@/cli/lib/safe";
import { shellWord } from "@/cli/lib/shell";
import { excerpt } from "@/cli/lib/text";
import {
  createItemResolver,
  type ResolvedItem,
  resolveProduct,
} from "@/cli/resolve";
import type { CloseReason, WorkItemKind } from "@/shared/api-types";
import { COMMAND_NAME } from "@/shared/app-name";
import { CLOSE_REASON_LABELS, CLOSE_REASONS } from "@/shared/close-reason-text";
import { describeFieldError } from "@/shared/field-error-text";
import { type FlowPattern, patternChoicesOf } from "@/shared/flow-pattern";
import {
  attemptText,
  continuationHoldOf,
  continuationWaitText,
} from "@/shared/run-labels";
import { MAX_REQUEST_BODY_BYTES } from "@/shared/server-limits";
import { startAfterText } from "@/shared/start-after-text";
import {
  ADDABLE_KINDS,
  CHOSEN_TEXT,
  FIELD_LABELS,
  KIND_LABELS,
  preImplementationText,
} from "@/shared/work-item-labels";

/**
 * 補足を受け取り済みのタスクを、もう一度続けるか完了にしようとしたときの案内。
 *
 * @param detail 読んだ詳細。続きを止めているものがある間は、枠のことではなく、その理由を言う。
 */
export function inputReceivedHint(
  detail: Pick<WorkItemDetail, "startBlocker" | "continuationWait">,
): string {
  const hold = continuationHoldOf(detail);
  return `補足は受け取り済みです。${
    hold === null
      ? "実行の枠が空くと続きを始めます"
      : continuationWaitText(hold)
  }。`;
}

/** 補完に出す種別。API の名前に、画面の名前を添える。 */
export const KIND_CHOICES: readonly Choice[] = ADDABLE_KINDS.map((value) => ({
  value,
  note: KIND_LABELS[value],
}));

// 選べるパターン。実装の流れのタスクが選べる、実装の前に何も書かないもの、要件を書くもの、設計を書くもの、両方を書くもの。実装の流れの種別は、選べるパターンが同じである。
// 初期設定、調査には、選べるパターンがない。
const CHOOSABLE_PATTERNS: readonly FlowPattern[] = patternChoicesOf("feature");

/** 補完に出すパターン。API の名前に、実装の前に書く文書を添える。 */
const PATTERN_CHOICES: readonly Choice[] = CHOOSABLE_PATTERNS.map((value) => ({
  value,
  note: `${FIELD_LABELS.pattern}: ${preImplementationText(value)}`,
}));

/** 補完に出す、PR を閉じた理由。API の名前に、画面の名前を添える。 */
export const CLOSE_REASON_CHOICES: readonly Choice[] = CLOSE_REASONS.map(
  (value) => ({ value, note: CLOSE_REASON_LABELS[value] }),
);

/** `--reason` の説明に出す、理由の一覧。画面の選択肢と同じ順である。 */
export const CLOSE_REASON_LIST = CLOSE_REASONS.map(
  (reason) => `${reason}（${CLOSE_REASON_LABELS[reason]}）`,
).join("、");

/** 種別を省いたときの既定。画面の追加のダイアログと同じである。 */
const DEFAULT_KIND: WorkItemKind = "feature";

// 欄の見出し。API が返す欄の名前から引く。知らない名前は、そのまま出す。
function labelOfField(field: string): string {
  return isFieldName(field) ? FIELD_LABELS[field] : field;
}

function isFieldName(field: string): field is keyof typeof FIELD_LABELS {
  return Object.hasOwn(FIELD_LABELS, field);
}

/**
 * `--caused-by` のオプション。`afktory add` と `afktory edit` が、同じ名前と同じ意味で持つ。
 *
 * 値は、タスクの指定（番号か ID）で、`afktory edit` の `--no-caused-by` で外す。
 */
export const CAUSED_BY_OPTION = {
  type: "string",
  value: "タスク",
  description: "原因のタスク（番号か ID）。bug だけが持てる",
  candidates: "item",
} as const satisfies OptionSpec;

/**
 * `--start-after` のオプション。`afktory add` と `afktory edit` が、同じ名前と同じ意味で持つ。
 *
 * 値は、この Mac の時間帯の日時で、`afktory edit` の `--no-start-after` で消す。
 */
export const START_AFTER_OPTION = {
  type: "string",
  value: "日時",
  description: "この日時まで始めない。書き方は例を参照",
} as const satisfies OptionSpec;

/**
 * `--start-after` を読む。
 *
 * 過ぎていないかと、先すぎないかは、サーバーが決める。
 *
 * @param args 解いた引数。
 * @param context 呼び出しの文脈。今の時刻と時間帯を読む。
 * @returns 開始日時(ISO 8601)。付いていなければ undefined。
 * @throws {CliError} 日時として読めない値(使い方の誤り)。
 */
export function startAfterOption(
  args: ParsedArgs,
  context: Pick<Context, "now" | "timeZone">,
): string | undefined {
  const text = stringOption(args, "start-after");
  if (text === undefined) return undefined;
  const at = parseLocalDateTime(text, context.now, context.timeZone);
  if (at === undefined) {
    throw usageError(
      `開始日時を読めません: ${excerpt(text)}`,
      "YYYY-MM-DD HH:MM か MM-DD HH:MM で書いてください。空白を含むので、引用符で囲みます。例: --start-after '12-24 17:00'",
    );
  }
  return at.toISOString();
}

/**
 * タスクが開始日時を待つなら、その日時を、薄い行で出す。年を省いて書いた日時が、どの年になったかを、すぐ確かめられるようにするため。
 *
 * @param context 呼び出しの文脈。
 * @param item タスクの状態と、開始日時。
 */
export function printStartAfter(
  context: Context,
  item: Parameters<typeof startAfterText>[0],
): void {
  const text = startAfterText(item, context.now.getTime(), context.timeZone);
  if (text !== undefined) {
    printDetail(
      context,
      context.style.dim(`${FIELD_LABELS.startAfter}: ${text}`),
    );
  }
}

/**
 * `--recording` のオプション。`afktory add` と `afktory edit` が、同じ名前と同じ意味で持つ。
 */
export const RECORDING_OPTION = {
  type: "boolean",
  description: "画面を変えたら、操作の録画を残す",
} as const satisfies OptionSpec;

/**
 * タスクの「録画を残す」と「Docker を使う」のうち、入のものを、薄い行で出す。
 *
 * @param context 呼び出しの文脈。
 * @param item サーバーが記録したタスク。
 * @param fields 出す欄。直したときは、直した欄だけを渡す。
 */
export function printSwitches(
  context: Context,
  item: Pick<WorkItemDetail, "recording" | "docker">,
  fields: readonly ("recording" | "docker")[],
): void {
  for (const field of fields) {
    if (item[field]) {
      printDetail(
        context,
        context.style.dim(`${FIELD_LABELS[field]}: ${CHOSEN_TEXT}`),
      );
    }
  }
}

/**
 * 足したか直したタスクを読み戻す。
 *
 * 書き込みは済んでいるので、読めないことでは失敗にしない。失敗にすると、やり直しで、二重に足すことがあるため。
 *
 * @param context 呼び出しの文脈。
 * @param id タスクの ID。
 * @returns サーバーが記録したタスク。読めなければ、理由によらず undefined。
 */
export async function readBack(
  context: Context,
  id: string,
): Promise<Safe<WorkItemDetail> | undefined> {
  try {
    const detail = await context.api.getWorkItem(id);
    return detail === undefined ? undefined : toSafe(detail);
  } catch {
    return undefined;
  }
}

/**
 * 頼んだとおりに待たないタスクを、すぐ止める手を答える。着手待ちなら保留に、進行中なら一時停止にする。
 *
 * @param item サーバーが記録したタスク。
 * @returns 手の文。ほかの状態なら空。
 */
export function remedyFor(item: Safe<WorkItemDetail>): string[] {
  switch (item.status) {
    case "todo":
      return [`すぐ保留にするには: ${COMMAND_NAME} hold ${item.number}`];
    case "running":
      return [`すぐ止めるには: ${COMMAND_NAME} pause ${item.number}`];
    default:
      return [];
  }
}

/**
 * `--pattern` のオプション。`afktory add` と `afktory edit` が、同じ名前と同じ意味で持つ。
 *
 * 値は、パターンの名前(`implementation`、`requirements_first`、`design_first`、`requirements_design_first`)である。MCP の入口がパターンを選べるのは、作業の依頼を任せる間だけである。
 */
export const PATTERN_OPTION = {
  type: "string",
  value: "パターン",
  description: "実装の前に書く文書で選ぶ。名前は例を参照",
  candidates: PATTERN_CHOICES,
} as const satisfies OptionSpec;

/** `afktory add` の `--pattern`。省くと、ファクトリーが選ぶことも伝える。 */
export const ADD_PATTERN_OPTION = {
  ...PATTERN_OPTION,
  description: "実装の前に書く文書。省くとファクトリーが選ぶ",
} as const satisfies OptionSpec;

/**
 * タスクの内容を決めるオプション。`afktory add` と `afktory check` が、同じ名前と同じ意味で持つ。
 *
 * タイトルは、位置で渡す。説明をエディタで書く `--edit` と、保留で足す `--hold` は、足すコマンドだけが持つ。
 */
export const ITEM_FIELD_OPTIONS = {
  kind: {
    type: "string",
    short: "k",
    value: "種別",
    description: "feature(既定)、bug、chore、setup、investigation",
    candidates: KIND_CHOICES,
  },
  product: {
    type: "string",
    short: "p",
    value: "プロダクト",
    description: "属するプロダクト。1つだけなら省ける",
    candidates: "product",
  },
  "no-product": {
    type: "boolean",
    description: "プロダクトを選ばない（未定にする）",
  },
  repo: {
    type: "string",
    value: "owner/name",
    description: "使うリポジトリ。プロダクトのリポジトリから選ぶ",
  },
  description: {
    type: "string",
    short: "d",
    value: "文",
    description: "説明（Markdown）。- で始まる文は = で指定する",
  },
  "description-file": {
    type: "string",
    short: "F",
    value: "パス",
    description: "説明を読むファイル。- なら標準入力から読む",
    candidates: "file",
  },
} as const satisfies Readonly<Record<string, OptionSpec>>;

/**
 * `--kind` を読む。省くと既定の種別(`DEFAULT_KIND`)にする。
 *
 * @param args 解いた引数。
 * @throws {CliError} 種別にない値(使い方の誤り)。
 */
export function kindOption(args: ParsedArgs): WorkItemKind {
  const text = stringOption(args, "kind");
  return text === undefined ? DEFAULT_KIND : parseKind(text);
}

/**
 * プロダクトの指定を読む。`--product` は選び、`--no-product` は未定にする。
 * どちらもなければ、プロダクトが1つのときだけ、それを選ぶ(画面の追加のダイアログと同じ)。
 *
 * @param args 解いた引数。
 * @param context 呼び出しの文脈。
 * @returns 選んだプロダクト(未定なら undefined)と、指定がなくて、1つだけだから選んだのか。
 * @throws {CliError} 両方を付けたとき(使い方の誤り)、指したプロダクトが見つからないか、複数に当たるとき。
 */
export async function chooseProduct(
  args: ParsedArgs,
  context: Context,
): Promise<{
  readonly product: Safe<Product> | undefined;
  readonly implied: boolean;
}> {
  const text = stringOption(args, "product");
  const none = flagOption(args, "no-product");
  if (text !== undefined && none) {
    throw usageError(
      "--product と --no-product はどちらか一方だけ付けてください。",
    );
  }
  if (none) return { product: undefined, implied: false };
  const products = toSafe(await context.api.listProducts());
  if (text !== undefined) {
    return { product: resolveProduct(products, text), implied: false };
  }
  // 画面の追加のダイアログと同じく、プロダクトが1つだけなら、それを選ぶ。
  const [only, ...others] = products;
  return only !== undefined && others.length === 0
    ? { product: only, implied: true }
    : { product: undefined, implied: false };
}

/**
 * サーバーが返した入力の誤りを、終えるための失敗にする。
 *
 * @param errors API が 400 で返した誤り。洗った型(`Safe`)でだけ受ける。
 */
export function fieldErrorsFailure(errors: Safe<FieldErrors>): CliError {
  const lines = errors.map((error) => {
    const text = `${labelOfField(error.field)}: ${describeFieldError(error)}`;
    // 画面は種別を替えるときに結びを自分で外すので、外す手段を示すのは、結びを外せる CLI だけにする。
    return error.field === "causedBy" && error.code === "locked"
      ? `${text}（--no-caused-by で外せます）`
      : text;
  });
  return failure("入力に誤りがあります。", lines.join("\n"));
}

/**
 * 種別の指定を読む。API の名前(`bug`)も、画面の名前(`不具合`)も受ける。
 *
 * @param text `--kind` の値。
 * @throws {CliError} 種別にない値(使い方の誤り)。
 */
export function parseKind(text: string): WorkItemKind {
  const wanted = text.trim();
  const found = ADDABLE_KINDS.find(
    (kind) => kind === wanted.toLowerCase() || KIND_LABELS[kind] === wanted,
  );
  if (found !== undefined) return found;
  const names = ADDABLE_KINDS.map(
    (kind) => `${kind}（${KIND_LABELS[kind]}）`,
  ).join("、");
  throw usageError(
    `種別を読めません: ${text}`,
    `次のどれかにしてください: ${names}`,
  );
}

/**
 * パターンの指定を読む。パターンの名前(`implementation`、`requirements_first`、`design_first`、`requirements_design_first`)を受ける。
 *
 * 受けるのは、実装の流れのタスクが選べるパターンだけである。
 * 種別が選べないパターンは、サーバーが断る。
 *
 * @param text `--pattern` の値。
 * @throws {CliError} パターンにない値(使い方の誤り)。
 */
export function parsePattern(text: string): FlowPattern {
  const wanted = text.trim();
  const found = CHOOSABLE_PATTERNS.find(
    (pattern) => pattern === wanted.toLowerCase(),
  );
  if (found !== undefined) return found;
  const names = CHOOSABLE_PATTERNS.join("、");
  throw usageError(
    `パターンを読めません: ${text}`,
    `次のどれかにしてください: ${names}`,
  );
}

/**
 * `--reason` の値を、PR を閉じた理由として読む。API の名前(`defect`)でも、画面の名前(`不具合`)でも受ける。
 *
 * @param text `--reason` の値。
 * @throws {CliError} 理由にない値(使い方の誤り)。
 */
export function parseCloseReason(text: string): CloseReason {
  const wanted = text.trim();
  const found = CLOSE_REASONS.find(
    (reason) =>
      reason === wanted.toLowerCase() || CLOSE_REASON_LABELS[reason] === wanted,
  );
  if (found !== undefined) return found;
  throw usageError(
    `PR を閉じた理由を読めません: ${excerpt(text)}`,
    `次のどれかにしてください: ${CLOSE_REASON_LIST}`,
  );
}

// 本文が、サーバーが受け取れる本文の上限を超えたときの失敗。`noun` は、入力の呼び名(説明、修正依頼の内容)。
function tooLarge(
  noun: string,
  source: string,
  hint = `${noun}を短くしてください。`,
): CliError {
  return failure(
    `${noun}が大きすぎます（${source}）。${MAX_REQUEST_BODY_BYTES / 1024} KiB までです。`,
    hint,
  );
}

/** 文を、オプションの文か、ファイル(`-` なら標準入力)から読むときの、オプションの名前と入力の呼び名。 */
type TextInput = {
  /** 文を渡すオプションの名前。 */
  readonly text: string;
  /** ファイルのパスを渡すオプションの名前。 */
  readonly file: string;
  /** 入力の呼び名。失敗の文に出す。 */
  readonly noun: string;
};

const DESCRIPTION_INPUT: TextInput = {
  text: "description",
  file: "description-file",
  noun: "説明",
};

// 修正依頼の内容を渡す、オプションの名前と呼び名。
const CONTENT_INPUT: TextInput = {
  text: "content",
  file: "content-file",
  noun: "修正依頼の内容",
};

// 入力待ちのタスクに渡す補足を渡す、オプションの名前と呼び名。
const NOTE_INPUT: TextInput = {
  text: "note",
  file: "note-file",
  noun: "補足",
};

/**
 * 長い文を、オプションの文か、ファイル(`-` なら標準入力)から読む。
 *
 * ファイルは、通常のファイルだけを読む。標準入力とファイルは、サーバーの本文の上限(`MAX_REQUEST_BODY_BYTES`)までしか読まない。
 *
 * @param args 解いた引数。
 * @param context 呼び出しの文脈。
 * @param input オプションの名前と、入力の呼び名。
 * @returns 文。どちらも付いていなければ undefined。
 * @throws {CliError} 両方が付いているとき(使い方の誤り)、ファイルを読めないとき、大きすぎるとき。
 */
async function readText(
  args: ParsedArgs,
  context: Context,
  input: TextInput,
): Promise<string | undefined> {
  const text = stringOption(args, input.text);
  const path = stringOption(args, input.file);
  if (text !== undefined && path !== undefined) {
    throw usageError(
      `--${input.text} と --${input.file} はどちらか一方だけ付けてください。`,
    );
  }
  if (text !== undefined || path === undefined) return text;
  if (path === "-") {
    if (context.io.inIsTty) {
      context.io.err(
        `標準入力から${input.noun}を読みます。終えるには Ctrl-D を押してください。\n`,
      );
    }
    const read = await context.io.readStdin(MAX_REQUEST_BODY_BYTES);
    if (read.kind === "too_large") throw tooLarge(input.noun, "標準入力");
    return read.text;
  }
  const read = await context.io.readFile(path, MAX_REQUEST_BODY_BYTES);
  switch (read.kind) {
    case "ok":
      return read.text;
    case "too_large":
      throw tooLarge(input.noun, path);
    case "not_file":
      throw failure(
        `${input.noun}のファイルが通常のファイルではありません: ${path}`,
        "フォルダやパイプではなく、ファイルを指してください。標準入力から読むときは - を渡します。",
      );
    case "unreadable":
      throw failure(
        `${input.noun}のファイルを読めません: ${path}`,
        "パスと読む権限を確認してください。",
      );
  }
}

/**
 * 説明を読む。`--description` の文か、`--description-file` のファイル(`-` なら標準入力)から読む。
 *
 * @param args 解いた引数。
 * @param context 呼び出しの文脈。
 * @returns 説明。どちらも付いていなければ undefined。
 * @throws {CliError} 両方が付いているとき(使い方の誤り)、ファイルを読めないとき、大きすぎるとき。
 */
export function readDescription(
  args: ParsedArgs,
  context: Context,
): Promise<string | undefined> {
  return readText(args, context, DESCRIPTION_INPUT);
}

/**
 * 修正依頼の内容を読む。`--content` の文か、`--content-file` のファイル(`-` なら標準入力)から読む。
 *
 * @param args 解いた引数。
 * @param context 呼び出しの文脈。
 * @returns 内容。どちらも付いていなければ undefined。
 * @throws {CliError} 両方が付いているとき(使い方の誤り)、ファイルを読めないとき、大きすぎるとき。
 */
export function readContent(
  args: ParsedArgs,
  context: Context,
): Promise<string | undefined> {
  return readText(args, context, CONTENT_INPUT);
}

/**
 * 入力待ちのタスクに渡す補足を読む。`--note` の文か、`--note-file` のファイル(`-` なら標準入力)から読む。
 *
 * @param args 解いた引数。
 * @param context 呼び出しの文脈。
 * @returns 補足。どちらも付いていなければ undefined。
 * @throws {CliError} 両方が付いているとき(使い方の誤り)、ファイルを読めないとき、大きすぎるとき。
 */
export function readNote(
  args: ParsedArgs,
  context: Context,
): Promise<string | undefined> {
  return readText(args, context, NOTE_INPUT);
}

/**
 * タスクがないときの文。
 *
 * @param named タスクの名前が頭に付く行に出すか。付くなら、名前と重なる「このタスクは」を書かない。
 */
export function itemNotFoundText(named: boolean): string {
  return named ? "見つかりません。" : "このタスクは見つかりません。";
}

/**
 * タスクが、別の画面で消されていたときの失敗。
 *
 * @param named タスクの名前が頭に付く行に出すか。省くと、名前のない1件の失敗。
 */
export function itemNotFound(named = false): CliError {
  return failure(
    itemNotFoundText(named),
    "別の画面で削除されたかもしれません。",
  );
}

/**
 * `--edit` を、説明を渡すほかの指定と一緒に付けていないか確かめる。
 *
 * @param args 解いた引数。
 * @throws {CliError} 一緒に付けているとき(使い方の誤り)。
 */
export function checkEditAlone(args: ParsedArgs): void {
  if (
    flagOption(args, "edit") &&
    (stringOption(args, "description") !== undefined ||
      stringOption(args, "description-file") !== undefined)
  ) {
    throw usageError(
      "--edit は、--description、--description-file と一緒に使えません。",
      "説明はエディタで書くか、文かファイルで渡すかの、どれか1つにしてください。",
    );
  }
}

/**
 * エディタを開ける端末か確かめる。エディタは、端末をそのまま使う。
 *
 * 書いたものを捨てることになるので、サーバーを呼ぶ前に確かめるのに使う。
 *
 * @param context 呼び出しの文脈。
 * @throws {CliError} 標準入力か標準出力が、端末でないとき。
 */
export function requireTerminal(context: Context): void {
  if (!context.io.inIsTty || !context.io.outIsTty) {
    throw failure(
      "エディタを開けません。標準入力か標準出力が端末ではありません。",
      "説明は --description か --description-file で渡してください。",
    );
  }
}

/** エディタで書いた説明。`unchanged` は、最初に出した説明から変えていないか。 */
export type EditedDescription = {
  /** 末尾の空白と改行を除いた説明。 */
  readonly text: string;
  readonly unchanged: boolean;
};

// 最初に出した説明から、変えずに閉じたか。エディタは、保存のときに、末尾の改行を1つ足すことがある(CRLF の行末なら、CRLF)。
function isUnchanged(initial: string, saved: string): boolean {
  return (
    saved === initial || saved === `${initial}\n` || saved === `${initial}\r\n`
  );
}

/**
 * 利用者のエディタで、説明を書いてもらう。
 *
 * エディタは、端末をそのまま使うので、標準入力と標準出力が端末のときだけ開く。結果は、サーバーが受け取れる本文の上限(`MAX_REQUEST_BODY_BYTES`)までしか読まない。
 * 結果は、末尾の空白と改行を除く。エディタが付ける末尾の改行が、説明に残らないようにするため。
 * 最初に出した説明を、そのまま(末尾の改行1つだけを除いて)閉じたかも返す。説明は、洗わずに出すので、その比べ方も、洗わない文字列どうしである。
 *
 * @param context 呼び出しの文脈。
 * @param initial エディタに最初に出す説明。サーバーの説明を、洗わずに渡す。
 * @returns エディタを閉じた後の説明と、変えていないか。
 * @throws {CliError} 端末でないとき、エディタを起動できないとき、エディタが失敗したとき、すぐ戻ったとき、結果が大きすぎるとき。
 */
export async function editDescription(
  context: Context,
  initial: string,
): Promise<EditedDescription> {
  requireTerminal(context);
  const outcome = await context.io.edit(initial, MAX_REQUEST_BODY_BYTES);
  switch (outcome.kind) {
    case "ok":
      return {
        text: outcome.text.trimEnd(),
        unchanged: isUnchanged(initial, outcome.text),
      };
    case "returned_early":
      throw failure(
        `エディタ ${excerpt(outcome.command)} が開いてすぐに戻りました。何も送っていません。`,
        'ウィンドウを閉じるまで戻らない形で起動してください（例: EDITOR="code --wait"）。',
      );
    case "too_large":
      throw tooLarge(
        "説明",
        "エディタ",
        `書いた説明は、ファイルに残しました。短くしてから、--edit の代わりに --description-file ${shellWord(outcome.path)} を付けてください。`,
      );
    case "invalid_command":
      throw failure(
        `${outcome.variable} の書き方を読めません。引用符が閉じていません。`,
        `${outcome.variable} にはエディタのコマンドを書いてください（例: ${outcome.variable}="code --wait"）。`,
      );
    case "not_found":
      throw failure(
        `エディタ ${excerpt(outcome.command)} を起動できません。`,
        'VISUAL か EDITOR にエディタのコマンドを書いてください（例: EDITOR="code --wait"）。どちらもなければ vi を使います。',
      );
    case "failed":
      throw failure(
        `エディタ ${excerpt(outcome.command)} が終了コード ${outcome.exitCode} で終わりました。`,
        "何も送っていません。",
      );
    case "unreadable":
      throw failure(
        "エディタで書いたファイルを読めませんでした。",
        "エディタがファイルを消したか、移したかもしれません。何も送っていません。",
      );
  }
}

/**
 * エディタで書いた説明を送る。送れなければ、書いた説明をファイルに残し、送り直し方を伝えてから、失敗を投げ直す。
 *
 * エディタの一時ファイルは、閉じたときに消してあるので、残さないと、書いた文が失われる。
 *
 * @param context 呼び出しの文脈。
 * @param written エディタで書いた説明。エディタを使っていないか、変えていなければ undefined。
 * @param send 説明を送る処理。
 * @returns `send` の結果。
 */
export async function keepingWritten<T>(
  context: Context,
  written: string | undefined,
  send: () => Promise<T>,
): Promise<T> {
  try {
    return await send();
  } catch (error) {
    if (written !== undefined && written !== "") {
      const path = await context.io.keepText(written);
      advise(
        context,
        path === undefined
          ? "書いた説明を、ファイルに残せませんでした。"
          : `書いた説明を、ファイルに残しました。もう一度送るときは、--edit の代わりに --description-file ${shellWord(path)} を付けてください。`,
      );
    }
    throw error;
  }
}

/** 説明をエディタで書く `--edit` の定義。 */
export function editOption(description: string) {
  return { type: "boolean", short: "e", description } as const;
}

/**
 * `--limit` から、読む件数を読む。
 *
 * @param args 解釈した引数。
 * @param range 省いたときの件数(`fallback`)と、件数の上限(`max`)。
 * @returns 件数。
 * @throws 1 から `max` の整数でないときは、使い方の誤り(終了コード 2)。
 */
export function readLimit(
  args: ParsedArgs,
  range: { readonly fallback: number; readonly max: number },
): number {
  const text = stringOption(args, "limit");
  if (text === undefined) return range.fallback;
  const limit = Number(text);
  if (!Number.isInteger(limit) || limit < 1 || limit > range.max) {
    throw usageError(
      `--limit は 1 から ${range.max} の整数にしてください: ${text}`,
    );
  }
  return limit;
}

/** 応答の本文を持つコマンドが受ける `--json` の定義。 */
export const JSON_OPTION = {
  type: "boolean",
  description: "API の応答をそのまま JSON で出力する",
} as const;

/** 人が読んだ結果の実行を指す `--run` のオプション。`afktory confirm` と `afktory post-review` が、同じ名前と同じ意味で持つ。 */
export const RUN_OPTION = {
  type: "string",
  value: "回",
  numeric: true,
  description: `確認した結果の回（必須。${COMMAND_NAME} show の「実行」の表）`,
} as const satisfies OptionSpec;

// `--run` の値を、実行の回(何回目か)として読む。正の整数だけを受ける。
function parseAttempt(text: string): number {
  const number = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(number) || number < 1) {
    throw usageError(
      `実行の回は 1 以上の整数にしてください: ${excerpt(text)}`,
      `回は ${COMMAND_NAME} show <タスク> の「実行」の表にあります。`,
    );
  }
  return number;
}

/**
 * 人が確かめた結果の実行を、タスクの指定と `--run` の回から引く。
 *
 * 回から実行の ID を引いて、サーバーに渡す。ID は、サーバーが、最新の実行と突き合わせる。やり直した後の古い回は、サーバーが断る。
 * 回の補完は出さない。回は、人が確かめて書くためのもので、サーバーが埋めると、確かめにならない。
 *
 * @param args 解いた引数。`--run` は必須。
 * @param context 呼び出しの文脈。
 * @param ref タスクの指定(番号か ID)。
 * @returns タスクと、その回の実行の ID。
 * @throws {CliError} 回がないか、正の整数でないか、その回の実行がないとき(使い方の誤り)。タスクがないとき。
 */
export async function resolveSeenRun(
  args: ParsedArgs,
  context: Context,
  ref: string,
): Promise<{ readonly item: ResolvedItem; readonly runId: string }> {
  const attemptOption = stringOption(args, "run");
  if (attemptOption === undefined) {
    throw usageError(
      "確認した結果の回を指定してください。",
      `--run で渡します。結果と回は ${COMMAND_NAME} show ${ref} にあります。`,
    );
  }
  const attempt = parseAttempt(attemptOption);
  const item = await createItemResolver(context.api).resolve(ref);
  const runs = await context.api.listRuns(item.id);
  if (runs === undefined) throw itemNotFound();
  const seen = runs.find((candidate) => candidate.attempt === attempt);
  if (seen === undefined) {
    throw usageError(
      `${attemptText(attempt)}の実行はありません。`,
      `回は ${COMMAND_NAME} show ${ref} の「実行」の表にあります。`,
    );
  }
  return { item, runId: seen.id };
}
