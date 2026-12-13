import { tmpdir } from "node:os";

import { z } from "zod";

import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type {
  CreatedReview,
  GithubReviews,
  ReviewDiff,
  ViewerReviews,
  WriteFailure,
  WriteResult,
} from "@/server/application/ports/github-reviews";
import { isFullName } from "@/server/domain/repository-name";
import {
  patchLines,
  type ReadBackComment,
  REVIEW_BODY_MAX_LENGTH,
} from "@/server/domain/review-post";
import { NODE_ID } from "@/server/infrastructure/gh/gh-comments";
import { ghQueryEnv } from "@/server/infrastructure/gh/gh-env";
import {
  EXIT_AUTH_REQUIRED,
  EXIT_FAILED,
  EXIT_OK,
  HTTP_UNAUTHORIZED,
  judgeGraphql,
  parseJson,
  RATE_LIMIT_TEXT,
  usesEnvToken,
} from "@/server/infrastructure/gh/gh-outcome";
import { judgeRest } from "@/server/infrastructure/gh/gh-rest-outcome";
import {
  type CappedCommandResult,
  runCommandResult,
} from "@/server/infrastructure/process/spawn-command";

/** ログインしているユーザーのログイン名を読む GraphQL の問い合わせ。 */
export const VIEWER_LOGIN_QUERY = "query { viewer { login } }";

/**
 * ログインしているユーザーが、PR に書いたレビューを読む GraphQL の問い合わせ。
 *
 * レビューを、書いた人(`author`)で絞って、新しい側の100件を読む。絞らないと、ほかの人のレビューが100件を占めたときに、自分のレビューを読み落とす。
 * 絞ったレビューの総数(`totalCount`)で、すべて読めたかを決める。未送信のレビューは、書いた本人にしか見えない。本文は、ファクトリーの印を探すために読む。
 * ID とログイン名は、問い合わせの文に埋め込まず、変数に渡す。ログイン名は、呼ぶ側が、先に読んで渡す(`VIEWER_LOGIN_QUERY`)。
 */
export const VIEWER_REVIEWS_QUERY =
  "query($id: ID!, $login: String!) { node(id: $id) { __typename ... on PullRequest { reviews(author: $login, last: 100) { totalCount nodes { id databaseId state body url author { login } } } } } }";

// ログイン名の形。変数に渡す前に確かめる。アンダースコアは、管理されたユーザー(`name_shortcode`)の名前に入る。
const LOGIN_SHAPE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/;

const viewerLoginSchema = z.object({
  data: z.object({
    viewer: z.object({ login: z.string().regex(LOGIN_SHAPE) }),
  }),
});

// 1ページに読む件数。GitHub の上限である。
const PAGE_SIZE = 100;

// コミットの SHA の形。
const SHA = /^[0-9a-f]{40,64}$/;

// 行のコメントの数の上限。GitHub の1つのレビューに、これより多くは書かない(domain の上限と同じ値)。
const MAX_COMMENTS = 20;

// コミットステータスの説明の長さの上限。GitHub の上限(140)である。
const STATUS_DESCRIPTION_MAX_LENGTH = 140;

const viewerReviewsSchema = z.object({
  data: z.object({ node: z.unknown() }),
});

const pullRequestNodeSchema = z.object({
  __typename: z.literal("PullRequest"),
  reviews: z.object({
    totalCount: z.number().int(),
    nodes: z.array(
      z
        .object({
          id: z.string().regex(NODE_ID),
          databaseId: z.number().int(),
          state: z.string(),
          body: z.string(),
          url: z.string(),
          author: z.object({ login: z.string() }).nullable(),
        })
        .nullable(),
    ),
  }),
});

const filesSchema = z.array(
  z.object({ filename: z.string(), patch: z.string().optional() }),
);

const createdSchema = z.object({
  id: z.number().int(),
  node_id: z.string().regex(NODE_ID),
  html_url: z.string(),
  state: z.string(),
});

// 1つのレビューの行コメントの一覧(`reviews/<ID>/comments`)。GitHub は、この一覧を古い形で返す。
// `line` と `original_line` は、いつも null で、`position` は差分の中の位置である。ファイルの行は読まない。
const reviewCommentsSchema = z.array(
  z.object({
    id: z.number().int(),
    node_id: z.string().regex(NODE_ID),
    path: z.string().min(1),
  }),
);

