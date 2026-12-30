import { APP_NAME } from "@/shared/app-name";

/** サーバーを動かすサービスのラベル。plist のファイル名と、launchd での名前になる。 */
export const SERVICE_LABEL = `${APP_NAME}.server`;

/** 更新を裏で動かす job のラベル。plist のファイル名ではなく、launchd での名前になる。 */
export const UPDATE_JOB_LABEL = `${APP_NAME}.update`;

/** plist に書くサービスの定義。 */
export type PlistSpec = {
  readonly label: string;
  /** 実行ファイルの絶対パスと、その引数。シェルは挟まず、シグナルが直に届くようにする。 */
  readonly programArguments: readonly string[];
  readonly workingDirectory: string;
  readonly environment: Readonly<Record<string, string>>;
  /** 標準出力と標準エラーを書くファイル。 */
  readonly logPath: string;
  /**
   * 1回動かして終わる job か。
   * 終わっても起こし直さないので、`KeepAlive` と `ThrottleInterval` を書かない。
   */
  readonly oneShot?: boolean;
};

/** plist から読み戻した、インストール済みのサービスの定義。 */
export type InstalledPlist = Omit<PlistSpec, "oneShot">;

/** plist の値。この形のほか(日付やデータ)は、読まない。 */
type PlistValue =
  | string
  | number
  | boolean
  | readonly PlistValue[]
  | ReadonlyMap<string, PlistValue>;

// 合図(SIGTERM)から強制終了(SIGKILL)までの秒数。既定の20秒ほどでは、戻す道(外す待ち70秒、起動の待ち120秒など)が切れるので、5分にする。0 は無限で使わない。
const JOB_EXIT_TIMEOUT_SECONDS = 300;

// XML 1.0 で書けない文字。制御文字(タブ、改行、復帰を除く)と、U+FFFE、U+FFFF、対のないサロゲートである。
// `u` フラグを付けると、サロゲートの対は1つの文字として読まれ、対のないものだけが、書けない側に当たる。
const NOT_XML_CHAR = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;

/**
 * XML の文字として書ける文字だけでできているか。
 *
 * パスや環境変数に、書けない文字(制御文字など)が混ざると、launchd が plist を読めない。
 *
 * @param text 調べる文字列。
 */
export function isXmlText(text: string): boolean {
  return !NOT_XML_CHAR.test(text);
}

/**
 * XML の本文に書ける形にする。
 *
 * 非 ASCII の文字は、UTF-8 のまま残す。
 *
 * @param text 書く文字列。
 * @returns 5つの記号を実体参照に直した文字列。
 * @throws {RangeError} XML に書けない文字を含むとき。
 */
