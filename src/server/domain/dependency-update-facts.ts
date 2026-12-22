import {
  LOOKUP_FAILURE_TEXTS,
  NOT_SENT_TEXTS,
} from "@/server/domain/added-dependencies";
import type {
  DependencyUpdate,
  OverrideConflict,
} from "@/server/domain/dependency-updates";
import {
  opensPattern,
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
  /** true なら、リポジトリ直下の `package.json` を読めず、直下の上書きの固定を確かめられなかった。 */
  readonly rootOverridesUnread?: true;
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

// 行の種類。長さの上限を超えるときは、この順に残す。
// `gap` は確かめられなかったこと、`trouble` は困りうる事実、`caveat` は比べ方の限りの決まった注意、`plain` は変化のない事実と前置きである。
// `caveat` は、多くの依存に同じ文が付き、個別の事実を押し出すので、`trouble` の後にする。
const LINE_KINDS = ["gap", "trouble", "caveat", "plain"] as const;

type FactLine = {
  readonly kind: (typeof LINE_KINDS)[number];
  readonly text: string;
};

function gap(text: string): FactLine {
  return { kind: "gap", text };
}

function trouble(text: string): FactLine {
  return { kind: "trouble", text };
}

function caveat(text: string): FactLine {
  return { kind: "caveat", text };
}

function unremarkable(text: string): FactLine {
  return { kind: "plain", text };
}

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
function versionLine(fact: DependencyUpdateFact): FactLine {
  const { from, to } = fact;
  const side = (manifest: PackageManifest | null) =>
    manifest === null
      ? "レジストリの記録から決められなかった"
      : plain(manifest.version);
  const versions = `前の版は ${side(from)}、後の版は ${side(to)}`;
  if (to === null) return gap(versions);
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
  const text = `${versions}（${published}、${deprecated}）`;
  if (from === null) return gap(text);
  return to.deprecated === null ? unremarkable(text) : trouble(text);
}

// `engines` の変化。
function enginesLine(from: PackageManifest, to: PackageManifest): FactLine {
  const names = [...new Set([...from.engines.keys(), ...to.engines.keys()])];
  const changes = names
    .filter((name) => from.engines.get(name) !== to.engines.get(name))
    .map((name) => {
      const side = (range: string | undefined) =>
        range === undefined ? "指定なし" : plain(range);
      return `${plain(name)} が ${side(from.engines.get(name))} → ${side(to.engines.get(name))}`;
    });
  return changes.length === 0
    ? unremarkable("engines は変わっていない")
    : trouble(`engines の変化: ${listed(changes)}`);
}

// なくなった入口。`exports` を持たない版は、入口を並べて比べられない。
function entriesLines(
  name: string,
  from: PackageManifest,
  to: PackageManifest,
): readonly FactLine[] {
  if (from.entries === null) {
    return [
      to.entries === null
        ? unremarkable(
            "前の版も後の版も exports を持たないので、入口は比べていない",
          )
        : trouble(
            `前の版は exports を持たず、どのファイルも読めた。後の版の exports にある入口は ${listed(openEntries(name, to.entries))} だけ`,
          ),
    ];
  }
  if (to.entries === null) {
    return [
      unremarkable("後の版は exports を持たないので、入口は比べていない"),
    ];
  }
  const removed = removedEntries(from.entries, to.entries);
  const pattern = opensPattern(from.entries);
  if (removed.length > 0) {
    // `*` の入口があれば、ほかにもなくなった入口がありうる。
    // 長さの上限で片方だけが残らないように、同じ行に書く。
    const rest = pattern
      ? "（前の版に * の入口があるので、ほかの入口のすべては照らせていない）"
      : "";
    return [
      trouble(
        `前の版の exports で開いていて、後の版で開いていない入口: ${listed(removed.map((key) => entryName(name, key)))}${rest}`,
      ),
    ];
  }
  return [
    pattern
      ? caveat(
          "前の版の exports に * の入口があるので、入口のすべては照らせていない。exports のキーを比べた範囲では、なくなった入口は見つからなかった",
        )
      : unremarkable("前の版の exports にあった入口は、後の版にもすべてある"),
  ];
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

// 依存1つの行。先頭に名前を付けるので、ほかの行が落ちても、何の事実か分かる。
function updateLines(fact: DependencyUpdateFact): readonly FactLine[] {
  const name = plain(fact.name);
  const alias = fact.target === fact.name ? "" : `（${plain(fact.target)}）`;
  const after = fact.remote ? "レジストリの外の指定" : plain(fact.after);
  const paths = listed(fact.paths.map((path) => plain(path)));
  const { from, to, outcome, peerVersion } = fact;
  const lines: readonly FactLine[] = [
    unremarkable(
      fact.remote
        ? `${paths} が指定を変えた`
        : `${paths} が宣言を ${plain(fact.before)} から ${after} に変えた`,
    ),
    ...fact.overrides.map((override) =>
      (override.certain ? trouble : gap)(overrideLine(after, override)),
    ),
    outcome.kind === "found" ? versionLine(fact) : gap(recordGapText(outcome)),
    ...(from === null || to === null
      ? outcome.kind === "found"
        ? [gap("版が決まらないので、engines と exports は比べていない")]
        : []
      : [...entriesLines(fact.name, from, to), enginesLine(from, to)]),
    ...(peerVersion === null
      ? [
          gap(
            "後の版が決まらないので、ほかの依存の peerDependencies と照らしていない",
          ),
        ]
      : fact.peers.map((peer) =>
          (peer.certain ? trouble : gap)(
            peerLine(name, plain(peerVersion), peer),
          ),
        )),
  ];
  return lines.map(({ kind, text }) => ({
    kind,
    text: `[${name}${alias}] ${text}`,
  }));
}

// 依存1つに結ばない、確かめられなかったものの行。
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
    ...(check.rootOverridesUnread === true
      ? [
          "リポジトリ直下の package.json を読めなかったので、overrides と resolutions の固定を確かめられなかった",
        ]
      : []),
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
 * 読めなかったファイルと、確かめていない `peerDependencies` を先に、続けて依存ごとの事実を並べる。
 * 名前、版、範囲、非推奨の文は、見えない文字を除き、1行にして、長さを切る。
 * 合計が `DEPENDENCY_FACTS_MAX_CHARS` を超えるときは、確かめられなかったこと、困りうる事実、比べ方の限りの注意、変化のない事実の順に残し、落とした行の数を返す。
 * 残した行の並びは、変えない。
 *
 * @param check 調べた結果。
 */
export function dependencyFactLines(
  check: DependencyUpdateCheck,
): DependencyFactLines {
  const all = [
    ...gapLines(check).map(gap),
    ...check.updates.flatMap(updateLines),
  ];
  const ranked = LINE_KINDS.flatMap((kind) =>
    all.filter((line) => line.kind === kind),
  );
  let used = 0;
  const cut = ranked.findIndex((line) => {
    used += Array.from(line.text).length + 1;
    return used > DEPENDENCY_FACTS_MAX_CHARS;
  });
  const kept = new Set(cut < 0 ? ranked : ranked.slice(0, cut));
  return {
    lines: all.filter((line) => kept.has(line)).map(({ text }) => text),
    omitted: all.length - kept.size,
  };
}