// PR 全体の行コメントの一覧(`pulls/<番号>/comments`)。ファイルの行を持つ。
// ほかの人のコメントも並ぶので、ID の形は確かめない。引くための鍵にしか使わない。
const pullCommentsSchema = z.array(
  z.object({
    node_id: z.string(),
    line: z.number().int().nullable().optional(),
    original_line: z.number().int().nullable().optional(),
  }),
);

const statusSchema = z.object({ id: z.number().int() });

// HTTP の 429。回数の上限の文がなくても、回数の上限である。
const HTTP_TOO_MANY_REQUESTS = "HTTP 429";

// GitHub が HTTP の 4xx で断った文。gh 2.106.0 は `gh: <message> (HTTP 422)` と出す。
const HTTP_REFUSED = /HTTP 4\d\d\b/;
const HTTP_UNPROCESSABLE = /HTTP 422\b/;

// リクエストを GitHub に送る前に起きた失敗の文。送っていないので、何も書かれていない。
const NEVER_SENT = /^error connecting to |connection refused|no such host/m;

// 422 の答えの文。GitHub の答えの本文(標準出力)と、gh の文(標準エラー)の両方から探す。
const PENDING_REVIEW_TEXT = /one pending review/i;
// 行のコメントの、ファイルか行が、差分にない。測った文は、"Path could not be resolved" と "Line could not be resolved"。
const UNRESOLVABLE_TEXT = /could not be resolved|part of the diff/i;
// コミットを断られた。行の文より先に見る。コミットの文に、行の文が含まれることがあるため。
const COMMIT_TEXT = /commit_id|commit sha|not part of the pull request/i;

function writeFailure(outcome: WriteFailure): WriteResult<never> {
  return { ok: false, outcome };
}

// 422 の答えを、理由に分ける。GitHub は、行のコメントが1つでも解決できないと、レビュー全体を 422 で断る。
function unprocessable(text: string): WriteFailure {
  if (PENDING_REVIEW_TEXT.test(text)) return "pending_exists";
  if (COMMIT_TEXT.test(text)) return "commit_rejected";
  return UNRESOLVABLE_TEXT.test(text) ? "unresolvable" : "rejected";
}

/**
 * `gh api` の REST の書き込みの結果を、書けたか、断られたか、分からないかに読み替える。
 *
 * 書き込みは、結果が分からないときに、試し直すと二重に書く。そのため、確かに書かれていないと言えるものだけを `rejected` などにする。
 * - 起動できなかった、gh が認証を求めた(終了コード 4)、HTTP 401 と 4xx、送る前の接続の失敗: `rejected`
 * - 回数の上限(標準エラーの回数の上限の文、HTTP 429): `rate_limited`
 * - HTTP 422: 未送信のレビューが既にある(`pending_exists`)、行のコメントを解決できない(`unresolvable`)、コミットを断られた(`commit_rejected`)、そのほか(`rejected`)
 * - 終了コード 0 で、書いたものが読める: 成功
 * - 時間切れ、出力が大きすぎた、答えが読めない、HTTP の 5xx、ほかの失敗: `unknown`
 *
 * @param result gh を動かした結果。
 * @param parse 成功の答えを読む関数。読めなければ undefined。
 */
function judgeWrite<T>(
  result: CappedCommandResult,
  parse: (body: unknown) => T | undefined,
): WriteResult<T> {
  if (result === "not_started") return writeFailure("rejected");
  if (result === "stopped" || result === "too_large") {
    return writeFailure("unknown");
  }
  if (result.exitCode === EXIT_AUTH_REQUIRED) return writeFailure("rejected");
  if (result.exitCode === EXIT_OK) {
    const value = parse(parseJson(result.stdout));
    return value === undefined ? writeFailure("unknown") : { ok: true, value };
  }
  if (result.exitCode !== EXIT_FAILED) return writeFailure("unknown");
  const { stderr, stdout } = result;
  if (RATE_LIMIT_TEXT.test(stderr) || stderr.includes(HTTP_TOO_MANY_REQUESTS)) {
    return writeFailure("rate_limited");
  }
  if (HTTP_UNPROCESSABLE.test(stderr)) {
    return writeFailure(unprocessable(`${stdout}\n${stderr}`));
  }
  const refused =
    stderr.includes(HTTP_UNAUTHORIZED) ||
    HTTP_REFUSED.test(stderr) ||
    NEVER_SENT.test(stderr);
  return writeFailure(refused ? "rejected" : "unknown");
}

