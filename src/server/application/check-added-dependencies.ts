import type {
  GitWorkspace,
  TreeDiffEntry,
} from "@/server/application/ports/git-workspace";
import type { PackageRegistry } from "@/server/application/ports/package-registry";
import { readRegistryRules } from "@/server/application/read-registry-rules";
import { REGULAR_FILE_MODES } from "@/server/application/scan-test-files";
import {
  type AddedPackage,
  addedPackages,
  type DependencyCheck,
  type DependencyEntry,
  type DependencyOutcome,
  isRegistryPackageName,
  overridesCutOff,
} from "@/server/domain/added-dependencies";
import type { TreeChange } from "@/server/domain/ci-files";
import {
  decideRegistryAcross,
  NO_REGISTRY_FACTS,
  type RegistryDecision,
  type RegistryRules,
} from "@/server/domain/registry-config";

/** 足した依存を探すときに読む、`package.json` 1つの大きさの上限(バイト)。超えたファイルは読まず、確かめられなかったものとして知らせる。 */
export const DEPENDENCY_FILE_MAX_BYTES = 1024 * 1024;

/** 足した依存を探す `package.json` の数の上限。超えた分は、確かめられなかったものとして知らせる。 */
export const MAX_DEPENDENCY_FILES = 50;

/** レジストリに問い合わせるパッケージの数の上限。超えた分は、確かめていないものとして知らせる。 */
export const MAX_LOOKED_UP_PACKAGES = 50;

/** レジストリへの問い合わせを、同時に送る数。 */
export const LOOKUP_CONCURRENCY = 5;

type Deps = {
  readonly git: Pick<GitWorkspace, "readBlob" | "readTreeFile">;
  /** 着手のコミット。レジストリの設定を、エージェントが変えられないこの時点からも読む。 */
  readonly trustedSha: string;
  readonly registry: Pick<PackageRegistry, "lookup">;
  /** `bunfig.toml` を読む。読めなければ投げる。 */
  readonly parseToml: (text: string) => unknown;
  /** `.yarnrc.yml` を読む。読めなければ投げる。 */
  readonly parseYaml: (text: string) => unknown;
  readonly logError: (message: string, error: unknown) => void;
};

/**
 * 依存を書く先の `package.json` のパスか答える。`node_modules` の中のファイルは、リポジトリの依存の定義ではない。
 *
 * @param path リポジトリ直下からのパス。
 */
export function isDependencyFile(path: string): boolean {
  const segments = path.split("/");
  return (
    segments.at(-1) === "package.json" && !segments.includes("node_modules")
  );
}

// 後の blob を読める、足したか変えた `package.json`。
type Candidate = { readonly entry: TreeDiffEntry; readonly newOid: string };

// 1つのファイルで足した依存。読めなければ、確かめられなかったことを示す。
type FileResult =
  | {
      readonly kind: "added";
      readonly packages: readonly AddedPackage[];
      /** 上書きの入れ子が深すぎて、一部を読めなかった。 */
      readonly cutOff: boolean;
    }
  | { readonly kind: "unread" };

/**
 * 変わった `package.json` から、足した依存を読み、npm のレジストリで1つずつ確かめる。
 *
 * 足した依存は、前の blob と後の blob の中身から決める(`addedPackages`)。複製の blob を直接読むので、作業のフォルダと git の設定に左右されない。
 * 読むのは、足したか変えた `package.json` である(どの深さでも。`node_modules` の中は除く)。消したファイルは読まない。
 * 同じ依存を複数のファイルで足したときは、1つにまとめ、足したファイルのパスを残す。
 * レジストリへの問い合わせは、`LOOKUP_CONCURRENCY` 件ずつ同時に送る。
 *
 * 確かめられなかったファイル(`unread`)は、大きさが上限(`DEPENDENCY_FILE_MAX_BYTES`)を超えたものと、バイナリのものと、JSON として読めないものと、git が読めなかったものと、数の上限(`MAX_DEPENDENCY_FILES`)を超えたものである。
 * 問い合わせる数の上限(`MAX_LOOKED_UP_PACKAGES`)を超えた依存は、問い合わせず、確かめていないものとして並べる。
 * npm の名前として正しくない依存は、URL に載せず、問い合わせない。
 *
 * この手順は、実行を失敗にも、一時停止にも、しない。どの誤りも、確かめられなかったという結果にして、先へ進める。
 * 上限を超えたことと、JSON として読めないことは、誤りではないので、ログに残さない。git が読めなかったことと、レジストリが投げたことだけを、ログに残す。
 *
 * @param deps 複製の blob を読む git と、着手のコミットと、npm のレジストリと、TOML と YAML を読む関数と、ログに残す関数。
 * @param repository GitHub の `owner/name`。
 * @param head 検証したコミット。レジストリの設定を、このコミットと、`deps.trustedSha` の2つの時点から読む。
 * @param diff PR ぜんたいの木の差分。読めなかったときは undefined。
 * @param changes 同じ範囲の、変わったファイルの一覧。差分を読めなかったときに、確かめられなかったファイルを挙げるために使う。
 * @param signal レジストリへの問い合わせを打ち切る合図。確かめ全体の期限と、実行を止める合図を束ねたもの。合図が出た後の問い合わせは、始めず、時間切れとして返す。
 * @returns 足した依存の結果と、確かめられなかったファイルのパス。
 */
