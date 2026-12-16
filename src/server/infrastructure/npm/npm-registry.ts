import { z } from "zod";

import type { PackageRegistry } from "@/server/application/ports/package-registry";
import type {
  PackageLookup,
  PackageLookupFailure,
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

// 範囲の1つの比較子。`^1.2.3`、`>=1`、`1.x`、`*` など。
const COMPARATOR =
  "(?:[<>]=?|=|\\^|~>?)?\\s*v?(?:\\d+|[xX*])(?:\\.(?:\\d+|[xX*])){0,2}(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?";
const COMPARATOR_SET = `\\s*${COMPARATOR}(?:\\s+(?:-\\s+)?${COMPARATOR})*\\s*`;
const RANGE_PATTERN = new RegExp(
  `^${COMPARATOR_SET}(?:\\|\\|${COMPARATOR_SET})*$`,
);

// 範囲として確かめる文字数の上限。リポジトリが書いた値なので、正規表現に長い文を渡さない。
const MAX_RANGE_LENGTH = 200;

// `Bun.semver.satisfies` は、範囲として読めない文(`latest` や `foo`)をすべての版に合うと答える。先に形を確かめて、読めない範囲は、どの版にも合わないものとして扱う。
function isSemverRange(range: string): boolean {
  return range.length <= MAX_RANGE_LENGTH && RANGE_PATTERN.test(range);
}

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
  const candidates =
    tagged !== undefined
      ? [tagged]
      : isSemverRange(range)
        ? versions.filter((version) => Bun.semver.satisfies(version, range))
        : [];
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
 * @param options 待つ時間の上限など。
 * @returns レジストリを引く関数。
 */
export function createNpmRegistry(options: Options): PackageRegistry {
  const base = (options.baseUrl ?? NPM_REGISTRY_URL).replace(/\/+$/, "");
  const maxBytes = options.maxBytes ?? MAX_PACKUMENT_BYTES;
  const transport: RegistryTransport =
    options.transport ?? ((input, init) => fetch(input, init));
  return {
    async lookup(name, range) {
      try {
        const response = await transport(
          `${base}/${name.replace("/", "%2F")}`,
          {
            headers: { accept: "application/json", "user-agent": USER_AGENT },
            redirect: "error",
            signal: AbortSignal.timeout(options.timeoutMs),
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
