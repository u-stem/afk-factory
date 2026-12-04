import { z } from "zod";

import type { GhFailure } from "@/server/domain/gh-failure";
import type { RepositoryLookupResult } from "@/server/domain/repository";
import type {
  CommandOutcome,
  CommandResult,
} from "@/server/infrastructure/process/spawn-command";

/** gh を1回動かして、終わりまで読めた結果。 */
export type GhOutcome = CommandOutcome;

/**
 * `gh auth status` に付ける引数。
 *
 * `--hostname` は、利用者が GitHub Enterprise にもログインしていても、そちらの状態を混ぜないため。
 * `--active` は、使うアカウントだけを確かめるため。
 * 同じホストに別のアカウントもあると、そのトークンが使えないだけで 1 で終わってしまう。
 * `--active` は gh 2.57.0 から使える。gh は PATH から探すので、それより古い gh では知らない引数として 1 で終わり、
 * ログインしていないと答えてしまう。mise.toml は 2.106.0 に固定している。
 */
export const AUTH_STATUS_ARGS = [
  "auth",
  "status",
  "--hostname",
  "github.com",
  "--active",
];

// gh 2.106.0 で確かめた、終了コードの意味。
const EXIT_OK = 0;
const EXIT_FAILED = 1;
// gh の決まり(`gh help exit-codes`)では、認証が要るときに 4 を返す。
// gh 2.106.0 の `repo view` は、ログインしていなくても 4 を返さない。
// 公開のリポジトリは読め、それ以外は「ない」と同じ 1 で終わる。それを見分けるのが `judgeAuthStatus` である。
const EXIT_AUTH_REQUIRED = 4;

// リポジトリがないか、読む権限がないときに、gh が標準エラーに出す文。LC_ALL=C で訳させない。
const NOT_FOUND_MESSAGE = "Could not resolve to a Repository";
// トークンが使えない(無効か期限切れ)ときに、gh 2.106.0 が標準エラーに出す文の始まり。
// 例: `HTTP 401: Bad credentials (https://api.github.com/graphql)`。
const UNAUTHORIZED_MESSAGE = "HTTP 401";

// `gh repo view --json nameWithOwner,isFork,parent` の出力。
// gh 2.106.0 の `parent` は、フォークなら `{ id, name, owner: { id, login } }`、フォークでなければ null(実物で確かめた)。
// ここでは、そのうち `name` と `owner.login` だけを読む。`parent` がないときも、null と同じに扱う。
// それ以外の形の `parent` は、元が分からないものとして null に替える。
// 元はフォークの候補に添えるだけなので、読めなくても、名前とフォークかどうかの答えまで捨てないため。
const viewSchema = z.object({
  nameWithOwner: z.string(),
  isFork: z.boolean(),
  parent: z
    .object({ name: z.string(), owner: z.object({ login: z.string() }) })
    .nullish()
    .catch(null),
});

type View = z.infer<typeof viewSchema>;

const UNAVAILABLE: RepositoryLookupResult = {
  ok: false,
  reason: "gh_unavailable",
};

// フォークの元の正式な表記。フォークでないときと、gh が元を返さないときは null。
function parentOf(view: View): string | null {
  const parent = view.parent ?? null;
  return view.isFork && parent !== null
    ? `${parent.owner.login}/${parent.name}`
    : null;
}

// 名前が `owner/name` の形かは、domain の `judgeRepositoryLookups` が確かめる。
function parseView(stdout: string): RepositoryLookupResult {
  try {
    const parsed = viewSchema.safeParse(JSON.parse(stdout));
    if (!parsed.success) return UNAVAILABLE;
    return {
      ok: true,
      fullName: parsed.data.nameWithOwner,
      isFork: parsed.data.isFork,
      parent: parentOf(parsed.data),
    };
  } catch {
    return UNAVAILABLE;
  }
}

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

/**
 * `gh repo view --json nameWithOwner,isFork,parent` の結果を、問い合わせの結果に読み替える。
 *
 * GitHub がトークンを受け付けないとき(無効か期限切れ)は、トークンの出どころで分ける。
 * 環境変数のトークンなら `gh_token_rejected` にする。gh はそれを優先し、`gh auth login` では直らないため。
 * `gh auth login` で保存したトークンなら `gh_unauthenticated` にする。もう一度ログインすれば直るため。
 * `not_found` は、ログインしていないことによる場合も含む。見分けるには、続けて `judgeAuthStatus` を使う。
 *
 * @param outcome gh の結果。動かせなかったときと、期限までに終わらなかったときは `undefined`。
 * @param envToken gh に環境変数のトークンを渡したか(`usesEnvToken`)。
 * @returns 問い合わせの結果。読み替えられない結果は、すべて `gh_unavailable` にする。
 */
export function judgeRepoView(
  outcome: GhOutcome | undefined,
  envToken: boolean,
): RepositoryLookupResult {
  if (outcome === undefined) return UNAVAILABLE;
  if (outcome.exitCode === EXIT_OK) return parseView(outcome.stdout);
  if (outcome.exitCode === EXIT_AUTH_REQUIRED) {
    return { ok: false, reason: "gh_unauthenticated" };
  }
  if (outcome.exitCode !== EXIT_FAILED) return UNAVAILABLE;
  if (outcome.stderr.includes(NOT_FOUND_MESSAGE)) {
    return { ok: false, reason: "not_found" };
  }
  if (outcome.stderr.includes(UNAUTHORIZED_MESSAGE)) {
    return {
      ok: false,
      reason: envToken ? "gh_token_rejected" : "gh_unauthenticated",
    };
  }
  return UNAVAILABLE;
}

