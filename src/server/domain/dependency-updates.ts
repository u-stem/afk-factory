import {
  type AddedPackage,
  DEPENDENCY_SECTIONS,
  entriesOf,
  OVERRIDE_SECTIONS,
  readSpec,
  splitOverrideKey,
} from "@/server/domain/added-dependencies";

/** 依存の節に書いた指定1つ。 */
type DeclaredSpec = { readonly section: string; readonly spec: string };

/** 直接の依存に効く、上書きの指定1つ。 */
type OverrideRule = {
  readonly section: string;
  /** 上書きするパッケージの名前。 */
  readonly name: string;
  /** キーに書いた、上書きする範囲の選び方。なければ null。 */
  readonly selector: string | null;
  readonly spec: string;
};

/** `package.json` に書いてある、直接の依存と、それに効く上書き。 */
export type DependencyManifest = {
  /** 名前ごとの指定。節の順は `DEPENDENCY_SECTIONS` と同じ。 */
  readonly declared: ReadonlyMap<string, readonly DeclaredSpec[]>;
  readonly overrides: readonly OverrideRule[];
};

/**
 * 版の宣言が変わった、直接の依存1つ。
 *
 * `name` は `package.json` のキー、`target` はレジストリの名前(`npm:` の別名の先)である。
 * `remote` が true なら、前か後の指定が、レジストリの外から入れるもので、`before` と `after` は版の範囲ではない。
 */
export type DependencyUpdate = {
  readonly name: string;
  readonly target: string;
  readonly before: string;
  readonly after: string;
  readonly remote: boolean;
};

/** 宣言と違う版に固定している、上書きの指定1つ。 */
export type OverrideConflict = {
  /** 上書きの節(`overrides` か `resolutions`)。 */
  readonly section: string;
  /** 固定している範囲。レジストリの版でない指定は null。 */
  readonly range: string | null;
  /** 宣言と重ならないと分かったら true。範囲を読めず、比べられなかったら false。上書きの選び方を読めず、宣言に効くか分からないときも false。 */
  readonly certain: boolean;
};

/** 2つの範囲が重なるかを答える関数。読めなければ undefined。 */
type Overlaps = (a: string, b: string) => boolean | undefined;

/**
 * `package.json` の文から、直接の依存と、それに効く上書きを読む。
 *
 * 上書きは、直接の依存に効く書き方だけを読む。名前だけのキー、`foo@^1`、`**` と名前のキー、`{ "foo": { ".": "1" } }` である。
 * ほかのパッケージの下だけに効く入れ子と、`a/foo` の道筋は、読まない。
 *
 * @param text `package.json` の文。
 * @returns 読んだ結果。JSON の表として読めなければ undefined。
 */
