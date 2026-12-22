import {
  DEPENDENCY_FILE_MAX_BYTES,
  directoryOf,
  isDependencyFile,
  LOOKUP_CONCURRENCY,
  mapLimited,
  MAX_DEPENDENCY_FILES,
  MAX_LOOKED_UP_PACKAGES,
} from "@/server/application/check-added-dependencies";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { PackageRanges } from "@/server/application/ports/package-ranges";
import type { PackageRegistry } from "@/server/application/ports/package-registry";
import { readRegistryRules } from "@/server/application/read-registry-rules";
import {
  type AddedPackage,
  isRegistryPackageName,
} from "@/server/domain/added-dependencies";
import {
  type DependencyUpdateCheck,
  type DependencyUpdateFact,
  type PeerConflict,
  recordGapText,
  type RecordOutcome,
} from "@/server/domain/dependency-update-facts";
import {
  changedDependencies,
  type DependencyManifest,
  type DependencyUpdate,
  directDependencies,
  overrideConflicts,
  readDependencyManifest,
} from "@/server/domain/dependency-updates";
import type { PackageManifest } from "@/server/domain/package-record";
import { decideRegistryAcross } from "@/server/domain/registry-config";

type Deps = {
  readonly git: Pick<GitWorkspace, "readTreeFile">;
  /** 既定のブランチの先頭。レジストリの設定を、PR を書いた人が変えられないこの時点からも読む。 */
  readonly trustedSha: string;
  /** npm のレジストリ。null なら問い合わせず、再開した実行なので確かめていないとする。 */
  readonly registry: Pick<PackageRegistry, "readRecord"> | null;
  readonly ranges: PackageRanges;
  /** `bunfig.toml` を読む。読めなければ投げる。 */
  readonly parseToml: (text: string) => unknown;
  readonly logError: (message: string, error: unknown) => void;
};

/** 調べる変更の範囲。 */
type Target = {
  /** GitHub の `owner/name`。 */
  readonly repository: string;
  /** 取り込み先と PR の先頭の、共通の祖先のコミット。 */
  readonly base: string;
  /** PR の先頭のコミット。 */
  readonly headSha: string;
  /** 範囲で変わったファイルのパス。 */
  readonly files: readonly string[];
};

// 1つの `package.json` を読んだ結果。`absent` は、ファイルがないこと。
type ManifestRead = DependencyManifest | "absent" | "unread";

// 版を変えた依存のある `package.json`。
type ChangedFile = {
  readonly path: string;
  readonly manifest: DependencyManifest;
  readonly updates: readonly DependencyUpdate[];
};

/**
 * PR が版を変えた直接の依存について、パッケージの側の事実を調べる。レビューの頼みに入れるためである。
 *
 * 版の変化は、範囲の前と後の `package.json` の宣言から決める。ロックファイルは読まない。
 * 同じ版を名指ししたままの書き換え(`^1.2.3` から `1.2.3`)は、版の変化としない。
 * 上書き(`overrides`、`resolutions`)は、同じ `package.json` と、リポジトリ直下のものを見る。レジストリは要らない。
 * レジストリには、版を変えた依存と、同じ `package.json` のほかの直接の依存の名前を送る。
 * 名前を送ってよいかは、足した依存の確かめ(`checkAddedDependencies`)と同じ決まりで、PR の先頭と既定のブランチの先頭の設定から決める。
 * 調べる数は `MAX_LOOKED_UP_PACKAGES` までで、メジャーの版が変わる依存を先にする。
 *
 * 投げない。読めなかったものは、確かめられなかったこととして結果に入れる。
 *
 * @param deps 複製を読む git、レジストリ、範囲の計算、設定を読む関数。
 * @param target 調べる変更の範囲。
 * @param signal レジストリへの問い合わせを打ち切る合図。
 * @returns 調べた結果。版を変えた依存も、読めなかった `package.json` もなければ null。
 */
