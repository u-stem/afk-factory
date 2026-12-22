import type {
  GitWorkspace,
  TreeFileRead,
} from "@/server/application/ports/git-workspace";
import {
  bunfigFacts,
  mergeRegistryFacts,
  NO_REGISTRY_FACTS,
  npmrcFacts,
  type RegistryFacts,
  type RegistryRules,
  yarnrcFacts,
} from "@/server/domain/registry-config";

/** 読むレジストリの設定のファイル1つの大きさの上限(バイト数)。超えたファイルは、読めなかったものとして扱う。 */
export const REGISTRY_CONFIG_MAX_BYTES = 256 * 1024;

/** 設定のファイルを読むフォルダの数の上限。リポジトリ直下を含む。超えたときは、読めなかったものとして扱う。 */
export const MAX_REGISTRY_CONFIG_DIRS = 60;

type Deps = {
  readonly git: Pick<GitWorkspace, "readTreeFile">;
  /** TOML を読む。読めなければ投げる。 */
  readonly parseToml: (text: string) => unknown;
  /** YAML を読む。読めなければ投げる。 */
  readonly parseYaml: (text: string) => unknown;
  readonly logError: (message: string, error: unknown) => void;
};

// フォルダと、リポジトリ直下までのすべての祖先。`a/b` なら、`""`、`a`、`a/b`。
function withAncestors(directory: string): readonly string[] {
  const parts = directory === "" ? [] : directory.split("/");
  return ["", ...parts.map((_, index) => parts.slice(0, index + 1).join("/"))];
}

/**
 * リポジトリの設定が決めている、パッケージを引くレジストリを読む。
 *
 * 足した依存の名前を、公開のレジストリに送ってよいかを決めるために使う(`decideRegistry`)。
 * 読むのは、リポジトリ直下から、足した依存のある `package.json` のフォルダまでの、すべてのフォルダにある `.npmrc`、`bunfig.toml`、`.yarnrc.yml` である。
 * 間のフォルダの設定も、その下の `package.json` の依存に効きうるため、読む。
 * コミットの時点の中身を、複製から直接読む(`readTreeFile`)。作業のフォルダは使わない。
 * 読むのはレジストリの URL だけで、認証の情報は値に残さない。
 *
 * 設定のファイルがあるのに読めないときは、`unreadable` を返す。
 * 読めないのは、次のときである。
 * - 普通のファイルでない(シンボリックリンク、サブモジュール、フォルダ)
 * - 大きさが上限(`REGISTRY_CONFIG_MAX_BYTES` バイト)を超える
 * - バイナリである
 * - git が読めなかった
 * - TOML か YAML として読めない、または形が分からない
 * - フォルダの数が上限(`MAX_REGISTRY_CONFIG_DIRS`)を超える
 * 確かめられないものは、送らないため。git が読めなかったことと、TOML か YAML として読めなかったことだけを、ログに残す。
 *
 * @param deps 複製のファイルを読む git と、TOML と YAML を読む関数と、ログに残す関数。
 * @param repository GitHub の `owner/name`。
 * @param head 読む時点のコミット。
 * @param directories `package.json` のあるフォルダ。リポジトリ直下は `""`。直下は、含めなくても読む。
 * @returns レジストリの設定。
 */
export async function readRegistryRules(
  deps: Deps,
  repository: string,
  head: string,
  directories: readonly string[],
): Promise<RegistryRules> {
  const unique = [...new Set(["", ...directories].flatMap(withAncestors))];
  if (unique.length > MAX_REGISTRY_CONFIG_DIRS) return { kind: "unreadable" };
  let facts = NO_REGISTRY_FACTS;
  for (const directory of unique) {
    for (const name of [".npmrc", "bunfig.toml", ".yarnrc.yml"]) {
      const path = directory === "" ? name : `${directory}/${name}`;
      const read = await readFacts(deps, repository, head, path);
      if (read === undefined) return { kind: "unreadable" };
      facts = mergeRegistryFacts(facts, read);
    }
  }
  return { kind: "read", ...facts };
}

// 1つの設定のファイルから、事実を読む。ファイルがなければ、事実はない。読めなければ undefined。
async function readFacts(
  deps: Deps,
  repository: string,
  head: string,
  path: string,
): Promise<RegistryFacts | undefined> {
  let read: TreeFileRead;
  try {
    read = await deps.git.readTreeFile(
      repository,
      head,
      path,
      REGISTRY_CONFIG_MAX_BYTES,
    );
  } catch (error) {
    deps.logError(
      `Failed to read ${path} in ${repository} for the dependency check:`,
      error,
    );
    return undefined;
  }
  if (read.kind === "absent") return NO_REGISTRY_FACTS;
  if (read.kind !== "text") return undefined;
  if (path.endsWith(".npmrc")) return npmrcFacts(read.text);
  try {
    return path.endsWith(".yarnrc.yml")
      ? yarnrcFacts(deps.parseYaml(read.text))
      : bunfigFacts(deps.parseToml(read.text));
  } catch (error) {
    deps.logError(
      `Failed to parse ${path} in ${repository} for the dependency check:`,
      error,
    );
    return undefined;
  }
}