export function escapeXml(text: string): string {
  if (!isXmlText(text)) {
    throw new RangeError("The text has a character that XML cannot carry.");
  }
  // `&` を先に直す。後に直すと、ほかの実体参照の `&` を、二重に直してしまう。
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function stringElement(text: string, indent: string): string {
  return `${indent}<string>${escapeXml(text)}</string>`;
}

function keyElement(name: string, indent: string): string {
  return `${indent}<key>${escapeXml(name)}</key>`;
}

// 環境変数の名前は、重ならないので、等しい場合は考えない。
function byName(a: readonly [string, string], b: readonly [string, string]) {
  return a[0] < b[0] ? -1 : 1;
}

/**
 * launchd のサービスの定義(plist)を書く。
 *
 * - `RunAtLoad` と `KeepAlive` で、ログインのときに起動し、落ちたら起こし直す
 * - `ThrottleInterval` で、起こし直しを30秒に1回までにする。起動に失敗し続けても、速く回り続けない
 * - `oneShot` の job は、`RunAtLoad` だけを書く。登録した直後に1回動き、終わったら、そのままにする
 * - `oneShot` の job は、`ExitTimeOut` を長くする。合図を受けてから、元に戻す道が終わるまで、強制終了しない
 * - `ProcessType` は `Interactive` にする。既定の `Standard` だと、launchd がバックグラウンドの扱いで、CPU と IO を絞ることがある。エージェントを絞らないため
 * - 標準出力と標準エラーは、同じファイルに書く。launchd はログを回さない
 *
 * @param spec サービスの定義。
 * @returns plist の文字列。末尾に改行がある。
 * @throws {RangeError} XML に書けない文字を含むとき。
 */
export function renderPlist(spec: PlistSpec): string {
  const lines = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`,
    `<plist version="1.0">`,
    `<dict>`,
    keyElement("Label", "  "),
    stringElement(spec.label, "  "),
    keyElement("ProgramArguments", "  "),
    `  <array>`,
    ...spec.programArguments.map((argument) => stringElement(argument, "    ")),
    `  </array>`,
    keyElement("WorkingDirectory", "  "),
    stringElement(spec.workingDirectory, "  "),
    keyElement("EnvironmentVariables", "  "),
    `  <dict>`,
    ...Object.entries(spec.environment)
      .toSorted(byName)
      .flatMap(([name, value]) => [
        keyElement(name, "    "),
        stringElement(value, "    "),
      ]),
    `  </dict>`,
    keyElement("RunAtLoad", "  "),
    `  <true/>`,
    ...(spec.oneShot === true
      ? []
      : [
          keyElement("KeepAlive", "  "),
          `  <true/>`,
          keyElement("ThrottleInterval", "  "),
          `  <integer>30</integer>`,
        ]),
    keyElement("ProcessType", "  "),
    stringElement("Interactive", "  "),
    ...(spec.oneShot === true
      ? [
          keyElement("ExitTimeOut", "  "),
          `  <integer>${JOB_EXIT_TIMEOUT_SECONDS}</integer>`,
        ]
      : []),
    keyElement("StandardOutPath", "  "),
    stringElement(spec.logPath, "  "),
    keyElement("StandardErrorPath", "  "),
    stringElement(spec.logPath, "  "),
    `</dict>`,
    `</plist>`,
  ];
  return `${lines.join("\n")}\n`;
}

// 見出し(`<?xml ?>`、`<!DOCTYPE>`)とコメントは、読み飛ばす。CDATA は、本文として読む。
const TOKEN =
  /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<![^>]*>|<[^>]+>|[^<]+/g;

// 本文を持つ要素の開始。この直後の空白は、値の一部である。
const TEXT_TAGS: ReadonlySet<string> = new Set([
  "<string>",
  "<key>",
  "<integer>",
  "<real>",
]);

// 手で書き直された plist を読めるよう、タグの中の空白と、`<plist>` の属性は、無視する。
function normalizeTag(token: string): string {
  const closing = /^<\/([A-Za-z]+)\s*>$/.exec(token);
  if (closing !== null) return `</${closing[1]}>`;
  if (/^<plist(?:\s[^>]*)?>$/.test(token)) return "<plist>";
  const simple = /^<([A-Za-z]+)\s*(\/?)>$/.exec(token);
  return simple === null ? token : `<${simple[1]}${simple[2]}>`;
}

function tokensOf(text: string): string[] {
  const tokens: string[] = [];
  // 本文は、続く断片(CDATA を含む)を、1つにつなぐ。
  const pushText = (piece: string) => {
    if (piece === "") return;
    const last = tokens.at(-1);
    if (last !== undefined && !last.startsWith("<")) {
      tokens[tokens.length - 1] = `${last}${piece}`;
    } else {
      tokens.push(piece);
    }
  };
  for (const [token] of text.matchAll(TOKEN)) {
    if (token.startsWith("<![CDATA[")) {
      pushText(
        token
          .slice("<![CDATA[".length, -"]]>".length)
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;"),
      );
    } else if (token.startsWith("<!") || token.startsWith("<?")) {
      continue;
    } else if (token.startsWith("<")) {
      tokens.push(normalizeTag(token));
    } else {
      pushText(token);
    }
  }
  // 構造の間の空白は捨てる。本文を持つ要素の中の空白は、値なので残す。
  return tokens.filter(
    (token, index) =>
      token.startsWith("<") ||
      token.trim() !== "" ||
      TEXT_TAGS.has(tokens[index - 1] ?? ""),
  );
}

// 文字参照(`&#60;`、`&#x3C;`)を、文字にする。XML に書けない文字は、読めないものとして、undefined にする。
function codePointOf(digits: string, radix: number): string | undefined {
  const codePoint = Number.parseInt(digits, radix);
  if (codePoint > 0x10ffff) return undefined;
  const char = String.fromCodePoint(codePoint);
  return isXmlText(char) ? char : undefined;
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

// 実体参照は、名前の5つと、数の文字参照を読む。ほかは、読めないものとして断る。
// 1回の置き換えで読むので、`&amp;lt;` は `&lt;` になる(`<` にはならない)。
function unescapeXml(text: string): string | undefined {
  let valid = true;
  const result = text.replaceAll(
    /&([a-z]+|#[0-9]+|#x[0-9a-fA-F]+);/g,
    (reference, body: string) => {
      let char: string | undefined;
      if (body.startsWith("#x")) char = codePointOf(body.slice(2), 16);
      else if (body.startsWith("#")) char = codePointOf(body.slice(1), 10);
      else char = ENTITIES[body];
      if (char === undefined) valid = false;
      return char ?? reference;
    },
  );
  // 読み終えた後に、`&` が残るのは、参照の形でない `&` があるとき。
  return valid && !/&(?!(?:[a-z]+|#[0-9]+|#x[0-9a-fA-F]+);)/.test(text)
    ? result
    : undefined;
}

// 読み終えた値と、次に読む位置。
type Read = { readonly value: PlistValue; readonly next: number } | undefined;

// 本文だけの要素(`<string>`、`<key>`、`<integer>`、`<real>`)を読む。`<name/>` は空の本文である。
function readText(
  tokens: readonly string[],
  at: number,
  name: string,
): { readonly text: string; readonly next: number } | undefined {
  const open = tokens[at];
  if (open === `<${name}/>`) return { text: "", next: at + 1 };
  if (open !== `<${name}>`) return undefined;
  const body = tokens[at + 1];
  if (body === `</${name}>`) return { text: "", next: at + 2 };
  if (body === undefined || body.startsWith("<")) return undefined;
  if (tokens[at + 2] !== `</${name}>`) return undefined;
  const text = unescapeXml(body);
  return text === undefined ? undefined : { text, next: at + 3 };
}

function readNumber(
  tokens: readonly string[],
  at: number,
  name: "integer" | "real",
): Read {
  const read = readText(tokens, at, name);
  const text = read?.text.trim() ?? "";
  if (read === undefined || text === "" || !Number.isFinite(Number(text))) {
    return undefined;
  }
  return { value: Number(text), next: read.next };
}

function readArray(tokens: readonly string[], at: number): Read {
  if (tokens[at] === "<array/>") return { value: [], next: at + 1 };
  const items: PlistValue[] = [];
  let position = at + 1;
  while (tokens[position] !== "</array>") {
    const item = readValue(tokens, position);
    if (item === undefined) return undefined;
    items.push(item.value);
    position = item.next;
  }
  return { value: items, next: position + 1 };
}

function readDict(tokens: readonly string[], at: number): Read {
  if (tokens[at] === "<dict/>") return { value: new Map(), next: at + 1 };
  const entries = new Map<string, PlistValue>();
  let position = at + 1;
  while (tokens[position] !== "</dict>") {
    const key = readText(tokens, position, "key");
    if (key === undefined) return undefined;
    const item = readValue(tokens, key.next);
    if (item === undefined) return undefined;
    entries.set(key.text, item.value);
    position = item.next;
  }
  return { value: entries, next: position + 1 };
}

function readValue(tokens: readonly string[], at: number): Read {
  switch (tokens[at]) {
    case "<true/>":
      return { value: true, next: at + 1 };
    case "<false/>":
      return { value: false, next: at + 1 };
    case "<dict>":
    case "<dict/>":
      return readDict(tokens, at);
    case "<array>":
    case "<array/>":
      return readArray(tokens, at);
    case "<integer>":
    case "<integer/>":
      return readNumber(tokens, at, "integer");
    case "<real>":
    case "<real/>":
      return readNumber(tokens, at, "real");
    default: {
      const read = readText(tokens, at, "string");
      return read === undefined
        ? undefined
        : { value: read.text, next: read.next };
    }
  }
}

/**
 * plist の XML を読む。文字列、数、真偽、配列、辞書だけを読む。
 *
 * `renderPlist` が書く形と、`plutil` が書き直した形を読むための、小さな読み手である。
 * 読めない形は、例外にせず undefined にする。
 *
 * @param text plist の文字列。
 * @returns 一番上の値。辞書は `Map`。読めなければ undefined。
 */
export function parsePlist(text: string): PlistValue | undefined {
  const tokens = tokensOf(text);
  if (tokens[0] !== "<plist>") return undefined;
  const top = readValue(tokens, 1);
  if (top === undefined || tokens[top.next] !== "</plist>") return undefined;
  return top.next + 1 === tokens.length ? top.value : undefined;
}

function stringIn(map: ReadonlyMap<string, PlistValue>, key: string) {
  const value = map.get(key);
  return typeof value === "string" ? value : undefined;
}

function stringsIn(value: PlistValue | undefined): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const strings = value.filter((item) => typeof item === "string");
  return strings.length === value.length ? strings : undefined;
}

function environmentIn(value: PlistValue | undefined) {
  if (!(value instanceof Map)) return undefined;
  const environment: Record<string, string> = {};
  for (const [name, item] of value) {
    if (typeof item !== "string") return undefined;
    environment[name] = item;
  }
  return environment;
}

/**
 * インストール済みの plist から、サービスの定義を読み戻す。
 *
 * @param text plist の文字列。
 * @returns 定義。必要な項目が足りないか、型が違えば undefined。
 */
export function readInstalled(text: string): InstalledPlist | undefined {
  const top = parsePlist(text);
  if (!(top instanceof Map)) return undefined;
  const label = stringIn(top, "Label");
  const programArguments = stringsIn(top.get("ProgramArguments"));
  const workingDirectory = stringIn(top, "WorkingDirectory");
  const environment = environmentIn(top.get("EnvironmentVariables"));
  const logPath = stringIn(top, "StandardOutPath");
  if (
    label === undefined ||
    programArguments === undefined ||
    workingDirectory === undefined ||
    environment === undefined ||
    logPath === undefined
  ) {
    return undefined;
  }
  return { label, programArguments, workingDirectory, environment, logPath };
}
