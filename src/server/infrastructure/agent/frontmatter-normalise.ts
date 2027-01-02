/**
 * 調べる frontmatter の長さの上限(文字数)。
 *
 * ファイルは、信頼しないリポジトリが書く。YAML の読みを、長さで抑えるため、上限を超える frontmatter は、部品ごと捨てる。
 * 本文の長さは、数えない。
 */
export const MAX_FRONTMATTER_LENGTH = 256 * 1024;

/** 作り直す部品の種類。 */
export type PartKind = "skill" | "agent";

// 値の型。`strings` は、文字列か、文字列の並び。
type ValueType = "string" | "boolean" | "strings";

// 渡すキーと、その値の型。順番は、書き出す順でもある。ここにないキーは、渡さない。
// `hooks`、`mcpServers`、`permissionMode`、`model`、`context`、`agent` などは、ホストでコマンドやサーバーを動かせるか、
// ファクトリーが決める設定を変えるので、入れない。
const ALLOWED_KEYS: Readonly<
  Record<PartKind, readonly (readonly [string, ValueType])[]>
> = {
  skill: [
    ["name", "string"],
    ["description", "string"],
    ["argument-hint", "string"],
    ["disable-model-invocation", "boolean"],
    ["user-invocable", "boolean"],
  ],
  agent: [
    ["name", "string"],
    ["description", "string"],
    ["tools", "strings"],
  ],
};

// 捨てたキーの名前を、理由の文に書くときの、数と1つの長さの上限。
const MAX_NOTED_KEYS = 10;
const MAX_NOTED_KEY_LENGTH = 40;

/** `normaliseFrontmatter` の答え。 */
export type Normalised =
  | {
      readonly ok: true;
      /** 作り直した、ファイルの全体。frontmatter は、ファクトリーが書いたものだけである。 */
      readonly text: string;
      /** 渡さずに捨てたキーの名前。なければ空。 */
      readonly dropped: readonly string[];
    }
  | {
      /** 部品を渡さない理由。`ignored because ` の後ろに続く、短い英語。 */
      readonly ok: false;
      readonly reason: string;
    };

// 印字できる ASCII(空白から `~`)だけを、そのまま残す。ほかは、すべて `\uXXXX` にする。
// 行と段落の区切り(U+2028、U+2029)、NBSP、BOM、制御文字も、生のまま出さない。
function asciiLiteral(value: string): string {
  let literal = "";
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code === 0x22) literal += '\\"';
    else if (code === 0x5c) literal += "\\\\";
    else if (code >= 0x20 && code <= 0x7e) literal += value[index];
    else literal += `\\u${code.toString(16).padStart(4, "0")}`;
  }
  return `"${literal}"`;
}

/**
 * 先頭の BOM を1つ外し、改行を `\\n` にそろえる。
 *
 * @param content ファイルの中身。
 */
export function foldText(content: string): string {
  return content.replace(/^\ufeff/, "").replaceAll(/\r\n?/g, "\n");
}

// 開く区切りの行。閉じる行と同じく、`---` の後ろの空白と tab を許す。Claude Code も許すので、許さないと、あるものを見落とす。
const OPENING_LINE = /^---[ \t]*\n/;

// 閉じる区切りの行。`---` と、同じ行の空白と tab だけ。
const CLOSING_LINE = /^---[ \t]*$/m;

type Split =
  | { readonly ok: true; readonly block: string | null; readonly body: string }
  | { readonly ok: false; readonly reason: string };

/**
 * Markdown を、frontmatter と本文に分ける。
 *
 * @param text `foldText` を通した中身。
 * @returns 区切りの行を除いた frontmatter と、本文。`---` の行で始まらなければ、frontmatter は null で、全体が本文。閉じていなければ、その理由。
 */
export function splitFrontmatter(text: string): Split {
  const opening = OPENING_LINE.exec(text);
  if (opening === null) return { ok: true, block: null, body: text };
  const rest = text.slice(opening[0].length);
  const closing = CLOSING_LINE.exec(rest);
  if (closing === null) {
    return { ok: false, reason: "its frontmatter is not closed" };
  }
  const afterClosing = rest.slice(closing.index + closing[0].length);
  return {
    ok: true,
    block: rest.slice(0, closing.index),
    // 閉じる区切りの行の、行末の改行を1つ外す。
    body: afterClosing.replace(/^\n/, ""),
  };
}

// 読んだ frontmatter が、ふつうの表(並びでも、文字列でも、空でもない)か。
function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// 値を、書き出す YAML の右辺にする。型が合わなければ undefined。
function literalOf(type: ValueType, value: unknown): string | undefined {
  if (type === "boolean")
    return typeof value === "boolean" ? String(value) : undefined;
  if (typeof value === "string") return asciiLiteral(value);
  if (
    type === "strings" &&
    Array.isArray(value) &&
    value.every((item): item is string => typeof item === "string")
  ) {
    return `[${value.map(asciiLiteral).join(", ")}]`;
  }
  return undefined;
}

