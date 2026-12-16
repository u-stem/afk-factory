import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import {
  bunfigFacts,
  mergeRegistryFacts,
  NO_REGISTRY_FACTS,
  npmrcFacts,
  type RegistryRules,
} from "@/server/domain/registry-config";

/** 読むレジストリの設定のファイル1つの大きさの上限(バイト)。超えたファイルは、読めなかったものとして扱う。 */
export const REGISTRY_CONFIG_MAX_BYTES = 256 * 1024;

/** 設定のファイルを読むフォルダの数の上限。リポジトリ直下を含む。超えたときは、読めなかったものとして扱う。 */
export const MAX_REGISTRY_CONFIG_DIRS = 60;

type Deps = {
  readonly git: Pick<GitWorkspace, "readFile">;
  /** TOML を読む。読めなければ投げる。 */
  readonly parseToml: (text: string) => unknown;
  readonly logError: (message: string, error: unknown) => void;
};

/**
 * リポジトリの設定が決めている、パッケージを引くレジストリを読む。
 *
 * 足した依存の名前を、公開のレジストリに送ってよいかを決めるために使う(`decideRegistry`)。
 * 読むのは、リポジトリ直下と、変わった `package.json` のフォルダにある `.npmrc` と `bunfig.toml` である。
 * コミットの時点の中身を、複製から直接読む。作業のフォルダは使わない。
 * 読むのは、レジストリの URL だけで、認証の情報は値に残さない。
 *
 * 設定のファイルがあるのに読めないときは、`unreadable` を返す。
 * 読めないのは、git が読めなかったときと、大きさが上限(`REGISTRY_CONFIG_MAX_BYTES`)を超えたときと、TOML として読めないときと、形が分からないときと、フォルダの数が上限(`MAX_REGISTRY_CONFIG_DIRS`)を超えたときである。
 * 確かめられないものは、送らないため。git が読めなかったことと、TOML として読めなかったことだけを、ログに残す。
 *
 * @param deps 複製のファイルを読む git と、TOML を読む関数と、ログに残す関数。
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
  const unique = [...new Set(["", ...directories])];
  if (unique.length > MAX_REGISTRY_CONFIG_DIRS) return { kind: "unreadable" };
  let facts = NO_REGISTRY_FACTS;
  for (const directory of unique) {
    for (const name of [".npmrc", "bunfig.toml"]) {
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
) {
  let text: string | undefined;
  try {
    text = await deps.git.readFile(repository, head, path);
  } catch (error) {
    deps.logError(
      `Failed to read ${path} in ${repository} for the dependency check:`,
      error,
    );
    return undefined;
  }
  if (text === undefined) return NO_REGISTRY_FACTS;
  if (text.length > REGISTRY_CONFIG_MAX_BYTES) return undefined;
  if (path.endsWith(".npmrc")) return npmrcFacts(text);
  try {
    return bunfigFacts(deps.parseToml(text));
  } catch (error) {
    deps.logError(
      `Failed to parse ${path} in ${repository} for the dependency check:`,
      error,
    );
    return undefined;
  }
}