export async function checkDependencyUpdates(
  deps: Deps,
  target: Target,
  signal: AbortSignal,
): Promise<DependencyUpdateCheck | null> {
  const paths = target.files.filter(isDependencyFile);
  const unread = paths.slice(MAX_DEPENDENCY_FILES);
  const files: ChangedFile[] = [];
  for (const path of paths.slice(0, MAX_DEPENDENCY_FILES)) {
    const after = await readManifest(deps, target, target.headSha, path);
    const before = await readManifest(deps, target, target.base, path);
    if (after === "absent" || before === "absent") continue;
    if (after === "unread" || before === "unread") {
      unread.push(path);
      continue;
    }
    const updates = changedDependencies(before, after).filter(
      (update) => update.remote || !namesSameVersion(deps.ranges, update),
    );
    if (updates.length > 0) files.push({ path, manifest: after, updates });
  }
  if (files.length === 0) {
    return unread.length === 0
      ? null
      : { updates: [], unread, uncheckedPeers: [] };
  }
  const merged = mergeUpdates(deps.ranges, files);
  const records = await readRecords(deps, target, files, merged, signal);
  const root = files.some(({ path }) => path === "package.json")
    ? undefined
    : await readManifest(deps, target, target.headSha, "package.json");
  // 上書きを読む `package.json`。ワークスペースでは、直下の上書きだけが効くので、直下も見る。
  const rootFile =
    typeof root === "object" ? [{ path: "package.json", manifest: root }] : [];
  if (root === "unread" && !unread.includes("package.json")) {
    unread.push("package.json");
  }
  const updates = merged.map(({ update, paths: changedIn }) => {
    const own = files.filter(({ path }) => changedIn.includes(path));
    const top = files.filter(({ path }) => path === "package.json");
    return factOf(deps.ranges, update, {
      own,
      overriding: [...new Set([...own, ...top, ...rootFile])],
      records,
    });
  });
  return { updates, unread, uncheckedPeers: uncheckedPeersOf(files, records) };
}

// 前と後の範囲が、同じ1つの版を名指ししているか。
function namesSameVersion(
  ranges: PackageRanges,
  update: DependencyUpdate,
): boolean {
  const before = ranges.named(update.before);
  return before !== undefined && before === ranges.named(update.after);
}

// 決めたコミットの時点の `package.json` を読む。git が読めなければ、ログに残す。
async function readManifest(
  deps: Deps,
  { repository }: Target,
  sha: string,
  path: string,
): Promise<ManifestRead> {
  try {
    const read = await deps.git.readTreeFile(
      repository,
      sha,
      path,
      DEPENDENCY_FILE_MAX_BYTES,
    );
    if (read.kind === "absent") return "absent";
    if (read.kind !== "text") return "unread";
    return readDependencyManifest(read.text) ?? "unread";
  } catch (error) {
    deps.logError(
      `Failed to read ${path} in ${repository} for the dependency updates:`,
      error,
    );
    return "unread";
  }
}

type MergedUpdate = {
  readonly update: DependencyUpdate;
  readonly paths: readonly string[];
};

// 複数のファイルの同じ変更を1つにまとめ、メジャーの版が変わるもの、変わるか分からないもの、変わらないものの順に並べる。
function mergeUpdates(
  ranges: PackageRanges,
  files: readonly ChangedFile[],
): readonly MergedUpdate[] {
  const merged = new Map<
    string,
    { update: DependencyUpdate; paths: string[] }
  >();
  for (const { path, updates } of files) {
    for (const update of updates) {
      const key = JSON.stringify([
        update.name,
        update.target,
        update.before,
        update.after,
      ]);
      const known = merged.get(key);
      if (known === undefined) merged.set(key, { update, paths: [path] });
      else known.paths.push(path);
    }
  }
  const rank = ({ update }: MergedUpdate): number => {
    const before = ranges.major(update.before);
    const after = ranges.major(update.after);
    if (before === undefined || after === undefined) return 1;
    return before === after ? 2 : 0;
  };
  return [...merged.values()].toSorted((a, b) => rank(a) - rank(b));
}

// 問い合わせるパッケージ1つ。同じ名前は、範囲をまとめて1回だけ問い合わせる。
type Query = {
  readonly name: string;
  readonly ranges: string[];
  readonly directories: string[];
};