export async function checkAddedDependencies(
  deps: Deps,
  repository: string,
  head: string,
  diff: readonly TreeDiffEntry[] | undefined,
  changes: readonly TreeChange[],
  signal: AbortSignal,
): Promise<DependencyCheck> {
  return diff === undefined
    ? unreadWithoutDiff(changes)
    : check(deps, repository, head, diff, signal);
}

/**
 * 差分を読めなかったときの、足した依存の確かめ。足したか変えた `package.json` を、すべて確かめられなかったものにする。
 *
 * 変わったファイルの一覧は、差分とは別に読むので、差分だけが読めないことがある。
 * 何を足したか分からないので、依存を足したかもしれないことを、確かめられなかったことで知らせる。
 *
 * @param changes 変わったファイルの一覧。
 * @returns `unread` だけを持つ結果。
 */
function unreadWithoutDiff(changes: readonly TreeChange[]): DependencyCheck {
  return {
    entries: [],
    unread: changes
      .filter(
        (change) =>
          change.status !== "D" &&
          isDependencyFile(change.path) &&
          REGULAR_FILE_MODES.has(change.newMode),
      )
      .map((change) => change.path),
  };
}

async function check(
  deps: Deps,
  repository: string,
  head: string,
  diff: readonly TreeDiffEntry[],
  signal: AbortSignal,
): Promise<DependencyCheck> {
  const candidates: Candidate[] = diff.flatMap((entry) =>
    entry.newOid !== null &&
    isDependencyFile(entry.path) &&
    REGULAR_FILE_MODES.has(entry.newMode)
      ? [{ entry, newOid: entry.newOid }]
      : [],
  );
  const unread: string[] = [];
  // 上書きの入れ子が深くて、一部を読めなかったファイルのパス。
  const cutOff: string[] = [];
  // 同じ依存を足したファイルのパスを、依存ごとにまとめる。足した順を保つ。
  const found = new Map<string, { added: AddedPackage; paths: string[] }>();
  for (const candidate of candidates.slice(0, MAX_DEPENDENCY_FILES)) {
    const result = await readFile(deps, repository, candidate);
    if (result.kind === "unread") {
      unread.push(candidate.entry.path);
      continue;
    }
    if (result.cutOff) cutOff.push(candidate.entry.path);
    for (const added of result.packages) {
      const key = JSON.stringify([
        added.name,
        added.target,
        added.range,
        added.remote ?? null,
      ]);
      const known = found.get(key);
      if (known === undefined) {
        found.set(key, { added, paths: [candidate.entry.path] });
      } else {
        known.paths.push(candidate.entry.path);
      }
    }
  }
  unread.push(
    ...candidates.slice(MAX_DEPENDENCY_FILES).map(({ entry }) => entry.path),
  );
  return {
    entries: await lookUp(deps, repository, head, [...found.values()], signal),
    unread,
    ...(cutOff.length > 0 ? { cutOff } : {}),
  };
}

// 1つの `package.json` で足した依存を読む。git が読めなければ、本物の誤りとして、ログに残す。
async function readFile(
  deps: Deps,
  repository: string,
  candidate: Candidate,
): Promise<FileResult> {
  try {
    return await read(deps, repository, candidate);
  } catch (error) {
    deps.logError(
      `Failed to read ${candidate.entry.path} in ${repository} for the dependency check:`,
      error,
    );
    return { kind: "unread" };
  }
}

async function read(
  deps: Deps,
  repository: string,
  { entry, newOid }: Candidate,
): Promise<FileResult> {
  const { git } = deps;
  const after = await git.readBlob(
    repository,
    newOid,
    DEPENDENCY_FILE_MAX_BYTES,
  );
  if (after.kind !== "text") return { kind: "unread" };
  // 前の blob がないか、普通のファイルでないときは、前に依存がなかったものとする。
  let before: string | null = null;
  if (entry.oldOid !== null && REGULAR_FILE_MODES.has(entry.oldMode)) {
    const previous = await git.readBlob(
      repository,
      entry.oldOid,
      DEPENDENCY_FILE_MAX_BYTES,
    );
    // 前を読めないと、すべての依存を足したことになるので、確かめられなかったものとする。
    if (previous.kind === "too_large") return { kind: "unread" };
    if (previous.kind === "text") before = previous.text;
  }
  const packages = addedPackages(before, after.text);
  return packages === undefined
    ? { kind: "unread" }
    : {
        kind: "added",
        packages,
        cutOff: overridesCutOff(after.text),
      };
}

