import { z } from "zod";

import type { PackageRegistry } from "@/server/application/ports/package-registry";
import {
  isRegistryPackageName,
  type PackageLookup,
  type PackageLookupFailure,
} from "@/server/domain/added-dependencies";

/** npm の公開のレジストリ。 */
export const NPM_REGISTRY_URL = "https://registry.npmjs.org";

/** レジストリの答えを読む大きさの上限(バイト)。大きなパッケージの全版の記録は、数 MB になりうる。 */
export const MAX_PACKUMENT_BYTES = 32 * 1024 * 1024;

// 識別のための名前以外は、要求の見出しに載せない。
const USER_AGENT = "afk-factory";

/** HTTP を送る関数。本物は `fetch`、テストでは偽物を渡す。 */
export type RegistryTransport = (
  input: string,
  init: RequestInit,
) => Promise<Response>;

type Options = {
  /** 1回の問い合わせを待つ時間の上限(ミリ秒)。答えの本文を読み終えるまでを含む。 */
  readonly timeoutMs: number;
  /** レジストリの URL。既定は npm の公開のレジストリ。 */
  readonly baseUrl?: string;
  /** 答えを読む大きさの上限(バイト)。 */
  readonly maxBytes?: number;
  /** HTTP を送る関数。既定は `fetch`。 */
  readonly transport?: RegistryTransport;
};

// 使う欄だけを検証する。`time` の値は、版の時刻の文字列のほかに、取り下げの情報の入れ物が混じる。
const Packument = z.object({
  time: z.record(z.string(), z.unknown()),
  versions: z.record(z.string(), z.unknown()).optional(),
  "dist-tags": z.record(z.string(), z.string()).optional(),
});

// 範囲の読み方。空白で区切った語を、1語ずつ、前から1回だけ見る。
// 1つの正規表現に空白の読み方を重ねると、読めない範囲で指数的に遅くなる(ReDoS)ので、正規表現は、空白を含まない語だけに当てる。
const VERSION_PART =
  "(?:\\d+|[xX*])(?:\\.(?:\\d+|[xX*])){0,2}(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?";
// 演算子なしの版の語。
const BARE_VERSION = new RegExp(`^v?${VERSION_PART}$`);
// 演算子のついた版の語。
const OPERATOR_VERSION = new RegExp(`^(?:[<>]=?|=|\\^|~>?)v?${VERSION_PART}$`);
// 版と離れた演算子の語。
const LONE_OPERATOR = /^(?:[<>]=?|=|\^|~>?)$/;

// 範囲として確かめる文字数の上限。リポジトリが書いた値なので、長い文を渡さない。
const MAX_RANGE_LENGTH = 200;

// 空白で区切った語の並びが、比較子の並びか。ハイフンの範囲(`1.2.3 - 2.3.4`)と、版から離れた演算子(`>= 1.2.3`)を含む。
function isComparatorSet(tokens: readonly string[]): boolean {
  const rest = [...tokens];
  for (let token = rest.shift(); token !== undefined; token = rest.shift()) {
    if (BARE_VERSION.test(token)) {
      // ハイフンの範囲は、演算子のない版2つを結ぶ。
      if (rest[0] === "-") {
        rest.shift();
        if (!BARE_VERSION.test(rest.shift() ?? "")) return false;
      }
    } else if (!OPERATOR_VERSION.test(token)) {
      // 版から離れた演算子は、次の語の版につく。
      if (
        !LONE_OPERATOR.test(token) ||
        !BARE_VERSION.test(rest.shift() ?? "")
      ) {
        return false;
      }
    }
  }
  return tokens.length > 0;
}

// `Bun.semver.satisfies` は、範囲として読めない文(`latest` や `foo`)をすべての版に合うと答える。先に形を確かめて、読めない範囲は、どの版にも合わないものとして扱う。
function isSemverRange(range: string): boolean {
  return (
    range.length <= MAX_RANGE_LENGTH &&
    range
      .split("||")
      .every((set) => isComparatorSet(set.split(/\s+/).filter((t) => t !== "")))
  );
}

// 版として読める文字列。`Bun.semver` は、読めない版を渡すと、投げるか、すべてに合うと答えることがあるので、先に形を確かめる。
const VERSION_PATTERN =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