/** 依存と範囲から、記録を読んだ結果と、その範囲の版の中身を引く。 */
type Records = (dependency: Pick<AddedPackage, "target" | "range">) => {
  readonly outcome: RecordOutcome;
  readonly manifest: PackageManifest | null;
};

// 版を変えた依存を先に、続けて、同じファイルのほかの直接の依存の記録を読む。
async function readRecords(
  deps: Deps,
  target: Target,
  files: readonly ChangedFile[],
  merged: readonly MergedUpdate[],
  signal: AbortSignal,
): Promise<Records> {
  const queries = new Map<string, Query>();
  const add = (name: string, range: string, directories: readonly string[]) => {
    const query = queries.get(name) ?? { name, ranges: [], directories: [] };
    queries.set(name, query);
    if (!query.ranges.includes(range)) query.ranges.push(range);
    query.directories.push(...directories);
  };
  for (const { update, paths } of merged) {
    if (update.remote) continue;
    add(update.target, update.before, paths.map(directoryOf));
    add(update.target, update.after, paths.map(directoryOf));
  }
  // メジャーの版が変わる依存のあるファイルから、順に照らす。
  const ordered = [
    ...new Set(
      merged
        .filter(({ update }) => !update.remote)
        .flatMap(({ paths }) => files.filter((f) => paths.includes(f.path))),
    ),
  ];
  for (const { path, manifest } of ordered) {
    for (const dependency of directDependencies(manifest)) {
      if (dependency.remote === undefined) {
        add(dependency.target, dependency.range, [directoryOf(path)]);
      }
    }
  }
  const outcomes = await lookUp(deps, target, [...queries.values()], signal);
  return ({ target: name, range }) => {
    const outcome = outcomes.get(name) ?? { kind: "outside_registry" };
    const index = queries.get(name)?.ranges.indexOf(range) ?? -1;
    return {
      outcome,
      manifest:
        outcome.kind === "found" ? (outcome.versions[index] ?? null) : null,
    };
  };
}

// 送ってよい名前だけを、数の上限まで問い合わせる。
async function lookUp(
  deps: Deps,
  target: Target,
  queries: readonly Query[],
  signal: AbortSignal,
): Promise<ReadonlyMap<string, RecordOutcome>> {
  const { registry } = deps;
  if (registry === null || queries.length === 0) {
    return new Map(
      queries.map(({ name }) => [
        name,
        { kind: "not_sent", reason: "resumed" },
      ]),
    );
  }
  const directories = queries.flatMap((query) => query.directories);
  const rulesAt = (sha: string) =>
    readRegistryRules(deps, target.repository, sha, directories);
  const [atHead, atTrusted] = await Promise.all([
    rulesAt(target.headSha),
    rulesAt(deps.trustedSha),
  ]);
  const outcomes = new Map<string, RecordOutcome>();
  const toLook: Query[] = [];
  for (const query of queries) {
    const decision = decideRegistryAcross(atHead, atTrusted, query.name);
    if (!isRegistryPackageName(query.name)) {
      outcomes.set(query.name, { kind: "unknown", reason: "invalid_name" });
    } else if (decision !== "send") {
      outcomes.set(query.name, { kind: "not_sent", reason: decision });
    } else if (toLook.length < MAX_LOOKED_UP_PACKAGES) {
      toLook.push(query);
    } else {
      outcomes.set(query.name, { kind: "not_looked_up" });
    }
  }
  const results = await mapLimited(toLook, LOOKUP_CONCURRENCY, (query) =>
    lookUpOne(deps.logError, registry, query, signal),
  );
  for (const [name, outcome] of results) outcomes.set(name, outcome);
  return outcomes;
}

// レジストリは投げない約束だが、投げても、ほかの依存を巻き込まない。
async function lookUpOne(
  logError: Deps["logError"],
  registry: Pick<PackageRegistry, "readRecord">,
  { name, ranges }: Query,
  signal: AbortSignal,
): Promise<readonly [string, RecordOutcome]> {
  // 期限を過ぎた後は、残りの問い合わせを始めない。
  if (signal.aborted) return [name, { kind: "unknown", reason: "timeout" }];
  try {
    return [name, await registry.readRecord(name, ranges, signal)];
  } catch (error) {
    logError(`Failed to look up ${name} on the npm registry:`, error);
    return [name, { kind: "unknown", reason: "network" }];
  }
}

