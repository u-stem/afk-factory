import { z } from "zod";

import type { GhFailure } from "@/server/domain/gh-failure";
import type { CappedCommandResult } from "@/server/infrastructure/process/spawn-command";

/**
 * `gh auth status` に付ける引数。
 *
 * `--hostname` は、利用者が GitHub Enterprise にもログインしていても、そちらの状態を混ぜないため。
 * `--active` は、使うアカウントだけを確かめるため。
 * 同じホストに別のアカウントもあると、そのトークンが使えないだけで 1 で終わってしまう。
 * `--active` は gh 2.57.0 から使える。gh は PATH から探すので、それより古い gh では知らない引数として 1 で終わり、
 * ログインしていないと答えてしまう。mise.toml は 2.108.0 に固定している。
 */
export const AUTH_STATUS_ARGS = [
  "auth",
  "status",
  "--hostname",
  "github.com",
  "--active",
];

/** gh が成功したときの終了コード。gh 2.108.0 で確かめた。 */
export const EXIT_OK = 0;

/** gh が失敗したときの終了コード。HTTP の誤りも、これで終わる。gh 2.108.0 で確かめた。 */
export const EXIT_FAILED = 1;

/** 認証が要るときの終了コード(`gh help exit-codes`)。`gh api` は、ログインしていないと 4 で終わる。 */
export const EXIT_AUTH_REQUIRED = 4;

/**
 * gh に渡す環境変数に、github.com のトークン(`GH_TOKEN` か `GITHUB_TOKEN`)があるかを返す。
 *
 * gh は、空でないこの2つを、`gh auth login` で保存したトークンより優先して使う。
 *
 * @param env gh に渡す環境変数。
 */
export function usesEnvToken(
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  return [env.GH_TOKEN, env.GITHUB_TOKEN].some(
    (token) => token !== undefined && token !== "",
  );
}

/** `gh api graphql` を1回動かした結果を読み替えた答え。`body` は、標準出力を JSON として読んだもの。 */
export type GraphqlAnswer =
  | { readonly ok: true; readonly body: unknown }
  | { readonly ok: false; readonly failure: GhFailure };

/**
 * 1回の GraphQL の問い合わせ。変数は、文字列のまま渡す。
 *
 * `answerTypes` は、誤りでも失敗にせず、答えとして読む種類。省くと `NOT_FOUND` と `FORBIDDEN`。
 */
export type GraphqlCall = (
  query: string,
  variables: Readonly<Record<string, string>>,
  answerTypes?: ReadonlySet<string>,
) => Promise<GraphqlAnswer>;

// `gh api graphql` が、本文の `errors` の `type` に載せる値。gh は `type` を標準エラーに出さないので、標準出力の本文から読む。
const RATE_LIMITED_TYPE = "RATE_LIMITED";
// 失敗ではなく、答えとして読む種類。`NOT_FOUND` は、ID や名前で引いたものがないこと。
// `FORBIDDEN` は、組織がトークンを断ったこと(SAML SSO を許していないなど)。どちらも `data` は返り、断られたものは null になる。
const ANSWER_TYPES: ReadonlySet<string> = new Set(["NOT_FOUND", "FORBIDDEN"]);

/** HTTP の 401。gh 2.108.0 は `gh: <message> (HTTP 401)` と出し、`repo view` などは `HTTP 401: <message>` と出す。括弧を付けずに両方に当てる。 */
export const HTTP_UNAUTHORIZED = "HTTP 401";

/** 回数の上限の文。REST の `API rate limit exceeded`、2つ目の上限の `secondary rate limit` のどちらにも当たる。 */
export const RATE_LIMIT_TEXT = /rate limit/i;

/** HTTP の 429。回数の上限の文がなくても、回数の上限である。 */
export const HTTP_TOO_MANY_REQUESTS = "HTTP 429";

/** GitHub が HTTP の 4xx で断った文。gh 2.108.0 は `gh: <message> (HTTP 403)` と出す。401 と 429 にも当たるので、先に見分ける。 */
export const HTTP_REFUSED = /HTTP 4\d\d\b/;

/**
 * 書き込みが確かに断られたと言える、GraphQL の誤りの種類。権限がない、宛先がない、内容を受け付けない、トークンの範囲が足りない。
 *
 * すべての誤りがこの中にあるときだけ、断られたものとする。知らない種類は、サーバーの側の障害のように、書かれたかもしれない。
 */
export const REFUSING_TYPES: ReadonlySet<string> = new Set([
  "FORBIDDEN",
  "NOT_FOUND",
  "UNPROCESSABLE",
  "INSUFFICIENT_SCOPES",
]);

/**
 * GitHub につながらないときの文。名前を引けないときに gh 2.108.0 が出す文と、Go の接続のエラーの文。LC_ALL=C で訳させない。
 *
 * GitHub の側の障害(`gh: HTTP 502` など、5xx)も、答えが返らないものとしてここに含める。
 */
