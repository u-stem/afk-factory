import type {
  ProductStageExtensions,
  StageExtensions,
} from "@/server/domain/extension";
import type { RunPlaceKind } from "@/server/domain/run-place";

// 1つの種類で、名前を挙げる数。残りは、数だけを書く。
const MAX_NAMES = 5;

function named(part: string, names: readonly string[]): readonly string[] {
  if (names.length === 0) return [];
  const more = names.length - MAX_NAMES;
  return [
    `${part} ${names.slice(0, MAX_NAMES).join(", ")}${more > 0 ? ` and ${more} more` : ""}`,
  ];
}

// フックを持つまま渡す skill。作業するリポジトリが同じ名前の skill で置き換えたものは、フックのないほうを渡すので、除く。
function skillsWithHooksOf(
  stages: readonly (StageExtensions | ProductStageExtensions)[],
): readonly string[] {
  const replaced = new Set(
    stages
      .filter(({ stage }) => stage === "repository")
      .flatMap(({ skills }) => skills.map(({ name }) => name)),
  );
  return stages
    .flatMap(
      ({ skillsWithHooks = [] }: Partial<ProductStageExtensions>) =>
        skillsWithHooks,
    )
    .filter((name) => !replaced.has(name));
}

/**
 * Codex で動かす実行が使うもののうち、まだ Codex に渡せないものを挙げる。
 *
 * 1つでもあれば、実行を始めない。足りないまま作業させると、リポジトリが頼ることを、黙って飛ばすため。
 * 許可の規則(`allow`)は挙げない。Codex では、囲いの中のコマンドに、許可が要らないため。
 *
 * @param place 実行のコマンドを動かす場所。
 * @param stages 重ねる前の、本体と拡張の段。
 * @returns 渡せないものの、短い英語の名前。すべて渡せれば空。
 */
export function codexGapsOf(
  place: RunPlaceKind,
  stages: readonly (StageExtensions | ProductStageExtensions)[],
): readonly string[] {
  // 本体の MCP サーバーは、渡せる。本体の禁止の規則は、囲いと、渡す環境変数が、代わりに守る。
  const added = stages.filter(({ stage }) => stage !== "factory");
  const namesOf = (items: readonly { readonly name: string }[]) =>
    items.map(({ name }) => name);
  return [
    ...(place === "sandbox" ? ["the VM for Docker"] : []),
    ...(place === "mac" ? ["commands without the confinement"] : []),
    ...named("the sub-agents", namesOf(stages.flatMap(({ agents }) => agents))),
    ...named(
      "the MCP servers",
      added.flatMap(({ mcpServers }) => Object.keys(mcpServers)),
    ),
    ...(stages.some((stage) => "hooks" in stage && stage.hooks === true)
      ? ["the hooks of the product extension"]
      : []),
    ...named("the hooks of the skills", skillsWithHooksOf(stages)),
    ...named(
      "the deny rules",
      added.flatMap(({ deny }) => deny),
    ),
  ];
}
