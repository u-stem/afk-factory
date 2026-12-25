import { z } from "zod";

import { toOneLine } from "@/cli/lib/text";
import type { ServiceHost } from "@/cli/service/host";

// 更新の前に、CI での成功を確かめるジョブの名前。`.github/workflows/ci.yml` の `check` と同じ。
const CHECK_JOB = "check";

// そのジョブを動かす、GitHub Actions の slug。ほかのアプリが、同じ名前のチェックを報告しても、受けない。
const CHECK_APP = "github-actions";

// gh が GitHub に問い合わせる時間の上限(ミリ秒)。
const GH_TIMEOUT_MS = 30_000;

// GitHub の所有者とリポジトリの名前に使える文字。API のパスに入れるので、これ以外は受けない。
const NAME = "[A-Za-z0-9_.-]+";

// `origin` の URL の形。SSH の短い形、SSH の URL、HTTPS の3つ。
const ORIGIN_PATTERNS = [
  new RegExp(`^git@github\\.com:(${NAME})/(${NAME}?)(?:\\.git)?/?$`),
  new RegExp(
    `^ssh://git@github\\.com(?::\\d+)?/(${NAME})/(${NAME}?)(?:\\.git)?/?$`,
  ),
  new RegExp(
    `^https://(?:[^@/]+@)?github\\.com/(${NAME})/(${NAME}?)(?:\\.git)?/?$`,
  ),
] as const;

/** GitHub のリポジトリ。 */
export type Repository = {
  readonly owner: string;
  readonly name: string;
};

/**
 * `origin` の URL から、GitHub のリポジトリを読む。
 *
 * @param url `git remote get-url origin` の出力。
 * @returns リポジトリ。github.com のものでなければ undefined。
 */
export function parseOrigin(url: string): Repository | undefined {
  for (const pattern of ORIGIN_PATTERNS) {
    const match = pattern.exec(url.trim());
    const owner = match?.[1];
    const name = match?.[2];
    if (owner !== undefined && name !== undefined) return { owner, name };
  }
  return undefined;
}

// `gh api` に、`--jq` で絞らせた答え。ジョブの名前と、結果だけである。
// `app` は、そのチェックを報告したアプリの名前(slug)。GitHub Actions のものだけを受ける。
const CheckRuns = z.array(
  z.object({
    name: z.string(),
    conclusion: z.string().nullable(),
    app: z.string().nullable(),
  }),
);

/**
 * コミットの CI の結果。
 *
 * - `passed`: `check` のジョブが成功した
 * - `not-passed`: GitHub は答えたが、`check` が成功していない。理由を持つ
 * - `unavailable`: gh が動かないか、答えを読めない。確かめられなかった
 */
export type CheckVerdict =
  | { readonly kind: "passed" }
  | { readonly kind: "not-passed"; readonly reason: string }
  | { readonly kind: "unavailable" };

/**
 * コミットの CI で、`check` のジョブが成功したかを、GitHub に問い合わせる。
 *
 * リリースのタグは、`check` と `e2e` が通ってから付くが、手で付けることもできる。
 * 更新の前に、その場で確かめる。
 *
 * @param run 道具を動かす関数。
 * @param gh gh の絶対パス。
 * @param env gh に渡す環境変数のすべて。
 * @param repository GitHub のリポジトリ。
 * @param commit 完全なコミット(16進だけ)。
 */
export async function verifyCheck(
  run: ServiceHost["runTool"],
  gh: string,
  env: Readonly<Record<string, string>>,
  repository: Repository,
  commit: string,
): Promise<CheckVerdict> {
  const path = `repos/${repository.owner}/${repository.name}/commits/${commit}/check-runs?filter=latest&per_page=100`;
  const result = await run(
    [
      gh,
      "api",
      "--hostname",
      "github.com",
      path,
      "--jq",
      "[.check_runs[] | {name: .name, conclusion: .conclusion, app: .app.slug}]",
    ],
    { env, timeoutMs: GH_TIMEOUT_MS },
  );
  if (result?.code !== 0) return { kind: "unavailable" };
  let json: unknown;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    return { kind: "unavailable" };
  }
  const parsed = CheckRuns.safeParse(json);
  if (!parsed.success) return { kind: "unavailable" };
  // `check` の名前のジョブが複数あれば(再実行や、同じ名前のジョブ)、すべてが成功したときだけ通す。
  const checkRuns = parsed.data.filter(
    (entry) => entry.name === CHECK_JOB && entry.app === CHECK_APP,
  );
  if (checkRuns.length === 0) {
    return { kind: "not-passed", reason: `${CHECK_JOB} の結果がありません` };
  }
  const checkRun = checkRuns.find((entry) => entry.conclusion !== "success");
  if (checkRun === undefined) return { kind: "passed" };
  return {
    kind: "not-passed",
    reason:
      checkRun.conclusion === null
        ? `${CHECK_JOB} が終わっていません`
        : `${CHECK_JOB} が成功していません（${toOneLine(checkRun.conclusion)}）`,
  };
}