type GhReviewsOptions = {
  readonly command: string;
  readonly timeoutMs: number;
  /** 一覧を読むページの数の上限。差分は1ページが100ファイル、行のコメントは1ページが100件である。差分は、超えたら、読めたところまでを返す。 */
  readonly pageCap: number;
  readonly maxStdoutBytes: number;
  readonly log: (message: string) => void;
};

/**
 * `gh api` で、PR のレビューを読み、書く `GithubReviews` を作る。
 *
 * 認証は `gh` に任せる。環境変数は、読む側と同じ作り方で渡す(`ghQueryEnv`)。
 * 書くリクエストの全体は、標準入力に JSON で渡す(`--input -`)。本文は引数に載らないので、`@` や `-` で始まる本文も、ファイルや引数として読まれない。
 * 読む問い合わせの変数は、`-f` で渡す。問い合わせの文に、ID を埋め込まない。REST のパスに入れるのは、形を確かめた `owner/name` と整数と、16進数のコミットだけである。
 * 作業フォルダは、git の文脈のない一時フォルダにする。サーバーを起動したフォルダのリポジトリを、gh に読ませないため。
 * 標準出力の大きさに上限があり、超えたら読めない答え、書いた結果なら結果が分からないものとして扱う。
 * ログには、固定の文だけを書く。本文は書かない。
 * 書き込みの結果の読み替えは、`judgeWrite` が決める。
 *
 * @param options `command` は実行する gh のパスか名前。`timeoutMs` は gh を1回動かすのを諦めるミリ秒。
 *   `pageCap` は差分を読むページの数の上限。`maxStdoutBytes` は標準出力の大きさの上限。
 *   `log` は、出力が上限を超えて止めたときに、英語の1行を渡す。出力の中身は渡さない。
 *   どれも `main.ts` が既定を渡し、テストは偽の gh を渡す。
 * @returns レビューを読み書きする ports。
 */
