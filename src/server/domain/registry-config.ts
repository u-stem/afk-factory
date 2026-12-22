/**
 * リポジトリの設定が、パッケージを引くレジストリについて、決めている事実。
 *
 * 足した依存の名前を、公開のレジストリに送ってよいかを決めるための事実だけを持つ。
 * 認証の情報(トークン、パスワード)は、読まず、持たない。
 */
export type RegistryFacts = {
  /** 既定のレジストリが、公開のレジストリ(`registry.npmjs.org`)ではない。 */
  readonly defaultOther: boolean;
  /** 公開のレジストリではないレジストリを指す、スコープの名前。小文字で、`@` は付けない。 */
  readonly otherScopes: readonly string[];
};

/** 設定がない(公開のレジストリを使う)事実。 */
export const NO_REGISTRY_FACTS: RegistryFacts = {
  defaultOther: false,
  otherScopes: [],
};

/**
 * 設定のファイルを読んだ結果。
 *
 * `unreadable` は、設定のファイルがあるのに、読めないか、形が分からなかったこと。
 */
export type RegistryRules =
  { readonly kind: "unreadable" } | ({ readonly kind: "read" } & RegistryFacts);

/** 名前を公開のレジストリに送ってよいかの判断。 */
export type RegistryDecision = "send" | "other_registry" | "config_unreadable";

const PUBLIC_REGISTRY = "https://registry.npmjs.org";

// 公開のレジストリの URL か。大文字と小文字、前後の空白と引用符、末尾の `/` は、区別しない。
// ほかのホスト、`http`、パスつき、環境変数(`${...}`)、空は、公開ではないものとして扱う。確かめられないものを、送らないため。
function isPublicRegistry(url: string): boolean {
  const bare = url
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2")
    .trim()
    .toLowerCase()
    .replace(/\/+$/, "");
  return bare === PUBLIC_REGISTRY;
}

// スコープの名前を、比べる形にする。`@` を除き、小文字にする。
function normalizeScope(scope: string): string {
  return scope.replace(/^@/, "").toLowerCase();
}

