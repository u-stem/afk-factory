import {
  stripInvisibleCharacters,
  truncateText,
} from "@/server/domain/untrusted-text";

/**
 * エージェントの出力(`agent.jsonl`)の1行から読んだ、作業ログの素材。
 *
 * 文はどれも、エージェントかリポジトリが書いたもので、整える前の値である。
 * `at` は ISO 8601 の文字列で、読めなければ null。`nested` は、サブエージェントの中で出た行か。
 */
export type WorkLogLine =
  | { readonly kind: "launch"; readonly at: string | null }
  | {
      readonly kind: "text" | "thinking";
      readonly at: string | null;
      readonly text: string;
      readonly nested: boolean;
    }
  | {
      readonly kind: "tool_use";
      readonly at: string | null;
      readonly id: string;
      readonly name: string;
      readonly input: unknown;
      readonly nested: boolean;
    }
  | {
      readonly kind: "tool_result";
      /** 結ぶ相手の `tool_use` の ID。 */
      readonly id: string;
      /** 文字列か、項目の並び。並びの項目は、文の項目の文と、それ以外の種類の項目(null)である。 */
      readonly content: string | readonly (string | null)[];
      readonly error: boolean;
    }
  | {
      readonly kind: "end";
      readonly at: string | null;
      readonly ok: boolean;
    };

/**
 * 道具の結果。
 *
 * `tail` が null でなければ、長い結果の真ん中を省いている。`head` が先頭で、`tail` が末尾である。
 * 省いたことを示す文は、信頼しない文に混ぜないため、ここには書かない。
 */
type WorkLogToolResult = {
  readonly head: string;
  readonly tail: string | null;
  readonly error: boolean;
};

/** 作業ログの1件。ファイルの順に並ぶ。時刻は ISO 8601 の文字列で、読めなければ null。 */
export type WorkLogEntry =
  | { readonly kind: "launch"; readonly at: string | null }
  | {
      readonly kind: "text" | "thinking";
      readonly at: string | null;
      readonly text: string;
      /** 長いので、末尾を省いたか。 */
      readonly cut: boolean;
      readonly nested: boolean;
    }
  | {
      readonly kind: "tool";
      readonly at: string | null;
      readonly name: string;
      readonly input: string;
      readonly inputCut: boolean;
      /** 結果がまだないか、結果を待つ前に起動が止まったときは null。 */
      readonly result: WorkLogToolResult | null;
      readonly nested: boolean;
    }
  | {
      readonly kind: "end";
      readonly at: string | null;
      readonly ok: boolean;
    };

// 長さの上限。コードポイントの数で数える。
const TEXT_MAX = 8000;
const INPUT_MAX = 2000;
const RESULT_MAX = 4000;
// 長い結果は、先頭と末尾を残す。コマンドの出力は、末尾にエラーが出るため、末尾を多く残す。
const RESULT_HEAD = 1000;
const RESULT_TAIL = 3000;

const TOOL_NAME = /^[A-Za-z0-9_.:-]{1,80}$/;
const UNPRINTABLE = "(unprintable)";
const NON_TEXT_NOTE = "[non-text content omitted]";

type ToolEntry = Extract<WorkLogEntry, { kind: "tool" }>;
// 結果が届いたときに、同じ項目へ書き込むための、書ける形。
type PendingTool = { -readonly [Key in keyof ToolEntry]: ToolEntry[Key] };

/**
 * 作業ログの素材を、画面に見せる件の並びにする。
 *
 * 道具の呼び出し(`tool_use`)は、同じ起動の中で、その ID を指す結果(`tool_result`)と結ぶ。
 * 結果がまだない呼び出しは、結果を null にする。呼び出しのない結果は捨てる。
 * 文は、見えない文字を除き、長いものは決まった長さに切る。切ったことは、件のフラグで知らせる。
 * 空の文(`text`、`thinking`)は捨てる。
 *
 * @param lines ファイルの順に並べた素材。
 * @returns ファイルの順に並べた件。
 */
export function buildWorkLog(
  lines: readonly WorkLogLine[],
): readonly WorkLogEntry[] {
  const entries: WorkLogEntry[] = [];
  // 結果を待つ呼び出し。起動が変わると、待っていた呼び出しは、結果を持たないまま終わる。
  let waiting = new Map<string, PendingTool>();
  for (const line of lines) {
    switch (line.kind) {
      case "launch":
        waiting = new Map();
        entries.push({ kind: "launch", at: line.at });
        break;
      case "text":
      case "thinking": {
        const text = stripInvisibleCharacters(line.text);
        if (text.trim() === "") break;
        const cut = truncateText(text, TEXT_MAX, "start");
        entries.push({
          kind: line.kind,
          at: line.at,
          text: cut.text,
          cut: cut.truncated,
          nested: line.nested,
        });
        break;
      }
      case "tool_use": {
        const input = truncateText(
          stripInvisibleCharacters(inputText(line.input)),
          INPUT_MAX,
          "start",
        );
        const entry: PendingTool = {
          kind: "tool",
          at: line.at,
          name: TOOL_NAME.test(line.name) ? line.name : UNPRINTABLE,
          input: input.text,
          inputCut: input.truncated,
          result: null,
          nested: line.nested,
        };
        entries.push(entry);
        waiting.set(line.id, entry);
        break;
      }
      case "tool_result": {
        const entry = waiting.get(line.id);
        if (entry === undefined) break;
        entry.result = shapeResult(line.content, line.error);
        waiting.delete(line.id);
        break;
      }
      case "end":
        entries.push({ kind: "end", at: line.at, ok: line.ok });
        break;
    }
  }
  return entries;
}

// 入力が JSON の物なら、キーごとに `key: value` の行にする。値は、文字列ならそのまま、ほかは1行の JSON にする。
function inputText(input: unknown): string {
  if (typeof input === "object" && input !== null && !Array.isArray(input)) {
    return Object.entries(input)
      .map(([key, value]) => `${key}: ${valueText(value)}`)
      .join("\n");
  }
  return compactJson(input);
}

function valueText(value: unknown): string {
  return typeof value === "string" ? value : compactJson(value);
}

// 値のない入力(`undefined`)は、JSON にできないので、空にする。
function compactJson(value: unknown): string {
  return JSON.stringify(value) ?? "";
}

function resultText(content: string | readonly (string | null)[]): string {
  if (typeof content === "string") return content;
  const texts = content.filter((part) => part !== null);
  return content.length === texts.length
    ? texts.join("\n")
    : [...texts, NON_TEXT_NOTE].join("\n");
}

function shapeResult(
  content: string | readonly (string | null)[],
  error: boolean,
): WorkLogToolResult {
  const text = stripInvisibleCharacters(resultText(content));
  if (!truncateText(text, RESULT_MAX, "start").truncated) {
    return { head: text, tail: null, error };
  }
  return {
    head: truncateText(text, RESULT_HEAD, "start").text,
    tail: truncateText(text, RESULT_TAIL, "end").text,
    error,
  };
}