export const NETWORK_TEXT =
  /^error connecting to |dial tcp|i\/o timeout|TLS handshake timeout|connection refused|connection reset|no such host|HTTP 5\d\d\b/m;

const graphqlErrorsSchema = z.object({
  errors: z.array(z.object({ type: z.string().optional() })).optional(),
});

/**
 * gh の標準エラーの文から、失敗の種類を見分ける。トークン、回数の上限、ネットワークの順に見る。
 *
 * @param stderr 失敗した gh の標準エラー。
 * @param envToken gh に環境変数のトークンを渡したか(`usesEnvToken`)。
 * @returns 失敗の種類。見分けられなければ `gh_unexpected`。
 */
export function ghFailureOfText(stderr: string, envToken: boolean): GhFailure {
  if (stderr.includes(HTTP_UNAUTHORIZED)) {
    return envToken ? "gh_token_rejected" : "gh_unauthenticated";
  }
  if (RATE_LIMIT_TEXT.test(stderr)) return "gh_rate_limited";
  if (NETWORK_TEXT.test(stderr)) return "gh_network";
  return "gh_unexpected";
}

function graphqlFailure(failure: GhFailure): GraphqlAnswer {
  return { ok: false, failure };
}

/**
 * 文字列を JSON として読む。
 *
 * @param text gh の標準出力。
 * @returns 読んだ値。JSON として読めなければ undefined。
 */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// 本文の `errors` の `type` を並べる。`type` がなければ空文字にする。
// つながらないときは、本文がない。形を確かめると、契約の確かめ(`tools/contract/schema-issues.ts`)が、答えの形の誤りとして控えるので、渡さない。
function errorTypes(body: unknown): string[] {
  if (body === undefined) return [];
  return (
    graphqlErrorsSchema
      .safeParse(body)
      .data?.errors?.map((error) => error.type ?? "") ?? []
  );
}

/**
 * `gh api graphql` の結果を、答えか失敗の種類に読み替える。
 *
 * GraphQL のエラーでも、gh は 1 で終わり、本文を標準出力に出す。種類は本文の `errors` の `type` で見分ける。
 * エラーがすべて `NOT_FOUND` か `FORBIDDEN` なら、答えとして返す。
 * 引けなかったリポジトリや、組織に断られたリポジトリを、呼ぶ側が null で読むため。`data` がなければ、呼ぶ側の形の確かめで失敗になる。
 * それ以外は、標準エラーの文で、トークン、回数の上限、ネットワークの順に見分ける。
 *
 * @param result gh を動かした結果。
 * @param envToken gh に環境変数のトークンを渡したか(`usesEnvToken`)。
 * @param answerTypes 答えとして読む誤りの種類。省くと `NOT_FOUND` と `FORBIDDEN`。
 * @returns 本文を読んだ答えか、失敗の種類。
 */
export function judgeGraphql(
  result: CappedCommandResult,
  envToken: boolean,
  answerTypes: ReadonlySet<string> = ANSWER_TYPES,
): GraphqlAnswer {
  if (result === "not_started") return graphqlFailure("gh_missing");
  if (result === "stopped") return graphqlFailure("gh_timeout");
  // 出力が上限を超えたのは、時間切れではなく、読める大きさの答えが返らなかったことである。
  if (result === "too_large") return graphqlFailure("gh_unexpected");
  if (result.exitCode === EXIT_AUTH_REQUIRED) {
    return graphqlFailure("gh_unauthenticated");
  }
  const body = parseJson(result.stdout);
  if (result.exitCode === EXIT_OK) {
    return body === undefined
      ? graphqlFailure("gh_unexpected")
      : { ok: true, body };
  }
  if (result.exitCode !== EXIT_FAILED) return graphqlFailure("gh_unexpected");
  const types = errorTypes(body);
  if (types.includes(RATE_LIMITED_TYPE)) {
    return graphqlFailure("gh_rate_limited");
  }
  if (types.length > 0 && types.every((type) => answerTypes.has(type))) {
    return { ok: true, body };
  }
  return graphqlFailure(ghFailureOfText(result.stderr, envToken));
}

/**
 * gh の標準エラーの文から、数える失敗の種類を見分ける。
 *
 * `ghFailureOfText` と違い、GitHub が相手の側の理由で断ったこと(401 と回数の上限を除く 4xx)を除く。
 * 状態のない `GraphQL:` の誤りは、GitHub の側の不調でも返るので、断られたものとせず、`gh_unexpected` にする。
 *
 * @param stderr 失敗した gh の標準エラー。
 * @param envToken gh に環境変数のトークンを渡したか(`usesEnvToken`)。
 * @returns 失敗の種類。GitHub が断っただけなら undefined。
 */
