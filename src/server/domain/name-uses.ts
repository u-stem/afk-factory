import { type DiffHunk, diffHunks } from "@/server/domain/diff-hunks";
import { isCheckedTestFile } from "@/server/domain/review-flags";

/**
 * 変えた名前の使用箇所を渡すときの上限。
 *
 * - `names`: 場所を渡す名前の数。超えた名前は、名前だけを伝える
 * - `files`: 1つの名前を使うファイルの数。超える名前は、場所を渡さず、名前だけを伝える
 * - `searched`: 使用箇所を探す名前の数。`git grep` は、名前を200個並べると、100個の約5倍の時間がかかる
 * - `minLength`: 探す名前の、いちばん短い長さ
 *
 * `files` は、後から不具合が見つかった17組の PR で決めた。後の直しが別のファイルを触ったのは12組で、直したファイルが一覧に入るのは、上限なしで8組、10で7組、5で6組だった。一覧の長さは、中央値で、上限なしの68ファイルから10ファイルに減る。
 */
export const NAME_USE_LIMITS = {
  names: 20,
  files: 10,
  searched: 100,
  minLength: 4,
} as const;

/** 名前を使っている1か所。 */
export type NameUse = {
  readonly name: string;
  /** リポジトリ直下からのパス。 */
  readonly path: string;
  readonly line: number;
};

/** 差分から読んだ、変えた宣言の名前と、触れたファイル。 */
export type ChangedNames = {
  /** 変更の前からある、変えた宣言の名前。変えた行の多い順で、`NAME_USE_LIMITS.searched` 個まで。 */
  readonly names: readonly string[];
  /** 中身の行が変わったファイルのパス。 */
  readonly paths: ReadonlySet<string>;
};

/** 変えた名前と、変更が触れていないファイルでの使用箇所。 */
export type NameUses = {
  readonly names: readonly {
    readonly name: string;
    /** 使う場所。ファイルごとに、最初の1か所。 */
    readonly places: readonly Omit<NameUse, "name">[];
    /** 同じファイルの、2か所目より後の数。 */
    readonly more: number;
  }[];
  /** 使う場所が多すぎるか、上限を超えて、場所を渡さない名前。 */
  readonly omitted: readonly string[];
};

// 宣言の前に付く語。
const MODIFIERS =
  "(?:(?:export|default|declare|public|private|protected|internal|static|abstract|async|final|override|pub(?:\\([^)]*\\))?)\\s+)*";

// 宣言の行。行の頭の宣言は、どの種類も数える。字下げした宣言は、関数だけを数える。字下げした変数や型は、関数の中だけで使うものが多いため。
const TOP_LEVEL = new RegExp(
  `^${MODIFIERS}(?:function\\*?|const|let|var|class|interface|type|enum|def|func|fn|struct|trait|record|object|module)\\s+(?:\\([^)]*\\)\\s*)?([A-Za-z_$][\\w$]*)`,
);
const NESTED = new RegExp(
  `^\\s+${MODIFIERS}(?:function\\*?|def|func|fn)\\s+(?:\\([^)]*\\)\\s*)?([A-Za-z_$][\\w$]*)`,
);

// 空行と、コメントかデコレーターだけの行。
const BEFORE_DECLARATION =
  /^\s*(?:$|\/\/|\/\*|\*(?:\s|\/|$)|#\s|@[\w.]+(?:\(.*\)|\([^)]*)?\s*$)/;

// 行の頭の閉じる括弧だけの行。宣言の終わりである。`): string {` のように、宣言の途中の行は当たらない。
const END_OF_DECLARATION = /^[}\])]+(?: as const)?;?\s*$/;

// 宣言の名前を読まないファイル。文書とデータである。
const NOT_CODE = /\.(?:md|mdx|txt|json|jsonc|lock|ya?ml|toml|csv|svg|html)$/i;

function declaredName(line: string): string | undefined {
  // 1行に詰めたファイルで、時間がかからないようにする。宣言の名前は、行の頭の近くにある。
  const head = line.slice(0, 300);
  return (TOP_LEVEL.exec(head) ?? NESTED.exec(head))?.[1];
}

function readsNames(path: string): boolean {
  return !NOT_CODE.test(path) && !isCheckedTestFile(path);
}

/**
 * 差分から、変えた宣言(関数、型、定数など)の名前を読む。
 *
 * 変えた行ごとに、その行が入る宣言を探す。hunk の見出しに git が付ける直前の宣言から始めて、hunk の中で次の宣言に当たるたびに替える。
 * 言語の文法は読まず、行の形だけで見分ける。どのプロダクトのリポジトリにも使うためである。そのため、見つけられない書き方がある(オブジェクトの中のメソッドなど)。
 * 変更で足した名前は除く。触れていないファイルが、前から使っていることはなく、当たるのは無関係な同じ綴りだけであるため。
 * テスト、文書、データのファイルは読まない。
 *
 * @param diff git の unified diff の全文(`GitWorkspace.textDiff`)。
 * @returns 変えた宣言の名前と、触れたファイル。
 */
