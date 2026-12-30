import { z } from "zod";

import type { PackageRegistry } from "@/server/application/ports/package-registry";
import {
  isRegistryPackageName,
  type PackageLookup,
  type PackageLookupFailure,
} from "@/server/domain/added-dependencies";
import { APP_NAME } from "@/server/domain/app-name";
import {
  exportedEntries,
  type PackageManifest,
  type PackageRecord,
} from "@/server/domain/package-record";
import {
  isExactVersion,
  readSemverRange,
  SEMVER_RANGES,
} from "@/server/infrastructure/npm/semver-range";

/** npm の公開のレジストリ。 */
export const NPM_REGISTRY_URL = "https://registry.npmjs.org";

/** レジストリの答えを読む大きさの上限(バイト)。大きなパッケージの全版の記録は、数 MB になりうる。 */
export const MAX_PACKUMENT_BYTES = 32 * 1024 * 1024;

// 識別のための名前以外は、要求の見出しに載せない。
const USER_AGENT = APP_NAME;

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

// 名前と範囲の表。形が違えば、空にする。古いパッケージの `engines` は、配列のことがある。
const TextMap = z.record(z.string(), z.unknown()).catch({});

// 1つの版の記録のうち、使う欄だけ。`deprecated` は、文のほかに真偽値のことがある。
const Manifest = z.object({
  deprecated: z.union([z.string(), z.boolean()]).optional().catch(undefined),
  engines: TextMap,
  exports: z.unknown().optional(),
  peerDependencies: TextMap,
});

