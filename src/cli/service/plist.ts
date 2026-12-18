/** サーバーを動かすサービスのラベル。plist のファイル名と、launchd での名前になる。 */
export const SERVICE_LABEL = "afk-factory.server";

/** plist に書くサービスの定義。 */
export type PlistSpec = {
  readonly label: string;
  /** 実行ファイルの絶対パスと、その引数。シェルは挟まず、シグナルが直に届くようにする。 */
  readonly programArguments: readonly string[];
  readonly workingDirectory: string;
  readonly environment: Readonly<Record<string, string>>;
  /** 標準出力と標準エラーを書くファイル。 */
  readonly logPath: string;
};

/** plist から読み戻した、インストール済みのサービスの定義。 */
export type InstalledPlist = PlistSpec;

/** plist の値。この形のほか(日付やデータ)は、読まない。 */
type PlistValue =
  | string
  | number
  | boolean
  | readonly PlistValue[]
  | ReadonlyMap<string, PlistValue>;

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
    keyElement("KeepAlive", "  "),
    `  <true/>`,
    keyElement("ThrottleInterval", "  "),
    `  <integer>30</integer>`,
    keyElement("ProcessType", "  "),
    stringElement("Interactive", "  "),
    keyElement("StandardOutPath", "  "),
    stringElement(spec.logPath, "  "),
    keyElement("StandardErrorPath", "  "),
    stringElement(spec.logPath, "  "),
    `</dict>`,
    `</plist>`,
  ];
  return `${lines.join("\n")}\n`;
}

// 見出し(`<?xml ?>`、`<!DOCTYPE>`)とコメントは、読み飛ばす。
const TOKEN = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<![^>]*>|<[^>]+>|[^<]+/g;

function tokensOf(text: string): string[] {
  return Array.from(text.matchAll(TOKEN), (match) => match[0]).filter(
    (token) =>
      !token.startsWith("<!") && !token.startsWith("<?") && token.trim() !== "",
  );
}

// 実体参照は、`renderPlist` が書く5つだけを読む。ほかは、読めないものとして断る。
function unescapeXml(text: string): string | undefined {
  if (/&(?!(?:amp|lt|gt|quot|apos);)/.test(text)) return undefined;
  // `&amp;` を最後に戻す。先に戻すと、`&amp;lt;` を `<` にしてしまう。
  return text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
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
  if (tokens[0] !== `<plist version="1.0">`) return undefined;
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