// 前後を同じ引用符で囲んだ文字列から、引用符を外す。
function unquote(text: string): string {
  return text.replace(/^(["'])(.*)\1$/, "$2");
}

/**
 * `.npmrc` の文から、レジストリの事実を読む。
 *
 * 見るのは、`registry=` と `@<スコープ>:registry=` の行である。同じキーは、後の行が勝つ。
 * npm の ini の読み方に合わせる。
 * - 改行は、CR か LF のどちらでもよい
 * - キーは、引用符で囲んでもよい
 * - `registry[]=` と `@<スコープ>:registry[]=` は、同じキーとして読む
 *   - 配列の要素に公開でないものが1つでもあれば、公開でないものとして扱う
 * レジストリの設定に見えるのに、読み方が分からない行(`Registry=` など)は、既定のレジストリが公開でないものとして扱う。確かめられないものを、送らないため。
 * 認証の行(`//host/:_authToken=` など)は、読み捨てる。
 *
 * @param text `.npmrc` の中身。
 */
export function npmrcFacts(text: string): RegistryFacts {
  let defaultUrl: string | undefined;
  let defaultForced = false;
  const scopes = new Map<string, string>();
  const forcedScopes = new Set<string>();
  for (const raw of text.split(/[\r\n]+/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#") || line.startsWith(";")) continue;
    const equals = line.indexOf("=");
    const written = unquote((equals < 0 ? line : line.slice(0, equals)).trim());
    const value = equals < 0 ? "" : line.slice(equals + 1);
    const isArray = written.endsWith("[]");
    const key = isArray ? written.slice(0, -2) : written;
    // ホストごとの認証の行。レジストリの URL は持たない。
    if (key.startsWith("//")) continue;
    const scope = /^@([^:/]+):registry$/.exec(key)?.[1];
    if (key === "registry") {
      defaultUrl = value;
      defaultForced ||= isArray && !isPublicRegistry(value);
    } else if (scope !== undefined) {
      const name = normalizeScope(scope);
      scopes.set(name, value);
      if (isArray && !isPublicRegistry(value)) forcedScopes.add(name);
    } else if (/registry/i.test(key)) {
      defaultForced = true;
    }
  }
  return {
    defaultOther:
      defaultForced ||
      (defaultUrl !== undefined && !isPublicRegistry(defaultUrl)),
    otherScopes: [...scopes]
      .filter(([name, url]) => forcedScopes.has(name) || !isPublicRegistry(url))
      .map(([name]) => name),
  };
}

// 値が、キーを持つ普通のオブジェクトならその項目を、そうでなければ undefined を返す。
function entriesOf(value: unknown): [string, unknown][] | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.entries(value)
    : undefined;
}

// `bunfig.toml` の、レジストリの指定(文字列か、`url` を持つ表)が、公開のレジストリではないか。
// `url` が読めない表は、公開ではないものとして扱う。
function isOtherRegistrySpec(value: unknown): boolean {
  if (typeof value === "string") return !isPublicRegistry(value);
  const url = entriesOf(value)?.find(([key]) => key === "url")?.[1];
  return typeof url !== "string" || !isPublicRegistry(url);
}

/**
 * `bunfig.toml` を読んだ値から、レジストリの事実を読む。
 *
 * 見るのは、`[install]` の `registry` と、`[install.scopes]` だけである。トークンは、読まない。
 *
 * @param parsed TOML を読んだ値。
 * @returns 事実。値の形が分からないときは undefined。
 */
export function bunfigFacts(parsed: unknown): RegistryFacts | undefined {
  const top = entriesOf(parsed);
  if (top === undefined) return undefined;
  const install = top.find(([key]) => key === "install")?.[1];
  if (install === undefined) return NO_REGISTRY_FACTS;
  const fields = entriesOf(install);
  if (fields === undefined) return undefined;
  const registry = fields.find(([key]) => key === "registry")?.[1];
  const scopesValue = fields.find(([key]) => key === "scopes")?.[1];
  const scopes = scopesValue === undefined ? [] : entriesOf(scopesValue);
  if (scopes === undefined) return undefined;
  return {
    defaultOther: registry !== undefined && isOtherRegistrySpec(registry),
    otherScopes: scopes
      .filter(([, spec]) => isOtherRegistrySpec(spec))
      .map(([scope]) => normalizeScope(scope)),
  };
}

/**
 * `.yarnrc.yml` を読んだ値から、レジストリの事実を読む。
 *
 * 見るのは、`npmRegistryServer` と、`npmScopes` のスコープごとの `npmRegistryServer` だけである。トークンは、読まない。
 * `npmRegistryServer` のないスコープは、yarn と同じく、既定のレジストリを使うものとする。
 *
 * @param parsed YAML を読んだ値。中身のないファイルは null。
 * @returns 事実。値の形が分からないときは undefined。
 */
export function yarnrcFacts(parsed: unknown): RegistryFacts | undefined {
  if (parsed === null) return NO_REGISTRY_FACTS;
  const top = entriesOf(parsed);
  if (top === undefined) return undefined;
  const server = top.find(([key]) => key === "npmRegistryServer")?.[1];
  const scopesValue = top.find(([key]) => key === "npmScopes")?.[1];
  const scopes = scopesValue === undefined ? [] : entriesOf(scopesValue);
  if (scopes === undefined) return undefined;
  const otherScopes: string[] = [];
  for (const [scope, value] of scopes) {
    const fields = entriesOf(value);
    if (fields === undefined) return undefined;
    const own = fields.find(([key]) => key === "npmRegistryServer")?.[1];
    if (own !== undefined && isOtherYarnServer(own)) {
      otherScopes.push(normalizeScope(scope));
    }
  }
  return {
    defaultOther: server !== undefined && isOtherYarnServer(server),
    otherScopes,
  };
}

// `.yarnrc.yml` の `npmRegistryServer` の値が、公開のレジストリではないか。文字列でない値は、公開ではないものとして扱う。
function isOtherYarnServer(value: unknown): boolean {
  return typeof value !== "string" || !isPublicRegistry(value);
}

/**
 * 2つの事実を合わせる。どちらかが公開ではないと言うものは、公開ではないとする。
 *
 * @param a 1つめの事実。
 * @param b 2つめの事実。
 */
export function mergeRegistryFacts(
  a: RegistryFacts,
  b: RegistryFacts,
): RegistryFacts {
  return {
    defaultOther: a.defaultOther || b.defaultOther,
    otherScopes: [...new Set([...a.otherScopes, ...b.otherScopes])],
  };
}

/**
 * パッケージの名前を、公開のレジストリに送ってよいか決める。
 *
 * 設定が読めなかったときと、既定のレジストリが公開でないときは、どの名前も送らない。
 * スコープが、公開でないレジストリを指すときは、そのスコープの名前を送らない。
 *
 * @param rules 設定のファイルを読んだ結果。
 * @param name 実在のパッケージの名前。
 */
export function decideRegistry(
  rules: RegistryRules,
  name: string,
): RegistryDecision {
  if (rules.kind === "unreadable") return "config_unreadable";
  if (rules.defaultOther) return "other_registry";
  const scope = /^@([^/]+)\//.exec(name)?.[1];
  return scope !== undefined &&
    rules.otherScopes.includes(normalizeScope(scope))
    ? "other_registry"
    : "send";
}

/**
 * パッケージの名前を、公開のレジストリに送ってよいか、2つの時点の設定から決める。
 *
 * 検証したコミットの設定は、エージェントの変更が書き換えられる。
 * 着手のコミットの設定は、エージェントが変えられない。
 * 送るのは、2つの設定のどちらでも送ってよいときだけである。
 * どちらかが読めないときは、読めなかったものとする。
 * 両方が別のレジストリを指すときは、リポジトリがもとから使っている別のレジストリとする。
 * 片方だけが別のレジストリを指すときは、この変更が設定を変えたものとする。
 *
 * @param head 検証したコミットの設定。
 * @param trusted 着手のコミットの設定。
 * @param name 実在のパッケージの名前。
 */
export function decideRegistryAcross(
  head: RegistryRules,
  trusted: RegistryRules,
  name: string,
): RegistryDecision | "registry_changed" {
  const atHead = decideRegistry(head, name);
  const atTrusted = decideRegistry(trusted, name);
  if (atHead === "config_unreadable" || atTrusted === "config_unreadable") {
    return "config_unreadable";
  }
  return atHead === atTrusted ? atHead : "registry_changed";
}