// 時刻の文字列を日時にする。読めなければ undefined。
function toDate(value: unknown): Date | undefined {
  if (typeof value !== "string") return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

type Matching = { readonly version: string; readonly publishedAt: Date };

type Selection = {
  /** 宣言した範囲に合う、いちばん新しい版。合う版がなければ、ない。 */
  readonly match?: Matching;
  /** 範囲を読めなかった。合う版がないこととは、別である。 */
  readonly rangeUnreadable?: true;
};

// 宣言した範囲に合う、いちばん新しい版。dist-tag の名前なら、その版。時刻のない版と、版として読めない版は選ばない。
// dist-tag でも、範囲として読める文でもないときは、読めなかったものとして返す。
function select(
  range: string,
  versions: readonly string[],
  tags: Readonly<Record<string, string>>,
  time: Readonly<Record<string, unknown>>,
): Selection {
  // 継承したプロパティ(`constructor` など)を、dist-tag と取り違えない。
  const tagged = Object.hasOwn(tags, range) ? tags[range] : undefined;
  let candidates: readonly string[];
  if (tagged !== undefined) {
    candidates = [tagged];
  } else {
    const readable = readSemverRange(range);
    if (readable === undefined) return { rangeUnreadable: true };
    candidates = versions.filter(
      (version) =>
        isExactVersion(version) && Bun.semver.satisfies(version, readable),
    );
  }
  let best: Matching | undefined;
  for (const version of candidates.filter(isExactVersion)) {
    const publishedAt = toDate(time[version]);
    if (publishedAt === undefined) continue;
    if (best === undefined || Bun.semver.order(version, best.version) > 0) {
      best = { version, publishedAt };
    }
  }
  return best === undefined ? {} : { match: best };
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

// 本文から、パッケージの記録を読む。読めなければ undefined。
function parsePackument(text: string): z.infer<typeof Packument> | undefined {
  try {
    return Packument.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
}

// 表の値のうち、文字列のものだけを残す。
function textsOf(
  record: Readonly<Record<string, unknown>>,
): ReadonlyMap<string, string> {
  return new Map(
    Object.entries(record).flatMap(([key, value]) =>
      typeof value === "string" ? [[key, value] as const] : [],
    ),
  );
}

// 記録から、1つの版の中身を読む。その版がないか、形が読めなければ null。
function manifestOf(
  packument: z.infer<typeof Packument>,
  version: string | undefined,
): PackageManifest | null {
  const versions = packument.versions ?? {};
  if (version === undefined || !Object.hasOwn(versions, version)) return null;
  const parsed = Manifest.safeParse(versions[version]);
  if (!parsed.success) return null;
  const { deprecated, engines, exports, peerDependencies } = parsed.data;
  return {
    version,
    publishedAt: toDate(packument.time[version]) ?? null,
    // 空の文と false は、非推奨の印を外したもの。true は、理由の文のない印である。
    deprecated: deprecated === true ? "" : deprecated || null,
    engines: textsOf(engines),
    entries: exportedEntries(exports),
    peers: textsOf(peerDependencies),
  };
}

// 本文から、範囲ごとの版と、最新の版の中身を読む。
function toRecord(text: string, ranges: readonly string[]): PackageRecord {
  const packument = parsePackument(text);
  if (packument === undefined) return { kind: "unknown", reason: "unreadable" };
  const versions = Object.keys(packument.versions ?? {});
  const tags = packument["dist-tags"] ?? {};
  const pick = (range: string) => {
    const named = SEMVER_RANGES.named(range);
    return named !== undefined && versions.includes(named)
      ? named
      : select(range, versions, tags, packument.time).match?.version;
  };
  return {
    kind: "found",
    versions: ranges.map((range) => manifestOf(packument, pick(range))),
    latest: manifestOf(
      packument,
      select("latest", versions, tags, packument.time).match?.version,
    ),
  };
}

// 本文から、パッケージの記録を読んで、結果にする。
function toLookup(text: string, range: string): PackageLookup {
  const packument = parsePackument(text);
  const firstPublishedAt = toDate(packument?.time.created);
  if (packument === undefined || firstPublishedAt === undefined) {
    return { kind: "unknown", reason: "unreadable" };
  }
  const selection = select(
    range,
    Object.keys(packument.versions ?? {}),
    packument["dist-tags"] ?? {},
    packument.time,
  );
  return {
    kind: "found",
    firstPublishedAt,
    ...(selection.match === undefined
      ? {}
      : { matchingVersion: selection.match }),
    ...(selection.rangeUnreadable === true ? { rangeUnreadable: true } : {}),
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
 * `GET <レジストリ>/<名前>` で、パッケージの全版の記録を読む。`lookup` は公開の時刻だけを使い、`readRecord` は、選んだ版の中身(`PackageManifest`)も使う。
 * スコープつきの名前は、`/` を `%2F` にして送る。
 * リダイレクトには従わない(`redirect: "manual"`)。3xx の答えは、想定外の状態として返す。別の宛先に問い合わせを送らないため。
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
  // 1つのパッケージの記録の本文を読む。読めなければ、失敗の結果を返す。
  const request = async (
    name: string,
    signal: AbortSignal,
  ): Promise<
    | { readonly kind: "body"; readonly text: string }
    | Exclude<PackageLookup, { readonly kind: "found" }>
  > => {
    // URL に載せる前に、名前の形を、この層でも確かめる。呼ぶ側の確かめに頼らない。
    if (!isRegistryPackageName(name)) {
      return { kind: "unknown", reason: "invalid_name" };
    }
    try {
      const response = await transport(`${base}/${name.replace("/", "%2F")}`, {
        headers: { accept: "application/json", "user-agent": USER_AGENT },
        redirect: "manual",
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(options.timeoutMs),
        ]),
      });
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
        : { kind: "body", text: body.text };
    } catch (error) {
      return { kind: "unknown", reason: failureOf(error) };
    }
  };
  return {
    async lookup(name, range, signal) {
      const answer = await request(name, signal);
      return answer.kind === "body" ? toLookup(answer.text, range) : answer;
    },
    async readRecord(name, ranges, signal) {
      const answer = await request(name, signal);
      return answer.kind === "body" ? toRecord(answer.text, ranges) : answer;
    },
  };
}