export function countedFailureOfText(
  stderr: string,
  envToken: boolean,
): GhFailure | undefined {
  if (stderr.includes(HTTP_TOO_MANY_REQUESTS)) return "gh_rate_limited";
  const failure = ghFailureOfText(stderr, envToken);
  return failure === "gh_unexpected" && HTTP_REFUSED.test(stderr)
    ? undefined
    : failure;
}

// 書けなかったか、書けたか分からない書き込みの、失敗の種類。GitHub が相手の側の理由で断っただけなら undefined。
function unwrittenReason(
  result: CappedCommandResult,
  envToken: boolean,
): GhFailure | undefined {
  if (result === "not_started") return "gh_missing";
  if (result === "stopped") return "gh_timeout";
  if (result === "too_large") return "gh_unexpected";
  if (result.exitCode === EXIT_AUTH_REQUIRED) return "gh_unauthenticated";
  // 終了コード 0 なのに書けたと言えないのは、答えの形を読めなかったことである。
  if (result.exitCode !== EXIT_FAILED) return "gh_unexpected";
  const types = errorTypes(parseJson(result.stdout));
  if (types.includes(RATE_LIMITED_TYPE)) return "gh_rate_limited";
  if (types.length > 0 && types.every((type) => REFUSING_TYPES.has(type))) {
    return undefined;
  }
  return countedFailureOfText(result.stderr, envToken);
}

/**
 * 成功しなかった書き込みの、失敗の種類を知らせる。
 *
 * 書く ports の答えは、書けたかどうかだけを持ち、つながらなかったことや時間切れを見分けられない。そのため、gh の結果を読める所で知らせる。
 * GitHub が相手の側の理由で断ったこと(401 と回数の上限を除く 4xx と、`REFUSING_TYPES`)は、知らせない。
 *
 * @param onUnwritten 失敗の種類を渡す先。省くと知らせない。
 * @param result 成功しなかった書き込みの、gh を動かした結果。
 * @param envToken gh に環境変数のトークンを渡したか(`usesEnvToken`)。
 */
export function tellUnwritten(
  onUnwritten: ((failure: GhFailure) => void) | undefined,
  result: CappedCommandResult,
  envToken: boolean,
): void {
  const failure = unwrittenReason(result, envToken);
  if (failure !== undefined) onUnwritten?.(failure);
}

// GitHub が、権限で断ったことを表す種類。`INSUFFICIENT_SCOPES` は、トークンの範囲が足りないこと。
const REFUSED_TYPES: ReadonlySet<string> = new Set([
  "FORBIDDEN",
  "INSUFFICIENT_SCOPES",
]);

/**
 * `judgeGraphql` が失敗とした問い合わせが、権限で断られたものか。
 *
 * 誤りがすべて、断ったことを表す種類か `NOT_FOUND` で、断ったことを表す種類が1つはあるときに、断られたものとする。
 * 知らない種類の誤りが混ざれば、断られたと言えない。
 *
 * @param result gh を動かした結果。
 * @param failure `judgeGraphql` が決めた失敗の種類。通信、ログイン、回数の上限の失敗は、断られたものとしない。
 */
export function isGraphqlRefusal(
  result: CappedCommandResult,
  failure: GhFailure,
): boolean {
  if (typeof result === "string" || failure !== "gh_unexpected") return false;
  const types = errorTypes(parseJson(result.stdout));
  return (
    types.some((type) => REFUSED_TYPES.has(type)) &&
    types.every((type) => REFUSED_TYPES.has(type) || type === "NOT_FOUND")
  );
}

const refusalSchema = z.object({
  errors: z
    .array(
      z.object({
        type: z.string().optional(),
        // 読めない場所は、場所がないものとして扱う。形の違う1件のために、ほかの断りまで見落とさないため。
        path: z.array(z.unknown()).optional().catch(undefined),
      }),
    )
    .optional(),
});

/**
 * ID でまとめて引いた答え(`nodes(ids:)`)の、何番目が断られた(`FORBIDDEN`)かを見分ける関数を作る。
 *
 * 誤りの場所(`["nodes", 0, ...]`)で見分ける。一部の欄だけを断られたノードも、断られたものとして答える。
 * 断られたノードは、消えたノードと同じ null で返る。場所のない誤りは、どれが断られたか分からないので、すべてに当てる。
 *
 * @param body `judgeGraphql` が答えとして返した本文。
 * @returns `nodes` の番号(0から)を渡すと、断られたかを答える関数。
 */
export function refusalsOf(body: unknown): (index: number) => boolean {
  const refusals = (refusalSchema.safeParse(body).data?.errors ?? []).filter(
    (error) => error.type === "FORBIDDEN",
  );
  return (index) =>
    refusals.some(({ path }) => path === undefined || path[1] === index);
}
