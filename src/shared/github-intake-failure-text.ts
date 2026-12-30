import type { GithubIntake } from "@/shared/api-types";
import {
  GH_QUERY_FAILURE_TEXTS,
  GH_TOKEN_REJECTED_TEXT,
} from "@/shared/gh-failure-text";

/** 読み込みで読めなかったもの1つと、その理由。 */
export type GithubIntakeFailure = GithubIntake["issues"]["failures"][number];

type GithubIntakeFailureReason = GithubIntakeFailure["reason"];

/**
 * 読めなかった理由の文。画面の「同期」のツールチップと、`afktory intake` が使う。
 *
 * gh やエージェントの文は出さず、理由の種類ごとに、この決まった文だけを出す。
 * 文の終わりの「。」は付けない。
 */
export const GITHUB_INTAKE_FAILURE_TEXTS = {
  ...GH_QUERY_FAILURE_TEXTS,
  gh_unauthenticated: "gh が GitHub にログインしていません",
  gh_token_rejected: GH_TOKEN_REJECTED_TEXT,
  repository_unreadable: "リポジトリが見つからないか、読む権限がありません",
  other_repository: "登録したものと別のリポジトリが応答しました",
  not_reached: "問い合わせの回数が上限に達したので、この回は読んでいません",
  label_prefix_invalid: "ラベルの接頭辞が決まりに合わないので、読んでいません",
  unexpected_error: "読む途中で、思わぬ誤りが起きました",
} as const satisfies Record<GithubIntakeFailureReason, string>;

/**
 * 読めなかったもの1つを、どれが、なぜ読めなかったかの1文にする。
 *
 * @param failure 読めなかったもの。
 * @returns リポジトリは `owner/name: 理由`、プロダクトは `プロダクト「名前」: 理由`。回そのものが止まったときは、理由だけ。
 */
export function githubIntakeFailureText(failure: GithubIntakeFailure): string {
  const reason = GITHUB_INTAKE_FAILURE_TEXTS[failure.reason];
  switch (failure.target) {
    case "repository":
      return `${failure.name}: ${reason}`;
    case "product":
      return `プロダクト「${failure.name}」: ${reason}`;
    case "round":
      return reason;
  }
}

/**
 * 読めなかったものを、先頭から `limit` 件だけ文にし、残りの件数を添える。
 *
 * @param failures 読めなかったもの。並びの順に出す。
 * @param limit 文にする件数の上限。
 * @returns 1件ずつの文。上限を超えた分は、最後の `ほかN件` の1行にまとめる。
 */
export function githubIntakeFailureLines(
  failures: readonly GithubIntakeFailure[],
  limit: number,
): readonly string[] {
  const rest = failures.length - limit;
  return [
    ...failures.slice(0, limit).map(githubIntakeFailureText),
    ...(rest > 0 ? [`ほか${rest}件`] : []),
  ];
}

/**
 * いくつかの種類の、読めなかったものを、1つの並びにまとめる。
 *
 * Issue と PR が、同じリポジトリを同じ理由で読めなかったときは、1つにする。
 *
 * @param lists 種類ごとの、読めなかったもの。
 * @returns 最初に出た順に並べた、重ならない読めなかったもの。
 */
export function mergeGithubIntakeFailures(
  lists: readonly (readonly GithubIntakeFailure[])[],
): readonly GithubIntakeFailure[] {
  const seen = new Set<string>();
  const merged: GithubIntakeFailure[] = [];
  for (const failure of lists.flat()) {
    const key = JSON.stringify([
      failure.target,
      failure.target === "round" ? null : failure.name,
      failure.reason,
    ]);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(failure);
  }
  return merged;
}
