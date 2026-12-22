import {
  LOOKUP_FAILURE_TEXTS,
  NOT_SENT_TEXTS,
} from "@/server/domain/added-dependencies";
import type {
  DependencyUpdate,
  OverrideConflict,
} from "@/server/domain/dependency-updates";
import {
  type PackageManifest,
  type PackageRecord,
  removedEntries,
} from "@/server/domain/package-record";
import {
  cleanUntrustedText,
  toSingleLine,
} from "@/server/domain/untrusted-text";

/** パッケージの記録を読んだ結果か、読まなかったわけ。 */
export type RecordOutcome =
  | PackageRecord
  | { readonly kind: "not_looked_up" }
  | {
      readonly kind: "not_sent";
      readonly reason: keyof typeof NOT_SENT_TEXTS | "resumed";
    }
  | { readonly kind: "outside_registry" };

/** `peerDependencies` が、上げた依存の後の版を含まない、ほかの直接の依存1つ。 */
export type PeerConflict = {
  readonly name: string;
  readonly version: string;
  readonly range: string;
  /** 範囲を読めず、含むか分からなければ false。 */
  readonly certain: boolean;
  /** 最新の版。決まらなければ null。`range` が null なら、最新の版は、その依存を求めない。 */
  readonly latest: {
    readonly version: string;
    readonly range: string | null;
    /** 後の版を含むか。範囲を読めなければ undefined。 */
    readonly includes: boolean | undefined;
  } | null;
};

/** 版を変えた依存1つについて、調べた事実。 */
export type DependencyUpdateFact = DependencyUpdate & {
  /** この変更を書いた `package.json` のパス。 */
  readonly paths: readonly string[];
  readonly outcome: RecordOutcome;
  /** 前の版の中身。決まらなければ null。 */
  readonly from: PackageManifest | null;
  /** 後の版の中身。決まらなければ null。 */
  readonly to: PackageManifest | null;
  /** `peerDependencies` と照らした後の版。決まらず、照らせなければ null。 */
  readonly peerVersion: string | null;
  readonly overrides: readonly (OverrideConflict & { readonly path: string })[];
  readonly peers: readonly PeerConflict[];
};

/** PR が版を変えた直接の依存について、調べた結果。 */
export type DependencyUpdateCheck = {
  /** 調べた事実。メジャーの版が変わるものが先。 */
  readonly updates: readonly DependencyUpdateFact[];
  /** 読めなかった `package.json` のパス。版が変わったかも分からない。 */
  readonly unread: readonly string[];
  /** `peerDependencies` を読めなかった、直接の依存の名前と、わけ。 */
  readonly uncheckedPeers: readonly {
    readonly name: string;
    readonly reason: string;
  }[];
};

/** 頼みに足す事実の、行と、長さの上限で省いた行の数。 */
export type DependencyFactLines = {
  readonly lines: readonly string[];
  readonly omitted: number;
};

/** 頼みに足す事実の、文字数の合計の上限。依存を多く上げる PR でも、頼みが膨らまないため。 */
export const DEPENDENCY_FACTS_MAX_CHARS = 8000;

// 1行に並べる件数の上限。
const MAX_ITEMS = 20;
// 名前、版、範囲、入口の、1つの文字数の上限。
const MAX_TEXT_CHARS = 100;
// 非推奨の文の文字数の上限。移り先を書いた1、2文が入る長さである。
const MAX_DEPRECATION_CHARS = 300;

// レジストリとリポジトリの文を、1行に収める。見えない文字を除いてから切る。
function plain(text: string, max = MAX_TEXT_CHARS): string {
  const cleaned = cleanUntrustedText(text, max);
  return `${toSingleLine(cleaned.text, max)}${cleaned.truncated ? "…" : ""}`;
}

// 並びを1つの文にする。上限を超えた分は、件数だけを書く。
function listed(items: readonly string[]): string {
  const shown = items.slice(0, MAX_ITEMS);
  const omitted = items.length - shown.length;
  return `${shown.join("、")}${omitted > 0 ? `、ほか${omitted}件` : ""}`;
}