export function readDependencyManifest(
  text: string,
): DependencyManifest | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  const entries = entriesOf(parsed);
  if (entries === undefined) return undefined;
  const top = new Map(entries);
  const declared = new Map<string, DeclaredSpec[]>();
  for (const section of DEPENDENCY_SECTIONS) {
    for (const [name, spec] of entriesOf(top.get(section)) ?? []) {
      if (typeof spec !== "string") continue;
      declared.set(name, [...(declared.get(name) ?? []), { section, spec }]);
    }
  }
  const overrides = OVERRIDE_SECTIONS.flatMap((section) =>
    (entriesOf(top.get(section)) ?? []).flatMap(([key, value]) => {
      const spec =
        typeof value === "string"
          ? value
          : entriesOf(value)?.find(([inner]) => inner === ".")?.[1];
      const { path, selector } = splitOverrideKey(key);
      return typeof spec === "string"
        ? [{ section, name: path.replace(/^\*\*\//, ""), selector, spec }]
        : [];
    }),
  );
  return { declared, overrides };
}

/**
 * 直接の依存を、レジストリの名前と範囲で返す。
 *
 * 同じ名前が2つ以上の節にあれば、先の節の指定を使う。手元の指定(`workspace:` など)は含まない。
 *
 * @param manifest `package.json` を読んだ結果。
 */
export function directDependencies(
  manifest: DependencyManifest,
): readonly AddedPackage[] {
  return [...manifest.declared].flatMap(([name, specs]) =>
    specs.slice(0, 1).flatMap(({ spec }) => readSpec(name, spec) ?? []),
  );
}

/**
 * 前と後の `package.json` から、版の宣言が変わった直接の依存を決める。
 *
 * 同じ名前が2つ以上の節にあれば、節ごとに比べ、違う変化をすべて返す。
 * 足した依存、消した依存、節を移しただけの依存は、含まない。
 * 別名の先を別のパッケージに変えたものも、版の変化ではないので、含まない。
 * 手元の指定(`workspace:`、`catalog:` など)が前か後にあるものは、版が分からないので、含まない。
 *
 * @param before 前の `package.json`。
 * @param after 後の `package.json`。
 */
export function changedDependencies(
  before: DependencyManifest,
  after: DependencyManifest,
): readonly DependencyUpdate[] {
  return [...after.declared].flatMap(([name, specs]) => {
    const earlier = before.declared.get(name) ?? [];
    const updates = specs.flatMap((declared) => {
      const previous = previousSpec(earlier, declared);
      return previous === undefined
        ? []
        : (updateOf(name, previous.spec, declared.spec) ?? []);
    });
    // 2つの節で同じように変えたものは、1つにまとめる。
    return [
      ...new Map(
        updates.map((update) => [`${update.before}\0${update.after}`, update]),
      ).values(),
    ];
  });
}

// 比べる前の指定。同じ節の指定と比べる。同じ節になければ、節を移したものとして、同じ指定か、最初の節の指定と比べる。
function previousSpec(
  earlier: readonly DeclaredSpec[],
  declared: DeclaredSpec,
): DeclaredSpec | undefined {
  return (
    earlier.find(({ section }) => section === declared.section) ??
    earlier.find(({ spec }) => spec === declared.spec) ??
    earlier[0]
  );
}

// 1つの依存の、前と後の指定から、版の変化を読む。版の変化でなければ undefined。
function updateOf(
  name: string,
  before: string,
  after: string,
): DependencyUpdate | undefined {
  const from = readSpec(name, before);
  const to = readSpec(name, after);
  return from === undefined ||
    to === undefined ||
    from.target !== to.target ||
    from.range === to.range
    ? undefined
    : {
        name,
        target: to.target,
        before: from.range,
        after: to.range,
        remote: from.remote !== undefined || to.remote !== undefined,
      };
}

/**
 * 上書きが、版を変えた依存を、宣言と違う版に固定しているかを調べる。
 *
 * レジストリは読まない。宣言の範囲と、固定した範囲が重なれば、違う版とはしない。
 *
 * @param manifest 上書きを書いた、後の `package.json`。
 * @param update 版を変えた依存。
 * @param overlaps 2つの範囲が重なるかを答える関数。
 * @returns 宣言と重ならない固定と、比べられなかった固定。
 */
export function overrideConflicts(
  manifest: DependencyManifest,
  update: DependencyUpdate,
  overlaps: Overlaps,
): readonly OverrideConflict[] {
  return manifest.overrides
    .filter(({ name }) => name === update.name)
    .flatMap(({ section, selector, spec }): readonly OverrideConflict[] => {
      // 上書きが宣言に効くか。yarn の選び方は、範囲の前に `npm:` が付く。
      const applies =
        selector === null ||
        overlaps(selector.replace(/^npm:/i, ""), update.after);
      if (applies === false) return [];
      // `$name` は、直接の依存の宣言を指す。
      const referred = spec.startsWith("$")
        ? manifest.declared.get(spec.slice(1))?.[0]?.spec
        : spec;
      // 指す先のない参照は、何にも固定しない。
      if (referred === undefined) return [];
      const pinned = readSpec(update.name, referred);
      if (pinned?.range === update.after && pinned.target === update.target) {
        return [];
      }
      if (
        pinned === undefined ||
        pinned.remote !== undefined ||
        pinned.target !== update.target
      ) {
        return [{ section, range: null, certain: applies === true }];
      }
      const overlap = update.remote
        ? false
        : overlaps(pinned.range, update.after);
      return overlap === true
        ? []
        : [
            {
              section,
              range: pinned.range,
              certain: applies === true && overlap === false,
            },
          ];
    });
}