export function createGhReviews(options: GhReviewsOptions): GithubReviews {
  async function run(argv: readonly string[], stdin?: string) {
    const env = ghQueryEnv(process.env);
    const result = await runCommandResult([options.command, ...argv], {
      cwd: tmpdir(),
      env,
      timeoutMs: options.timeoutMs,
      maxStdoutBytes: options.maxStdoutBytes,
      ...(stdin === undefined ? {} : { stdin }),
    });
    if (result === "too_large") {
      options.log(
        `Stopped gh: the output was larger than ${options.maxStdoutBytes} bytes`,
      );
    }
    return { result, envToken: usesEnvToken(env) };
  }

  // REST の読み出しを1回動かし、本文を `parse` で読む。読めなければ `gh_unexpected`、GitHub が断ったなら null。
  async function readRest<T>(
    path: string,
    query: readonly string[],
    parse: (body: unknown) => T | undefined,
  ): Promise<GithubAnswer<T | null>> {
    const { result, envToken } = await run([
      "api",
      "--method",
      "GET",
      path,
      ...query.flatMap((field) => ["-f", field]),
    ]);
    // 出力が大きすぎて止めたのは、時間切れではなく、読める大きさの答えが返らなかったことである。
    if (result === "too_large") return { ok: false, failure: "gh_unexpected" };
    const answer = judgeRest(result, envToken);
    if (answer.kind === "failed") return { ok: false, failure: answer.failure };
    if (answer.kind === "unreadable") return { ok: true, value: null };
    const value = parse(answer.body);
    return value === undefined
      ? { ok: false, failure: "gh_unexpected" }
      : { ok: true, value };
  }

  // 一覧を、1ページ100件ずつ、`pageCap` ページまで読む。
  // `query` は、ページのほかに渡す問い合わせの項目。`enough` が真を返したら、一覧の終わりまで読まずに止める。
  // `truncated` は、止めず、上限のページまで読んでも、一覧が終わらなかったこと。GitHub が断ったなら null。
  async function readPages<T>(
    path: string,
    parse: (body: unknown) => readonly T[] | undefined,
    query: readonly string[] = [],
    enough: (items: readonly T[]) => boolean = () => false,
  ): Promise<GithubAnswer<{ items: T[]; truncated: boolean } | null>> {
    const items: T[] = [];
    for (let page = 1; page <= options.pageCap; page += 1) {
      const answer = await readRest(
        path,
        [`per_page=${PAGE_SIZE}`, `page=${page}`, ...query],
        parse,
      );
      if (!answer.ok) return answer;
      if (answer.value === null) return { ok: true, value: null };
      items.push(...answer.value);
      if (answer.value.length < PAGE_SIZE || enough(items)) {
        return { ok: true, value: { items, truncated: false } };
      }
    }
    return { ok: true, value: { items, truncated: true } };
  }

  // 書き込みを1回動かす。リクエストの全体を、標準入力に渡す。
  async function write<T>(
    path: string,
    request: unknown,
    parse: (body: unknown) => T | undefined,
  ): Promise<WriteResult<T>> {
    const { result } = await run(
      ["api", "--method", "POST", path, "--input", "-"],
      JSON.stringify(request),
    );
    return judgeWrite(result, parse);
  }

  return {
    async readViewerLogin() {
      const { result, envToken } = await run([
        "api",
        "graphql",
        "-f",
        `query=${VIEWER_LOGIN_QUERY}`,
      ]);
      const answer = judgeGraphql(result, envToken);
      if (!answer.ok) return answer;
      const viewer = viewerLoginSchema.safeParse(answer.body);
      return viewer.success
        ? { ok: true, value: viewer.data.data.viewer.login }
        : { ok: false, failure: "gh_unexpected" };
    },

    async readViewerReviews(pullRequestId, viewerLogin) {
      if (!NODE_ID.test(pullRequestId) || !LOGIN_SHAPE.test(viewerLogin)) {
        return { ok: false, failure: "gh_unexpected" };
      }
      const login = viewerLogin.toLowerCase();
      const { result, envToken } = await run([
        "api",
        "graphql",
        "-f",
        `query=${VIEWER_REVIEWS_QUERY}`,
        "-f",
        `id=${pullRequestId}`,
        "-f",
        `login=${viewerLogin}`,
      ]);
      const answer = judgeGraphql(result, envToken);
      if (!answer.ok) return answer;
      const parsed = viewerReviewsSchema.safeParse(answer.body);
      if (!parsed.success) return { ok: false, failure: "gh_unexpected" };
      const node = pullRequestNodeSchema.safeParse(parsed.data.data.node);
      // 消えた PR は、`NOT_FOUND` の誤りと null で返る。読めないものとして null で答える。
      if (!node.success) return { ok: true, value: null };
      const { nodes, totalCount } = node.data.reviews;
      // 絞って読んでいるが、念のため、書いた人も確かめる。
      const reviews = nodes.flatMap((review) =>
        review !== null && review.author?.login.toLowerCase() === login
          ? [
              {
                nodeId: review.id,
                databaseId: review.databaseId,
                state: review.state,
                body: review.body,
                url: review.url,
              },
            ]
          : [],
      );
      return {
        ok: true,
        value: {
          reviews,
          // 読めなかったレビュー(null)があるか、全部を読めていなければ、読み切れていない。
          complete: nodes.length >= totalCount && !nodes.includes(null),
        } satisfies ViewerReviews,
      };
    },

    async readDiff(repository, number) {
      if (
        !isFullName(repository) ||
        !Number.isSafeInteger(number) ||
        number < 1
      ) {
        return { ok: false, failure: "gh_unexpected" };
      }
      const diff = new Map<string, ReadonlySet<number>>();
      for (let page = 1; page <= options.pageCap; page += 1) {
        const answer = await readRest(
          `repos/${repository}/pulls/${number}/files`,
          [`per_page=${PAGE_SIZE}`, `page=${page}`],
          (body) => {
            const files = filesSchema.safeParse(body);
            return files.success ? files.data : undefined;
          },
        );
        if (!answer.ok) return answer;
        if (answer.value === null) return { ok: true, value: null };
        for (const file of answer.value) {
          diff.set(file.filename, patchLines(file.patch ?? ""));
        }
        if (answer.value.length < PAGE_SIZE) break;
      }
      return { ok: true, value: diff satisfies ReviewDiff };
    },

    createReview(input) {
      const { repository, number, commitId, body, draft, comments } = input;
      const valid =
        isFullName(repository) &&
        Number.isSafeInteger(number) &&
        number >= 1 &&
        (commitId === null || SHA.test(commitId)) &&
        body !== "" &&
        body.length <= REVIEW_BODY_MAX_LENGTH &&
        comments.length <= MAX_COMMENTS &&
        comments.every(
          (comment) =>
            comment.path !== "" &&
            Number.isSafeInteger(comment.line) &&
            comment.line >= 1 &&
            comment.body !== "" &&
            comment.body.length <= REVIEW_BODY_MAX_LENGTH,
        );
      if (!valid) return Promise.resolve(writeFailure("rejected"));
      return write(
        `repos/${repository}/pulls/${number}/reviews`,
        {
          ...(commitId === null ? {} : { commit_id: commitId }),
          body,
          // 承認も変更の依頼も、書かない。送るときは `COMMENT` だけ。下書きは、`event` を渡さない。
          ...(draft ? {} : { event: "COMMENT" }),
          ...(comments.length === 0
            ? {}
            : {
                comments: comments.map((comment) => ({
                  path: comment.path,
                  line: comment.line,
                  side: "RIGHT",
                  body: comment.body,
                })),
              }),
        },
        (response): CreatedReview | undefined => {
          const created = createdSchema.safeParse(response);
          return created.success
            ? {
                databaseId: created.data.id,
                nodeId: created.data.node_id,
                url: created.data.html_url,
                state: created.data.state,
              }
            : undefined;
        },
      );
    },

    async readReviewComments(repository, number, reviewId, readOptions) {
      if (
        !isFullName(repository) ||
        !Number.isSafeInteger(number) ||
        number < 1 ||
        !Number.isSafeInteger(reviewId) ||
        reviewId < 1
      ) {
        return { ok: false, failure: "gh_unexpected" };
      }
      // ID とパスは、レビュー自身の一覧から読む。レビューの行コメントを、取りこぼさず、すべて読める。
      const own = await readPages(
        `repos/${repository}/pulls/${number}/reviews/${reviewId}/comments`,
        (body) => {
          const comments = reviewCommentsSchema.safeParse(body);
          return comments.success ? comments.data : undefined;
        },
      );
      if (!own.ok) return own;
      if (own.value === null) return { ok: true, value: null };
      // `truncated` は見ない。1つのレビューの行のコメントは `MAX_COMMENTS`(20件)までで、1ページ(100件)に収まる。
      const comments = own.value.items.toSorted((a, b) => a.id - b.id);
      if (comments.length === 0) return { ok: true, value: [] };
      // ファイルの行は、PR 全体の一覧から、ノードの ID で引く。レビューの一覧は、行を返さない。
      // 探すのは、書いたばかりのコメントなので、新しい順に読み、揃ったところで止める。古い順だと、コメントの多い PR で、上限のページに届く前に切れる。
      const wanted = comments.map((comment) => comment.node_id);
      const wide = await readPages(
        `repos/${repository}/pulls/${number}/comments`,
        (body) => {
          const listed = pullCommentsSchema.safeParse(body);
          return listed.success ? listed.data : undefined;
        },
        ["sort=created", "direction=desc"],
        (items) => {
          const seen = new Set(items.map((listed) => listed.node_id));
          return wanted.every((id) => seen.has(id));
        },
      );
      if (!wide.ok) return wide;
      const places = new Map(
        wide.value === null
          ? []
          : wide.value.items.map((listed) => [listed.node_id, listed]),
      );
      const found = wanted.every((id) => places.has(id));
      // 一覧を読み切ったのに、書いたコメントがない。書いた直後の GitHub の遅れなので、最後の試しでなければ、読み直させる。
      if (
        !found &&
        wide.value !== null &&
        !wide.value.truncated &&
        !readOptions.lastTry
      ) {
        return { ok: false, failure: "gh_unexpected" };
      }
      // 読めなかったか、揃わなかったときは、行をどれも持たせない。一部の行だけで結ぶと、誤って結びかねない。
      // ID は、行がなくても記録できる。読み戻しは、記録すると、やり直さない。
      return {
        ok: true,
        value: comments.map((comment): ReadBackComment => {
          const place = found ? places.get(comment.node_id) : undefined;
          return {
            nodeId: comment.node_id,
            path: comment.path,
            line: place?.line ?? null,
            originalLine: place?.original_line ?? null,
          };
        }),
      };
    },

    setStatus(input) {
      const { repository, sha, context, description, state } = input;
      const valid =
        isFullName(repository) &&
        SHA.test(sha) &&
        context !== "" &&
        description.length <= STATUS_DESCRIPTION_MAX_LENGTH;
      if (!valid) return Promise.resolve(writeFailure("rejected"));
      return write(
        `repos/${repository}/statuses/${sha}`,
        { state, context, description },
        (response) =>
          statusSchema.safeParse(response).success ? null : undefined,
      );
    },
  };
}