/**
 * パッケージの記録から版の中身を得られなかったわけを、文にする。
 *
 * @param outcome 記録を読んだ結果か、読まなかったわけ。`found` は、範囲に合う版がなかったものとして扱う。
 */
export function recordGapText(outcome: RecordOutcome): string {
  switch (outcome.kind) {
    case "found":
      return "範囲に合う版を、レジストリの記録から決められなかった";
    case "missing":
      return "npm のレジストリにない";
    case "unknown":
      return `レジストリから確かめられなかった（${LOOKUP_FAILURE_TEXTS[outcome.reason]}）`;
    case "not_looked_up":
      return "調べる数の上限を超えたので確かめていない";
    case "outside_registry":
      return "レジストリの外から入れる指定なので確かめていない";
    case "not_sent":
      return outcome.reason === "resumed"
        ? "一時停止から再開した実行なので、レジストリで確かめていない"
        : NOT_SENT_TEXTS[outcome.reason];
  }
}

// 後の版の、公開した日と、非推奨の印。
function versionLine(fact: DependencyUpdateFact): string {
  const { from, to } = fact;
  const side = (manifest: PackageManifest | null) =>
    manifest === null
      ? "決められなかった（範囲に合う版がレジストリの記録にない）"
      : plain(manifest.version);
  if (to === null) return `前の版は ${side(from)}、後の版は ${side(to)}`;
  const published =
    to.publishedAt === null
      ? "公開した日は分からない"
      : `${to.publishedAt.toISOString().slice(0, 10)} に公開`;
  const deprecated =
    to.deprecated === null
      ? "非推奨の印はない"
      : to.deprecated === ""
        ? "非推奨の印がある（文はない）"
        : `非推奨の印がある「${plain(to.deprecated, MAX_DEPRECATION_CHARS)}」`;
  return `前の版は ${side(from)}、後の版は ${side(to)}（${published}、${deprecated}）`;
}

// `engines` の変化。
function enginesLine(from: PackageManifest, to: PackageManifest): string {
  const names = [...new Set([...from.engines.keys(), ...to.engines.keys()])];
  const changes = names
    .filter((name) => from.engines.get(name) !== to.engines.get(name))
    .map((name) => {
      const side = (range: string | undefined) =>
        range === undefined ? "指定なし" : plain(range);
      return `${plain(name)} が ${side(from.engines.get(name))} → ${side(to.engines.get(name))}`;
    });
  return changes.length === 0
    ? "engines は変わっていない"
    : `engines の変化: ${listed(changes)}`;
}

// なくなった入口。`exports` を持たない版は、入口を並べて比べられない。
function entriesLine(
  name: string,
  from: PackageManifest,
  to: PackageManifest,
): string {
  if (from.entries === null) {
    return to.entries === null
      ? "前の版も後の版も exports を持たないので、入口は比べていない"
      : `前の版は exports を持たず、どのファイルも読めた。後の版の exports にある入口は ${listed(openEntries(name, to.entries))} だけ`;
  }
  if (to.entries === null) {
    return "後の版は exports を持たないので、入口は比べていない";
  }
  const removed = removedEntries(from.entries, to.entries);
  return removed.length === 0
    ? "前の版の exports にあった入口は、後の版にもすべてある"
    : `前の版の exports にあって、後の版にない入口: ${listed(removed.map((key) => entryName(name, key)))}`;
}

function openEntries(
  name: string,
  entries: NonNullable<PackageManifest["entries"]>,
): readonly string[] {
  return entries
    .filter((entry) => !entry.blocked)
    .map((entry) => entryName(name, entry.key));
}

// 入口のキーを、import に書く形にする(`./vercel` なら `hono/vercel`)。
function entryName(name: string, key: string): string {
  return plain(`${name}${key.slice(1)}`);
}

// 宣言と違う版に固定している上書き。
function overrideLine(
  after: string,
  override: DependencyUpdateFact["overrides"][number],
): string {
  const where = `${plain(override.path)} の ${override.section}`;
  const pinned =
    override.range === null
      ? "別のパッケージか、レジストリの版ではない指定"
      : plain(override.range);
  return override.certain
    ? `${where} が、宣言（${after}）と違う版に固定している: ${pinned}`
    : `${where} が ${pinned} に固定している。宣言（${after}）と合うかは、範囲を読めず、確かめられなかった`;
}