/**
 * 信頼しない skill かサブエージェントの Markdown を、ファクトリーが書く frontmatter で作り直す。
 *
 * エージェントが読むファイルの frontmatter は、リポジトリのバイトをそのまま使わない。
 * `hooks` や `mcpServers` などのキーは、道具の呼び出しの外で、ホストのコマンドやサーバーを動かせる。
 * 読み手ごとに違う frontmatter の見つけ方と、YAML の読み方の差を、検出では塞ぎきれないため、渡すキーだけを選んで書き直す。
 * - frontmatter は、先頭の `---` の行から、次の `---` の行まで。どちらの行も、後ろの空白と tab は許す。なければ、全体が本文
 * - frontmatter は、閉じていて、YAML として読めて、表で、長さの上限(`MAX_FRONTMATTER_LENGTH`)以下でなければ、部品を渡さない
 * - 渡すキーは、`ALLOWED_KEYS` だけ。型が違えば、部品を渡さない。ほかのキーは、捨てて、名前を返す
 * - 書き出す値は、`\uXXXX` で、ASCII の印字できる文字だけにした、二重引用符の文字列。値に `---` が入るなら、部品を渡さない
 * - 名前は、いつも書く。frontmatter が空にならないので、本文が frontmatter に見える読み方も、なくなる
 * キーは、自分のプロパティだけを、決めた名前で読む。`__proto__` などは、読まない。
 *
 * @param kind 部品の種類。渡すキーが変わる。
 * @param content リポジトリのファイルの中身。
 * @param fallbackName `name` がないときに書く名前。skill のフォルダの名前か、サブエージェントのファイルの名前。
 * @returns 作り直したファイルの全体と、捨てたキー。渡せなければ、その理由。
 */
export function normaliseFrontmatter(
  kind: PartKind,
  content: string,
  fallbackName: string,
): Normalised {
  const parts = splitFrontmatter(foldText(content));
  if (!parts.ok) return parts;
  let mapping: Record<string, unknown> = {};
  if (parts.block !== null) {
    if (parts.block.length > MAX_FRONTMATTER_LENGTH) {
      return {
        ok: false,
        reason: `its frontmatter is longer than ${MAX_FRONTMATTER_LENGTH} characters`,
      };
    }
    let parsed: unknown;
    try {
      parsed = Bun.YAML.parse(parts.block);
    } catch {
      return { ok: false, reason: "its frontmatter is not valid YAML" };
    }
    if (!isMapping(parsed)) {
      return { ok: false, reason: "its frontmatter is not a mapping" };
    }
    mapping = parsed;
  }
  const lines: string[] = [];
  for (const [key, type] of ALLOWED_KEYS[kind]) {
    const value = Object.hasOwn(mapping, key) ? mapping[key] : undefined;
    if (value === undefined && key === "name") {
      lines.push(`name: ${asciiLiteral(fallbackName)}`);
    } else if (value !== undefined) {
      const literal = literalOf(type, value);
      if (literal === undefined) {
        return {
          ok: false,
          reason: `its frontmatter key ${key} has the wrong type`,
        };
      }
      lines.push(`${key}: ${literal}`);
    }
  }
  if (lines.some((line) => line.includes("---"))) {
    return {
      ok: false,
      reason: "its frontmatter has a value that contains ---",
    };
  }
  const allowed = new Set(ALLOWED_KEYS[kind].map(([key]) => key));
  return {
    ok: true,
    text: `---\n${lines.join("\n")}\n---\n${parts.body}`,
    dropped: Object.keys(mapping).filter((key) => !allowed.has(key)),
  };
}

/**
 * 捨てたキーの名前を、実行の記録に書く、短い英語の文の後ろに続ける形にする。
 *
 * 名前はリポジトリが決めるので、ASCII の印字できる文字だけにして、数と長さを切る。
 *
 * @param keys 捨てたキーの名前。
 * @returns 名前を `, ` でつないだもの。
 */
export function describeDroppedKeys(keys: readonly string[]): string {
  const shown = keys.slice(0, MAX_NOTED_KEYS).map((key) => {
    const text = asciiLiteral(key.slice(0, MAX_NOTED_KEY_LENGTH)).slice(1, -1);
    return key.length > MAX_NOTED_KEY_LENGTH ? `${text}...` : text;
  });
  const more = keys.length - shown.length;
  return more > 0 ? `${shown.join(", ")}, and ${more} more` : shown.join(", ");
}
