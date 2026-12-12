import {
  stripInvisibleCharacters,
  toSingleLine,
} from "@/server/domain/untrusted-text";

/**
 * 道具の行に出す、1行の要約。
 *
 * `mono` は、コマンド、パス、パターン、URL のように、コードの字体で出すべき文か。
 * 説明や問いのような言葉は、本文の字体で出す。
 */
export type ToolSummary = {
  readonly text: string;
  readonly mono: boolean;
};

/** 要約の長さの上限(コードポイントの数)。超えた分は `…` にする。 */
export const SUMMARY_MAX = 200;

type SummaryField = { readonly key: string; readonly mono: boolean };

const word = (key: string): SummaryField => ({ key, mono: false });
const code = (key: string): SummaryField => ({ key, mono: true });

// 道具ごとに、要約に使う入力の項目。前にある項目が空なら、次の項目を使う。
// ここにない道具は、入力の最初の文字列の値を使う(`summarizeToolInput`)。
// 画面の部品が、道具の名前から選ぶ印(`toolKindOf`)は、`src/client/features/work-items/lib/work-log.ts` にある。
const SUMMARY_FIELDS: ReadonlyMap<string, readonly SummaryField[]> = new Map([
  ["Bash", [word("description"), code("command")]],
  ["Read", [code("file_path")]],
  ["Edit", [code("file_path")]],
  ["Write", [code("file_path")]],
  ["NotebookEdit", [code("notebook_path"), code("file_path")]],
  ["Grep", [code("pattern")]],
  ["Glob", [code("pattern")]],
  ["Task", [word("description")]],
  ["Agent", [word("description")]],
  ["WebFetch", [code("url")]],
  ["WebSearch", [word("query")]],
  ["Skill", [word("skill")]],
]);

// 値が文字列なら、見えない文字を除いた、最初の空でない行にする。長ければ切る。空なら null。
function lineOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const first = stripInvisibleCharacters(value)
    .replace(/\t/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line !== "");
  return first === undefined ? null : toSingleLine(first, SUMMARY_MAX);
}

/**
 * 道具の入力から、行に出す1行の要約を選ぶ。
 *
 * 道具の名前ごとの項目(`SUMMARY_FIELDS`)から、最初に文のあるものを選ぶ。
 * 表にない道具(`mcp__…` を含む)と、表の項目がどれも空の道具は、入力の最初の文字列の値を使う。
 * 入力が物でないとき、文字列の値がないときは null。形が合わなくても、投げない。
 * 入力は信頼しない文である。見えない文字を除き、改行を含む文は最初の空でない行だけにする。
 *
 * @param name 道具の名前(整える前の値)。
 * @param input 呼び出しの入力(整える前の値)。
 * @returns 要約。要約にできる文がなければ null。
 */
export function summarizeToolInput(
  name: string,
  input: unknown,
): ToolSummary | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return null;
  }
  const record = new Map(Object.entries(input));
  for (const field of SUMMARY_FIELDS.get(name) ?? []) {
    const text = lineOf(record.get(field.key));
    if (text !== null) return { text, mono: field.mono };
  }
  for (const value of record.values()) {
    const text = lineOf(value);
    if (text !== null) return { text, mono: false };
  }
  return null;
}