// 時刻の文字列を日時にする。読めなければ undefined。
function toDate(value: unknown): Date | undefined {
  if (typeof value !== "string") return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

type Matching = { readonly version: string; readonly publishedAt: Date };

// 宣言した範囲に合う、いちばん新しい版。dist-tag の名前なら、その版。時刻のない版は選ばない。
function matchingVersion(
  range: string,
  versions: readonly string[],
  tags: Readonly<Record<string, string>>,
  time: Readonly<Record<string, unknown>>,
): Matching | undefined {
  // 継承したプロパティ(`constructor` など)を、dist-tag と取り違えない。
  const tagged = Object.hasOwn(tags, range) ? tags[range] : undefined;
  const candidates = (
    tagged !== undefined
      ? [tagged]
      : isSemverRange(range)
        ? versions.filter(
            (version) =>
              VERSION_PATTERN.test(version) &&
              Bun.semver.satisfies(version, range),
          )
        : []
  ).filter((version) => VERSION_PATTERN.test(version));
  let best: Matching | undefined;
  for (const version of candidates) {
    const publishedAt = toDate(time[version]);
    if (publishedAt === undefined) continue;
    if (best === undefined || Bun.semver.order(version, best.version) > 0) {
      best = { version, publishedAt };
    }
  }
  return best;
}

// 答えの本文を、上限まで読む。上限を超えるときは、読むのをやめる。
async function readBody(
  response: Response,
  maxBytes: number,
): Promise<{ readonly text: string } | { readonly tooLarge: true }> {
  const declared = Number(response.headers.get("content-length"));
  if (declared > maxBytes) {
    await response.body?.cancel();
    return { tooLarge: true };
  }
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  while (reader !== undefined) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return { tooLarge: true };
    }
    text += decoder.decode(value, { stream: true });
  }
  return { text: text + decoder.decode() };
}

// 本文から、パッケージの記録を読んで、結果にする。
function toLookup(text: string, range: string): PackageLookup {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { kind: "unknown", reason: "unreadable" };
  }
  const parsed = Packument.safeParse(json);
  const firstPublishedAt = parsed.success
    ? toDate(parsed.data.time.created)
    : undefined;
  if (!parsed.success || firstPublishedAt === undefined) {
    return { kind: "unknown", reason: "unreadable" };
  }
  const match = matchingVersion(
    range,
    Object.keys(parsed.data.versions ?? {}),
    parsed.data["dist-tags"] ?? {},
    parsed.data.time,
  );
  return {
    kind: "found",
    firstPublishedAt,
    ...(match === undefined ? {} : { matchingVersion: match }),
  };
}

// 失敗の理由。`AbortSignal.timeout` が止めたときだけ、時間切れとする。
function failureOf(error: unknown): PackageLookupFailure {
  return error instanceof DOMException && error.name === "TimeoutError"
    ? "timeout"
    : "network";
}

/**
 * npm のレジストリを引く `PackageRegistry` を作る。
 *
 * `GET <レジストリ>/<名前>` で、パッケージの全版の記録を読み、公開の時刻だけを使う。
 * スコープつきの名前は、`/` を `%2F` にして送る。
 * リダイレクトには従わない。別の宛先に問い合わせを送らないため。
 * 見出しは、`accept` と `user-agent` だけを送る。資格情報は送らず、リポジトリの `.npmrc` も読まない。
 * 404 は `missing`、200 の本文を読めたら `found`、それ以外はすべて `unknown` にする。投げない。
 *
 * 1回の問い合わせは、`timeoutMs` と、呼ぶ側が渡す合図の、早いほうで打ち切る。
 *
 * @param options 待つ時間の上限など。
 * @returns レジストリを引く関数。
 */
export function createNpmRegistry(options: Options): PackageRegistry {
  const base = (options.baseUrl ?? NPM_REGISTRY_URL).replace(/\/+$/, "");
  const maxBytes = options.maxBytes ?? MAX_PACKUMENT_BYTES;
  const transport: RegistryTransport =
    options.transport ?? ((input, init) => fetch(input, init));
  return {
    async lookup(name, range, signal) {
      // URL に載せる前に、名前の形を、この層でも確かめる。呼ぶ側の確かめに頼らない。
      if (!isRegistryPackageName(name)) {
        return { kind: "unknown", reason: "invalid_name" };
      }
      try {
        const response = await transport(
          `${base}/${name.replace("/", "%2F")}`,
          {
            headers: { accept: "application/json", "user-agent": USER_AGENT },
            redirect: "error",
            signal: AbortSignal.any([
              signal,
              AbortSignal.timeout(options.timeoutMs),
            ]),
          },
        );
        if (response.status === 404) {
          await response.body?.cancel();
          return { kind: "missing" };
        }
        if (response.status !== 200) {
          await response.body?.cancel();
          return { kind: "unknown", reason: "status" };
        }
        const body = await readBody(response, maxBytes);
        return "tooLarge" in body
          ? { kind: "unknown", reason: "too_large" }
          : toLookup(body.text, range);
      } catch (error) {
        return { kind: "unknown", reason: failureOf(error) };
      }
    },
  };
}