// 後の版を含まない `peerDependencies`。
function peerLine(name: string, version: string, peer: PeerConflict): string {
  const { latest } = peer;
  const head = `${plain(peer.name)} ${plain(peer.version)} の peerDependencies は ${name} ${plain(peer.range)} で、`;
  const verdict = peer.certain
    ? `後の版 ${version} を含まない`
    : `範囲を読めず、後の版 ${version} を含むか確かめられなかった`;
  if (latest === null) return `${head}${verdict}。最新の版は分からなかった`;
  const newest = `最新の版 ${plain(latest.version)} `;
  if (latest.range === null) {
    return `${head}${verdict}。${newest}は ${name} を peerDependencies に持たない`;
  }
  const answer =
    latest.includes === undefined
      ? "含むか確かめられなかった"
      : latest.includes
        ? "含む"
        : "含まない";
  return `${head}${verdict}。${newest}の範囲は ${plain(latest.range)} で、後の版を${answer}`;
}

// 依存1つの行。先頭に名前を付けるので、途中で切れても、何の事実か分かる。
function updateLines(fact: DependencyUpdateFact): readonly string[] {
  const name = plain(fact.name);
  const alias = fact.target === fact.name ? "" : `（${plain(fact.target)}）`;
  const after = fact.remote ? "レジストリの外の指定" : plain(fact.after);
  const paths = listed(fact.paths.map((path) => plain(path)));
  const { from, to, outcome, peerVersion } = fact;
  return [
    fact.remote
      ? `${paths} が指定を変えた`
      : `${paths} が宣言を ${plain(fact.before)} から ${after} に変えた`,
    ...fact.overrides.map((override) => overrideLine(after, override)),
    outcome.kind === "found" ? versionLine(fact) : recordGapText(outcome),
    ...(from === null || to === null
      ? outcome.kind === "found"
        ? ["版が決まらないので、engines と exports は比べていない"]
        : []
      : [entriesLine(fact.target, from, to), enginesLine(from, to)]),
    ...(peerVersion === null
      ? [
          "後の版が決まらないので、ほかの依存の peerDependencies と照らしていない",
        ]
      : fact.peers.map((peer) => peerLine(name, plain(peerVersion), peer))),
  ].map((line) => `[${name}${alias}] ${line}`);
}

// 確かめられなかったものの行。事実より先に置き、長さの上限で落ちないようにする。
function gapLines(check: DependencyUpdateCheck): readonly string[] {
  const reasons = [
    ...new Set(check.uncheckedPeers.map(({ reason }) => reason)),
  ];
  return [
    ...(check.unread.length === 0
      ? []
      : [
          `読めなかったので、依存の版が変わったか確かめられなかった package.json: ${listed(check.unread.map((path) => plain(path)))}`,
        ]),
    ...reasons.map((reason) => {
      const names = check.uncheckedPeers
        .filter((peer) => peer.reason === reason)
        .map((peer) => plain(peer.name));
      return `peerDependencies を確かめていない直接の依存（${names.length}件、${reason}）: ${listed(names)}`;
    }),
  ];
}

/**
 * 調べた結果を、頼みの区切りの中に書く行にする。1行が1つの事実である。
 *
 * 確かめられなかったものを先に、続けて依存ごとの事実を並べる。
 * 名前、版、範囲、非推奨の文は、見えない文字を除き、1行にして、長さを切る。
 * 合計が `DEPENDENCY_FACTS_MAX_CHARS` を超える行からは書かず、数だけを返す。
 *
 * @param check 調べた結果。
 */
export function dependencyFactLines(
  check: DependencyUpdateCheck,
): DependencyFactLines {
  const all = [...gapLines(check), ...check.updates.flatMap(updateLines)];
  let used = 0;
  const cut = all.findIndex((line) => {
    used += Array.from(line).length + 1;
    return used > DEPENDENCY_FACTS_MAX_CHARS;
  });
  const lines = cut < 0 ? all : all.slice(0, cut);
  return { lines, omitted: all.length - lines.length };
}
