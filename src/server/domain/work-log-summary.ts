import { STRUCTURED_OUTPUT_TOOL } from "@/server/domain/agent-tools";
import {
  stripInvisibleCharacters,
  toSingleLine,
} from "@/server/domain/untrusted-text";

/**
 * 道具の行に出す、1行の要約。
 *
 * `form` は、文の形で、画面が描き方を選ぶのに使う。
 *
 * - `path`: ファイルのパス。コードの字体で出し、長ければ、ファイルの名前を残してフォルダの側を省く
 * - `code`: コマンド、パターン、URL。コードの字体で出す
 * - `words`: 説明や問いのような言葉。本文の字体で出す
 */
export type ToolSummary = {
  readonly text: string;
  readonly form: "path" | "code" | "words";
};

/** 要約の長さの上限(コードポイントの数)。超えた分は `…` にする。 */
export const SUMMARY_MAX = 200;

type SummaryField = {
  readonly key: string;
  readonly form: ToolSummary["form"];
};

const word = (key: string): SummaryField => ({ key, form: "words" });
const code = (key: string): SummaryField => ({ key, form: "code" });
const path = (key: string): SummaryField => ({ key, form: "path" });

// 道具ごとに、要約に使う入力の項目。前にある項目が空なら、次の項目を使う。
// `Bash` は、いつもコマンドを出す。エージェントが付ける説明(`description`)は、コマンドの代わりに出さず、別の値で渡す(`commandDescriptionOf`)。
// 画面の仕事は、何を動かしたかを見せることで、説明は、動かしたものと違うことを書けるため。
// ここにない道具は、入力の最初の文字列の項目を、`名前: 値` の形で使う(`summarizeToolInput`)。
// 画面の部品が、道具の名前から選ぶ印(`TOOL_KINDS`)は、`src/client/features/work-items/lib/work-log.ts` にある。
// 2つの表の名前が食い違わないことは、`src/work-log-tools.small.test.ts` が確かめる。
const SUMMARY_FIELDS: ReadonlyMap<string, readonly SummaryField[]> = new Map([
  ["Bash", [code("command")]],
  ["Read", [path("file_path")]],
  ["Edit", [path("file_path")]],
  ["Write", [path("file_path")]],
  ["NotebookEdit", [path("notebook_path"), path("file_path")]],
  ["Grep", [code("pattern")]],
  ["Glob", [code("pattern")]],
  ["Task", [word("description")]],
  ["Agent", [word("description")]],
  ["WebFetch", [code("url")]],
  ["WebSearch", [word("query")]],
  ["Skill", [word("skill")]],
  // 答えの題。PR の文を頼む呼び出しは、`title` を持つ。ほかの形の答えは、最初の文字列の項目になる。
  [STRUCTURED_OUTPUT_TOOL, [word("title")]],
]);

/**
 * 要約の表に項目を持つ道具の名前。表の名前が、画面の表と食い違わないことを、テストが確かめる。
 *
 * @testOnly 画面の表との食い違いを、テストが突き合わせる
 */
export const SUMMARIZED_TOOLS: readonly string[] = Array.from(
  SUMMARY_FIELDS.keys(),
);

/** 道具の名前と、入力の項目名が取れる形。 */
export const TOOL_NAME = /^[A-Za-z0-9_.:-]{1,80}$/;

// フォルダの後ろの部分だけにすると、中のファイルのパスに読めないもの。空、`/` で始まるもの、親のフォルダへさかのぼる部分(`..`)を持つもの。
const NOT_INSIDE = /^$|^\/|(?:^|\/)\.\.(?:\/|$)/;

// 作業のフォルダの中のファイルのパスを、リポジトリからのパスにする。
// エージェントは、ファイルを絶対パスで指す。頭の共通の部分だけで行が埋まり、どの行も同じに見えるため。
// 外のファイルのパスは変えない。`..` でさかのぼるパスも、外を指しうるので変えない。リポジトリの外を触ったことが、見て分かるようにするため。
function fromRepository(line: string, folder: string | undefined): string {
  if (folder === undefined || !line.startsWith(`${folder}/`)) return line;
  const inside = line.slice(folder.length + 1);
  return NOT_INSIDE.test(inside) ? line : inside;
}