/**
 * `repo view` が `not_found` だったときの `gh auth status` の結果から、ログインしていないためかを決める。
 *
 * `gh auth status` は、ログインしていないときと、トークンが使えないときに 1 で終わる(`gh auth status --help`)。
 * それ以外の結果は、ログインの状態が分からないので、`repo view` の答えの `not_found` を変えない。
 * `gh_unavailable` にもしない。確かな答えを、確かめられなかったことで消さないため。
 *
 * @param outcome gh の結果。動かせなかったときと、期限までに終わらなかったときは `undefined`。
 * @returns ログインしていなければ `gh_unauthenticated`、それ以外は `not_found`。
 */
export function judgeAuthStatus(
  outcome: GhOutcome | undefined,
): RepositoryLookupResult {
  return outcome?.exitCode === EXIT_FAILED
    ? { ok: false, reason: "gh_unauthenticated" }
    : { ok: false, reason: "not_found" };
}

/**
 * `repo view` の答えの並びに、`gh auth status` の答えを当てる。
 *
 * ログインしていなければ、「ない」の答えをすべて `gh_unauthenticated` に替える。
 * ログインしていない gh も公開のリポジトリは読め、それ以外には「ない」と答えるため。ほかの答えは変えない。
 *
 * @param views `judgeRepoView` の答えの並び。
 * @param status `judgeAuthStatus` の答え。
 * @returns `views` と同じ順の答え。
 */
export function withAuthStatus(
  views: readonly RepositoryLookupResult[],
  status: RepositoryLookupResult,
): RepositoryLookupResult[] {
  return views.map((view) =>
    !view.ok && view.reason === "not_found" ? status : view,
  );
}

/** `gh api graphql` を1回動かした結果を読み替えた答え。`body` は、標準出力を JSON として読んだもの。 */
export type GraphqlAnswer =
  | { readonly ok: true; readonly body: unknown }
  | { readonly ok: false; readonly failure: GhFailure };

// `gh api graphql` が、本文の `errors` の `type` に載せる値。gh は `type` を標準エラーに出さないので、標準出力の本文から読む。
const RATE_LIMITED_TYPE = "RATE_LIMITED";
// 失敗ではなく、答えとして読む種類。`NOT_FOUND` は、ID や名前で引いたものがないこと。
// `FORBIDDEN` は、組織がトークンを断ったこと(SAML SSO を許していないなど)。どちらも `data` は返り、断られたものは null になる。
const ANSWER_TYPES: ReadonlySet<string> = new Set(["NOT_FOUND", "FORBIDDEN"]);

// HTTP の 401。gh 2.106.0 は `gh: <message> (HTTP 401)` と出し、`repo view` などは `HTTP 401: <message>` と出す。括弧を付けずに両方に当てる。
const HTTP_UNAUTHORIZED = "HTTP 401";
// 回数の上限の文。REST の `API rate limit exceeded`、2つ目の上限の `secondary rate limit` のどちらにも当たる。
const RATE_LIMIT_TEXT = /rate limit/i;
// GitHub につながらないときの文。名前を引けないときに gh 2.106.0 が出す文と、Go の接続のエラーの文。LC_ALL=C で訳させない。
// GitHub の側の障害(`gh: HTTP 502` など、5xx)も、答えが返らないものとしてここに含める。
const NETWORK_TEXT =
  /^error connecting to |dial tcp|i\/o timeout|TLS handshake timeout|connection refused|connection reset|no such host|HTTP 5\d\d\b/m;

const graphqlErrorsSchema = z.object({
  errors: z.array(z.object({ type: z.string().optional() })).optional(),
});

function graphqlFailure(failure: GhFailure): GraphqlAnswer {
  return { ok: false, failure };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// 本文の `errors` の `type` を並べる。`type` がなければ空文字にする。
function errorTypes(body: unknown): string[] {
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
 * @returns 本文を読んだ答えか、失敗の種類。
 */
export function judgeGraphql(
  result: CommandResult,
  envToken: boolean,
): GraphqlAnswer {
  if (result === "not_started") return graphqlFailure("gh_missing");
  if (result === "stopped") return graphqlFailure("gh_timeout");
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
  if (types.length > 0 && types.every((type) => ANSWER_TYPES.has(type))) {
    return { ok: true, body };
  }
  if (result.stderr.includes(HTTP_UNAUTHORIZED)) {
    return graphqlFailure(
      envToken ? "gh_token_rejected" : "gh_unauthenticated",
    );
  }
  if (RATE_LIMIT_TEXT.test(result.stderr)) {
    return graphqlFailure("gh_rate_limited");
  }
  if (NETWORK_TEXT.test(result.stderr)) return graphqlFailure("gh_network");
  return graphqlFailure("gh_unexpected");
}
