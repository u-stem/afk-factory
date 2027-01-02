import { isAbsolute, join } from "node:path";

// サーバーが、PATH で探す道具。名前だけで呼ぶので、PATH にないと、起動した後で黙って失敗する。
// 足りなければ断る道具。エージェントと GitHub の操作と、複製に使う。
const REQUIRED_TOOLS = ["claude", "gh", "git"] as const;
// なくても動くが、機能が欠ける道具。秘密の検査、スリープの防止、プロセスの確認に使う。
const OPTIONAL_TOOLS = ["betterleaks", "caffeinate", "ps"] as const;
// エージェントの PATH でも、見つかるべき道具。エージェントが、自分で動かす。
const AGENT_TOOLS = ["claude", "git"] as const;

// mise がツールの版ごとに入れるフォルダ。
// `src/server/infrastructure/agent/agent-env.ts` の `MISE_INSTALLS` の写しで、食い違いは `definition-parity.small.test.ts` が見つける。
const MISE_INSTALLS = "/mise/installs/";

/**
 * エージェントに渡る PATH を求める。
 *
 * サーバーは、エージェントの PATH から、絶対パスでない要素と、mise の `installs` の下の要素を外す。
 * ここでは、その決め方の写しを使い、外した後でも道具が見つかるかを確かめる。
 *
 * @param path サーバーの PATH。
 */
export function agentPath(path: string): string {
  return path
    .split(":")
    .filter((entry) => entry.startsWith("/") && !entry.includes(MISE_INSTALLS))
    .join(":");
}

// mise の `installs` の下のパスから、道具のフォルダ(`…/mise/installs/<道具>/`)を取り出す。ほかのパスでは undefined。
function toolFolder(entry: string): string | undefined {
  const at = entry.indexOf(MISE_INSTALLS);
  if (at === -1) return undefined;
  const end = entry.indexOf("/", at + MISE_INSTALLS.length);
  return end === -1 ? undefined : entry.slice(0, end + 1);
}

/**
 * PATH の中の、mise の道具のフォルダを、今の版のものに差し替える。
 *
 * サービスの PATH は、入れたシェルのものを写すので、道具の版がフォルダの名前に残る。
 * 差し替えるのは、`binPaths` にある道具だけで、順は変えない。新しい道具は足さない。
 *
 * @param path サービスの PATH。
 * @param binPaths mise が答えた、今の版の道具のフォルダ(`mise bin-paths`)。
 * @returns 差し替えた PATH。変わるものがなければ、同じ文字列。
 */
export function refreshToolPaths(
  path: string,
  binPaths: readonly string[],
): string {
  const current = Map.groupBy(binPaths, toolFolder);
  const placed = new Set<string>();
  return path
    .split(":")
    .flatMap((entry) => {
      const folder = toolFolder(entry);
      if (folder === undefined) return [entry];
      const latest = current.get(folder);
      if (latest === undefined) return [entry];
      if (placed.has(folder)) return [];
      placed.add(folder);
      return latest;
    })
    .join(":");
}

/**
 * PATH から、実行できる道具を探す。
 *
 * 空の要素と、相対パスの要素は、見ない。サービスの作業のフォルダは、シェルのものと違うため。
 *
 * @param name 道具の名前。
 * @param path PATH。
 * @param isExecutable 絶対パスが、実行できるファイルかを答える関数。
 * @returns 最初に見つかった絶対パス。なければ undefined。
 */
export async function findTool(
  name: string,
  path: string,
  isExecutable: (path: string) => Promise<boolean>,
): Promise<string | undefined> {
  for (const entry of path.split(":")) {
    if (!isAbsolute(entry)) continue;
    const candidate = join(entry, name);
    if (await isExecutable(candidate)) return candidate;
  }
  return undefined;
}

/** `checkTools` の結果。 */
export type ToolReport = {
  /** 必要なのに、PATH にない道具。 */
  readonly missing: readonly string[];
  /** PATH にあるが、エージェントの PATH では見つからない道具。 */
  readonly missingForAgents: readonly string[];
  /** なくても動くが、機能が欠ける道具。 */
  readonly warnings: readonly string[];
};

/**
 * サーバーが使う道具が、PATH にあるかを確かめる。
 *
 * @param path サービスに書く PATH。
 * @param isExecutable 絶対パスが、実行できるファイルかを答える関数。
 */
export async function checkTools(
  path: string,
  isExecutable: (path: string) => Promise<boolean>,
): Promise<ToolReport> {
  const forAgents = agentPath(path);
  const missing: string[] = [];
  for (const name of REQUIRED_TOOLS) {
    if ((await findTool(name, path, isExecutable)) === undefined) {
      missing.push(name);
    }
  }
  const missingForAgents: string[] = [];
  for (const name of AGENT_TOOLS) {
    if (missing.includes(name)) continue;
    if ((await findTool(name, forAgents, isExecutable)) === undefined) {
      missingForAgents.push(name);
    }
  }
  const warnings: string[] = [];
  for (const name of OPTIONAL_TOOLS) {
    if ((await findTool(name, path, isExecutable)) === undefined) {
      warnings.push(name);
    }
  }
  return { missing, missingForAgents, warnings };
}