export function changedNames(diff: string): ChangedNames {
  const paths = new Set<string>();
  const changed = new Map<string, number>();
  const existing = new Set<string>();
  for (const hunk of diffHunks(diff)) {
    // 消したファイルは、前のパスだけを持つ。
    const path = hunk.newPath ?? hunk.oldPath;
    if (path === null) continue;
    paths.add(path);
    if (!readsNames(path)) continue;
    const names = namesIn(hunk);
    for (const name of names.existing) existing.add(name);
    for (const name of names.changed) {
      changed.set(name, (changed.get(name) ?? 0) + 1);
    }
  }
  const names = [...changed]
    .filter(
      ([name]) =>
        existing.has(name) && name.length >= NAME_USE_LIMITS.minLength,
    )
    .toSorted(([, a], [, b]) => b - a)
    .slice(0, NAME_USE_LIMITS.searched)
    .map(([name]) => name);
  return { names, paths };
}

// hunk の中の宣言の名前。`changed` は、変えた行ごとの、その行が入る宣言で、同じ名前が続くことがある。`existing` は、変更の前からある宣言である。
function namesIn({ heading, lines }: DiffHunk): {
  readonly changed: readonly string[];
  readonly existing: readonly string[];
} {
  const changed: string[] = [];
  let current = declaredName(heading);
  const existing = current === undefined ? [] : [current];
  for (const text of lines) {
    const code = text.slice(1);
    // 次の宣言のものが多く、どの宣言の行かを決められないので、数えない。
    if (BEFORE_DECLARATION.test(code)) continue;
    const declared = declaredName(code);
    current = declared ?? current;
    if (declared !== undefined && !text.startsWith("+"))
      existing.push(declared);
    if (!text.startsWith(" ") && current !== undefined) changed.push(current);
    if (END_OF_DECLARATION.test(code)) current = undefined;
  }
  return { changed, existing };
}

/**
 * 使用箇所から、頼みに渡すものを選ぶ。
 *
 * 残すのは、変更が触れていないファイルだけである。触れたファイルは、差分と一緒に読まれるため。
 * テストは、検証が流すので除く。文書は、名前を指すだけの行が多いので除く。
 *
 * @param changed 変えた名前と、触れたファイル(`changedNames`)。名前は、この順に選ぶ。
 * @param uses 名前を使っている場所。ファイルと行の順。
 * @returns 選んだ名前と場所。触れていないファイルで使う名前が1つもなければ null。
 */
export function pickNameUses(
  { names, paths }: ChangedNames,
  uses: readonly NameUse[],
): NameUses | null {
  const byName = Map.groupBy(
    uses.filter(({ path }) => !paths.has(path) && readsNames(path)),
    ({ name }) => name,
  );
  const picked: NameUses["names"][number][] = [];
  for (const name of names) {
    const found = byName.get(name) ?? [];
    const firstLines = new Map<string, number>();
    for (const { path, line } of found) {
      if (!firstLines.has(path)) firstLines.set(path, line);
    }
    const files = firstLines.size;
    if (files === 0 || files > NAME_USE_LIMITS.files) continue;
    if (picked.length === NAME_USE_LIMITS.names) break;
    picked.push({
      name,
      places: [...firstLines].map(([path, line]) => ({ path, line })),
      more: found.length - files,
    });
  }
  const given = new Set(picked.map(({ name }) => name));
  const omitted = names.filter((name) => byName.has(name) && !given.has(name));
  return picked.length + omitted.length === 0
    ? null
    : { names: picked, omitted };
}

/**
 * 別々の変更ごとに選んだ使用箇所を、1つにまとめる。
 *
 * 同じ名前を2つ以上の変更が変えたときは、先の変更の場所に、まだない場所だけを足す。
 * 場所を渡す名前は、`NAME_USE_LIMITS.names` 個までで、超えた名前は、名前だけを残す。
 *
 * @param found 変更ごとの使用箇所(`pickNameUses`)。
 * @returns まとめた使用箇所。どの変更にもなければ null。
 */
export function joinNameUses(
  found: readonly (NameUses | null)[],
): NameUses | null {
  const names = new Map<string, NameUses["names"][number]>();
  const omitted = new Set<string>();
  for (const uses of found) {
    for (const name of uses?.omitted ?? []) omitted.add(name);
    for (const one of uses?.names ?? []) {
      const before = names.get(one.name);
      const known = before?.places ?? [];
      names.set(one.name, {
        ...one,
        places: [
          ...known,
          ...one.places.filter(
            ({ path }) => !known.some((place) => place.path === path),
          ),
        ],
        more: Math.max(before?.more ?? 0, one.more),
      });
    }
  }
  if (names.size === 0 && omitted.size === 0) return null;
  const all = [...names.values()];
  for (const { name } of all.slice(NAME_USE_LIMITS.names)) omitted.add(name);
  const kept = all.slice(0, NAME_USE_LIMITS.names);
  return {
    names: kept,
    omitted: [...omitted].filter(
      (name) => !kept.some((one) => one.name === name),
    ),
  };
}
