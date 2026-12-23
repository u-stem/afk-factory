import type { GhFailure } from "@/server/domain/gh-failure";
import {
  EXIT_AUTH_REQUIRED,
  EXIT_FAILED,
  EXIT_OK,
  HTTP_UNAUTHORIZED,
  NETWORK_TEXT,
  parseJson,
  RATE_LIMIT_TEXT,
} from "@/server/infrastructure/gh/gh-outcome";
import type { CommandResult } from "@/server/infrastructure/process/spawn-command";

/**
 * `gh api <REST のパス>` を1回動かした結果を読み替えた答え。
 *
 * `body` は、標準出力を JSON として読んだもの。
 * `unreadable` は、GitHub が HTTP の 4xx で断ったこと。401 と回数の上限は除く。
 * `failed` は、問い合わせられなかった理由。
 */
export type RestAnswer =
  | { readonly kind: "body"; readonly body: unknown }
  | { readonly kind: "unreadable" }
  | { readonly kind: "failed"; readonly failure: GhFailure };

/** 平文を返す REST のパスの答え。`text` は、標準出力のまま。ほかは `RestAnswer` と同じである。 */
export type RestTextAnswer =
  | { readonly kind: "text"; readonly text: string }
  | Exclude<RestAnswer, { readonly kind: "body" }>;

// 401 と回数の上限を除く、HTTP の 4xx の標準エラーの文。リポジトリの側の答えなので、読めなかった設定として記録し、人に判断を任せる。
// 権限が足りない(403)、見つからない(404)のほか、400、410、422、451 なども含む。401 と回数の上限は、先に見分けて除く。
// gh 2.108.0 は `gh: <message> (HTTP 404)` と出し、文のない答えでは `gh: HTTP 404` と出す。括弧を付けずに両方に当てる。
const HTTP_CLIENT_ERROR = /\bHTTP 4\d\d\b/;

// 2つ目の回数の上限は、403 のほかに 429 でも返る。
const HTTP_TOO_MANY_REQUESTS = "HTTP 429";

const UNREADABLE_ANSWER = { kind: "unreadable" } as const;

function failed(failure: GhFailure) {
  return { kind: "failed", failure } as const;
}

/**
 * `gh api` の REST の結果を、平文か、読めないことか、失敗の種類に読み替える。
 *
 * GraphQL の見分け(`judgeGraphql`)とは分ける。REST の誤りは、本文の `errors` ではなく、HTTP の状態で返るため。
 * 失敗は、標準エラーの文だけで見分ける。gh は、HTTP の誤りでも GitHub の本文を標準出力に出すため、標準出力は見ない。
 * 標準エラーの文で、トークン、回数の上限、ほかの 4xx、ネットワークの順に見分ける。
 * 回数の上限を、ほかの 4xx より先に見る。GitHub は、回数の上限も HTTP 403 か 429 で返すため。
 * 標準エラーの形が変わって見分けられなければ、`gh_unexpected` になる。
 *
 * @param result gh を動かした結果。
 * @param envToken gh に環境変数のトークンを渡したか(`usesEnvToken`)。
 * @returns 平文か、読めないことか、失敗の種類。
 */
export function judgeRestText(
  result: CommandResult,
  envToken: boolean,
): RestTextAnswer {
  if (result === "not_started") return failed("gh_missing");
  if (result === "stopped") return failed("gh_timeout");
  if (result.exitCode === EXIT_AUTH_REQUIRED) {
    return failed("gh_unauthenticated");
  }
  if (result.exitCode === EXIT_OK) {
    return { kind: "text", text: result.stdout };
  }
  if (result.exitCode !== EXIT_FAILED) return failed("gh_unexpected");
  const { stderr } = result;
  if (stderr.includes(HTTP_UNAUTHORIZED)) {
    return failed(envToken ? "gh_token_rejected" : "gh_unauthenticated");
  }
  if (RATE_LIMIT_TEXT.test(stderr) || stderr.includes(HTTP_TOO_MANY_REQUESTS)) {
    return failed("gh_rate_limited");
  }
  if (HTTP_CLIENT_ERROR.test(stderr)) return UNREADABLE_ANSWER;
  if (NETWORK_TEXT.test(stderr)) return failed("gh_network");
  return failed("gh_unexpected");
}

/**
 * `gh api` の REST の結果を、JSON の本文か、読めないことか、失敗の種類に読み替える。
 *
 * 失敗の見分けは `judgeRestText` と同じである。JSON として読めない答えは `gh_unexpected` にする。
 *
 * @param result gh を動かした結果。
 * @param envToken gh に環境変数のトークンを渡したか(`usesEnvToken`)。
 * @returns 本文か、読めないことか、失敗の種類。
 */
export function judgeRest(
  result: CommandResult,
  envToken: boolean,
): RestAnswer {
  const answer = judgeRestText(result, envToken);
  if (answer.kind !== "text") return answer;
  const body = parseJson(answer.text);
  return body === undefined ? failed("gh_unexpected") : { kind: "body", body };
}