type Found = { readonly added: AddedPackage; readonly paths: string[] };

// 足した依存を、レジストリに問い合わせる。順は、足した順のまま。
// レジストリの外から入れる依存(git、URL)は、問い合わせない。
// 名前の決まりに合わないものと、リポジトリが別のレジストリを使う設定のものは、問い合わせない。名前を、公開のレジストリに送らないため。
// 設定は、検証したコミットと、着手のコミットの2つの時点から読み、どちらでも送ってよいときだけ送る。この変更が、設定を書き換えて、確かめを外せないようにするため。
// 数の上限を超えた分は、問い合わせない。
async function lookUp(
  deps: Deps,
  repository: string,
  head: string,
  found: readonly Found[],
  signal: AbortSignal,
): Promise<readonly DependencyEntry[]> {
  // キーの名前も、実在の名前も、npm の名前の決まりに合うものだけを引く。
  const valid = ({ added }: Found) =>
    isRegistryPackageName(added.name) && isRegistryPackageName(added.target);
  const candidates = found.filter(
    (item) => valid(item) && item.added.remote === undefined,
  );
  // 引くものがなければ、設定は読まない。
  const directories = candidates.flatMap((item) => item.paths.map(directoryOf));
  const rulesAt = (sha: string): Promise<RegistryRules> =>
    candidates.length === 0
      ? Promise.resolve({ kind: "read", ...NO_REGISTRY_FACTS })
      : readRegistryRules(deps, repository, sha, directories);
  // 2つの時点の設定は、互いに関わらないので、同時に読む。
  const [atHead, atTrusted] = await Promise.all([
    rulesAt(head),
    rulesAt(deps.trustedSha),
  ]);
  const decide = (item: Found) =>
    decideRegistryAcross(atHead, atTrusted, item.added.target);
  const toLook = candidates
    .filter((item) => decide(item) === "send")
    .slice(0, MAX_LOOKED_UP_PACKAGES);
  const results = await mapLimited(toLook, LOOKUP_CONCURRENCY, (item) =>
    lookUpOne(deps, item.added, signal),
  );
  const looked = new Map(toLook.map((item, index) => [item, results[index]]));
  return found.map((item) => ({
    ...item.added,
    paths: item.paths,
    outcome: outcomeOf(item, valid(item), decide, looked),
  }));
}

// 1つの依存の結果を決める。
function outcomeOf(
  item: Found,
  valid: boolean,
  decide: (item: Found) => RegistryDecision | "registry_changed",
  looked: ReadonlyMap<Found, DependencyOutcome | undefined>,
): DependencyOutcome {
  if (!valid) return { kind: "unknown", reason: "invalid_name" };
  if (item.added.remote !== undefined) {
    return { kind: "outside_registry", source: item.added.remote };
  }
  const decision = decide(item);
  return decision === "send"
    ? (looked.get(item) ?? { kind: "not_looked_up" })
    : { kind: "not_sent", reason: decision };
}

/**
 * パスのフォルダを返す。
 *
 * @param path リポジトリ直下からのパス。
 * @returns フォルダのパス。リポジトリ直下は、空の文字列。
 */
export function directoryOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

// レジストリは投げない約束だが、投げても、ほかの依存の確かめを巻き込まない。
async function lookUpOne(
  deps: Deps,
  added: AddedPackage,
  signal: AbortSignal,
): Promise<DependencyOutcome> {
  // 期限を過ぎた後は、残りの問い合わせを始めない。
  if (signal.aborted) return { kind: "unknown", reason: "timeout" };
  try {
    return await deps.registry.lookup(added.target, added.range, signal);
  } catch (error) {
    deps.logError(
      `Failed to look up ${added.target} on the npm registry:`,
      error,
    );
    return { kind: "unknown", reason: "network" };
  }
}

/**
 * 同時に `limit` 件までで、`items` を順に処理する。
 *
 * @param items 処理する項目。
 * @param limit 同時に処理する数の上限。
 * @param run 1件の処理。
 * @returns `items` と同じ順の結果。
 */
export async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  // 作業者が、1つの反復子から順に取る。同じ項目を2回取らない。
  const queue = items.entries();
  const worker = async (): Promise<void> => {
    for (const [index, item] of queue) {
      results[index] = await run(item);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}