// 値が文字列なら、見えない文字を除いた、最初の空でない行にする。空なら null。
// 後ろに空でない行が続くか、長くて切ったときは、末尾を `…` にする(二重にはしない)。
// `folder` を渡すと、その中のファイルのパスを、切る前に短くする。
function lineOf(value: unknown, folder?: string): string | null {
  if (typeof value !== "string") return null;
  const [whole, ...rest] = stripInvisibleCharacters(value)
    .replace(/\t/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (whole === undefined) return null;
  // 整えて変わったパスは、短くしない。整える前は外を指していたパスが、中のファイルに見えるため。
  const first = whole === value ? fromRepository(whole, folder) : whole;
  const line = toSingleLine(first, SUMMARY_MAX);
  const cutByLength = Array.from(first).length > SUMMARY_MAX;
  return rest.length > 0 && !cutByLength ? `${line}…` : line;
}

/**
 * 道具の入力から、行に出す1行の要約を選ぶ。
 *
 * 道具の名前ごとの項目(`SUMMARY_FIELDS`)から、最初に文のあるものを選ぶ。値だけを出す。
 * 表にない道具(`mcp__…` を含む)と、表の項目がどれも空の道具は、入力の最初の文字列の項目を、`名前: 値` の形で使う。
 * 項目名は、道具の名前と同じ形(`TOOL_NAME`)のときだけ使う。ほかの形なら、要約は null。
 * 値だけを出さないのは、入力の中の名前のない文字列が、閉じた行に出るのを避けるため(トークンなど)。
 * 入力が物でないとき、文字列の値がないときは null。形が合わなくても、投げない。
 * 入力は信頼しない文である。見えない文字を除き、複数の行は最初の空でない行だけにして、続きがあれば `…` を付ける。
 *
 * @param name 道具の名前(整える前の値)。
 * @param input 呼び出しの入力(整える前の値)。
 * @param folder 作業のフォルダの絶対パス。渡すと、その中のファイルを、リポジトリからのパスで出す。
 * @returns 要約。要約にできる文がなければ null。
 */
export function summarizeToolInput(
  name: string,
  input: unknown,
  folder?: string,
): ToolSummary | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return null;
  }
  const record = new Map(Object.entries(input));
  for (const field of SUMMARY_FIELDS.get(name) ?? []) {
    const text = lineOf(
      record.get(field.key),
      field.form === "path" ? folder : undefined,
    );
    if (text !== null) return { text, form: field.form };
  }
  for (const [key, value] of record) {
    const text = lineOf(value);
    if (text === null) continue;
    return TOOL_NAME.test(key)
      ? { text: `${key}: ${text}`, form: "words" }
      : null;
  }
  return null;
}

/**
 * コマンドに、エージェントが付けた説明を選ぶ。要約(コマンド)の代わりではなく、添えて出すための値である。
 *
 * 説明は、動かしたものと違うことを書けるので、画面は、エージェントが書いた文だと分かる形で出す。
 * コマンドが空の呼び出しは、要約が説明を `名前: 値` の形で出すので、同じ文を重ねないよう null にする。
 * 整え方は、要約と同じである(見えない文字を除いた、最初の空でない1行)。
 *
 * @param name 道具の名前(整える前の値)。
 * @param input 呼び出しの入力(整える前の値)。
 * @returns 1行の説明。`Bash` でないとき、説明かコマンドに文がないときは null。
 */
export function commandDescriptionOf(
  name: string,
  input: unknown,
): string | null {
  if (name !== "Bash" || typeof input !== "object" || input === null) {
    return null;
  }
  const record = new Map<string, unknown>(Object.entries(input));
  if (lineOf(record.get("command")) === null) return null;
  return lineOf(record.get("description"));
}