// 版を変えた依存1つの事実をまとめる。
function factOf(
  ranges: PackageRanges,
  update: DependencyUpdate,
  context: {
    /** この変更を書いたファイル。 */
    readonly own: readonly ChangedFile[];
    /** 上書きを読むファイル。 */
    readonly overriding: readonly Pick<ChangedFile, "path" | "manifest">[];
    readonly records: Records;
  },
): DependencyUpdateFact {
  const { target, before, after } = update;
  const { outcome, manifest: to } = update.remote
    ? { outcome: { kind: "outside_registry" } as const, manifest: null }
    : context.records({ target, range: after });
  const from = update.remote
    ? null
    : context.records({ target, range: before }).manifest;
  // レジストリを読めなくても、宣言が版を名指ししていれば、その版で照らす。
  const peerVersion = update.remote
    ? null
    : (to?.version ?? ranges.named(after) ?? null);
  const peers = new Map<string, PeerConflict>();
  for (const { manifest } of peerVersion === null ? [] : context.own) {
    for (const dependency of directDependencies(manifest)) {
      if (dependency.name === update.name) continue;
      const conflict = peerConflictOf(
        ranges,
        update.name,
        peerVersion ?? "",
        dependency,
        context.records,
      );
      if (conflict !== undefined) {
        peers.set(`${conflict.name}\0${conflict.version}`, conflict);
      }
    }
  }
  return {
    ...update,
    paths: context.own.map(({ path }) => path),
    outcome,
    from,
    to,
    peerVersion,
    overrides: context.overriding.flatMap(({ path, manifest }) =>
      overrideConflicts(manifest, update, (a, b) => ranges.overlaps(a, b)).map(
        (conflict) => ({
          ...conflict,
          path,
        }),
      ),
    ),
    peers: [...peers.values()],
  };
}

// ほかの直接の依存1つの `peerDependencies` が、後の版を含まなければ、その事実を返す。
function peerConflictOf(
  ranges: PackageRanges,
  name: string,
  version: string,
  dependency: AddedPackage,
  records: Records,
): PeerConflict | undefined {
  if (dependency.remote !== undefined) return undefined;
  const { outcome, manifest } = records(dependency);
  const range = manifest?.peers.get(name);
  if (manifest === null || range === undefined) return undefined;
  const included = ranges.includes(range, version);
  if (included === true) return undefined;
  const latest = outcome.kind === "found" ? outcome.latest : null;
  const latestRange = latest?.peers.get(name);
  return {
    name: dependency.name,
    version: manifest.version,
    range,
    certain: included === false,
    latest:
      latest === null
        ? null
        : {
            version: latest.version,
            range: latestRange ?? null,
            includes:
              latestRange === undefined
                ? undefined
                : ranges.includes(latestRange, version),
          },
  };
}

// `peerDependencies` を読めなかった、直接の依存。同じ名前とわけは1つにまとめる。
function uncheckedPeersOf(
  files: readonly ChangedFile[],
  records: Records,
): DependencyUpdateCheck["uncheckedPeers"] {
  const unchecked = new Map<string, { name: string; reason: string }>();
  for (const { manifest, updates } of files) {
    // 照らす後の版がないファイルでは、`peerDependencies` を読む相手がいない。
    if (updates.every((update) => update.remote)) continue;
    for (const dependency of directDependencies(manifest)) {
      const { outcome, manifest: found } =
        dependency.remote === undefined
          ? records(dependency)
          : {
              outcome: { kind: "outside_registry" } as const,
              manifest: null,
            };
      // 1つだけ版を変えた依存は、自分とは照らさない。
      const alone = updates.every((update) => update.name === dependency.name);
      if (found !== null || alone) continue;
      const reason = recordGapText(outcome);
      unchecked.set(`${dependency.name}\0${reason}`, {
        name: dependency.name,
        reason,
      });
    }
  }
  return [...unchecked.values()];
}
