import { join } from "node:path";

import { createReleaseGit } from "./git";
import { planRelease, type ReleasePlan } from "./plan";

// このファイルは、依存を入れない(`bun install` をしない)ワークフローの手順でも動く。外部のパッケージは import しない。
// コミットの完全な ID。`git` の引数に渡すので、形を確かめる(`-` で始まる値を、オプションに読ませない)。
const FULL_SHA = /^[0-9a-f]{40}$/;

/**
 * リリースのタグを決める。
 *
 * @param root チェックアウトの絶対パス。履歴とタグを、すべて取ってあること。
 * @param env 環境変数。`GITHUB_SHA` に、リリースするコミットを渡す。
 * @returns タグの名前と、そのコミットがすでにタグを持っているか。作らないときは、比べた前のタグ。
 */
export async function runRelease(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<ReleasePlan> {
  const sha = env["GITHUB_SHA"];
  if (sha === undefined || !FULL_SHA.test(sha)) {
    throw new Error("GITHUB_SHA must be the full id of a commit.");
  }
  let packageVersion: string;
  try {
    const parsed: unknown = JSON.parse(
      await Bun.file(join(root, "package.json")).text(),
    );
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("version" in parsed) ||
      typeof parsed.version !== "string"
    ) {
      throw new TypeError("it has no version");
    }
    packageVersion = parsed.version;
  } catch (error) {
    throw new Error(
      `Could not read the version of package.json: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return planRelease(createReleaseGit(root, env), sha, packageVersion);
}

/**
 * 計画を、ワークフローの `GITHUB_OUTPUT` に書く行にする。
 *
 * 作らないことは、空のタグではなく、`skip` で伝える。タグを決められなかった失敗と、見分けるためである。
 *
 * @param plan 決めた計画。
 */
export function outputOf(plan: ReleasePlan): string {
  return plan.tag === null ? "skip=true\n" : `tag=${plan.tag}\n`;
}
