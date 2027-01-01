import { z } from "zod";

import type { CloseAnswer } from "@/server/application/ports/github-issues";
import type {
  GithubReactions,
  ReactAnswer,
} from "@/server/application/ports/github-reactions";
import type {
  GithubReplies,
  ResolveAnswer,
  WriteAnswer,
  WrittenComment,
} from "@/server/application/ports/github-replies";
import type { GhFailure } from "@/server/domain/gh-failure";
import { NODE_ID } from "@/server/infrastructure/gh/gh-comments";
import { ghQueryEnv } from "@/server/infrastructure/gh/gh-env";
import {
  EXIT_AUTH_REQUIRED,
  EXIT_FAILED,
  EXIT_OK,
  HTTP_REFUSED,
  HTTP_TOO_MANY_REQUESTS,
  HTTP_UNAUTHORIZED,
  parseJson,
  RATE_LIMIT_TEXT,
  REFUSING_TYPES,
  tellUnwritten,
  usesEnvToken,
} from "@/server/infrastructure/gh/gh-outcome";
import { privateTemp } from "@/server/infrastructure/private-temp";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import {
  type CappedCommandResult,
  runCommandResult,
} from "@/server/infrastructure/process/spawn-command";

/**
 * レビューのスレッドに返信を書く GraphQL の変更。ファクトリーが書く変更は、この5つだけで、ここにだけ書く。
 *
 * スレッドは解決しない(解決は `RESOLVE_THREAD_MUTATION`)。返信の ID と URL だけを返させる。
 */
export const REPLY_TO_THREAD_MUTATION =
  "mutation($thread: ID!, $body: String!) { addPullRequestReviewThreadReply(input: {pullRequestReviewThreadId: $thread, body: $body}) { comment { id databaseId url } } }";

/**
 * レビューのスレッドを解決する GraphQL の変更。スレッドの ID と、解決済みかだけを返させる。
 *
 * `resolveReviewThread` の入力は `threadId`(必須)と `resolutionReason` を持つ。理由は渡さない。
 * 名前と引数は、GitHub の GraphQL のスキーマを読んで確かめた。
 * 解決済みのスレッドを解決しても、何も変わらない。
 */
export const RESOLVE_THREAD_MUTATION =
  "mutation($thread: ID!) { resolveReviewThread(input: {threadId: $thread}) { thread { id isResolved } } }";

/** 送ったレビューの本文を、古いものとして隠す GraphQL の変更。隠れたかだけを返させる。 */
export const HIDE_REVIEW_MUTATION =
  "mutation($review: ID!) { minimizeComment(input: {subjectId: $review, classifier: OUTDATED}) { minimizedComment { isMinimized } } }";

/** PR の会話にコメントを書く GraphQL の変更。コメントの ID と URL だけを返させる。 */
export const ADD_COMMENT_MUTATION =
  "mutation($subject: ID!, $body: String!) { addComment(input: {subjectId: $subject, body: $body}) { commentEdge { node { id databaseId url } } } }";

/**
 * Issue を、「完了」の理由で閉じる GraphQL の変更。閉じた Issue の ID と状態だけを返させる。
 *
 * `closeIssue` の入力は `issueId`(必須)と `stateReason`(`COMPLETED`、`NOT_PLANNED`、`DUPLICATE`)を持つ。
 * 名前と引数は、GitHub の GraphQL のスキーマを読んで確かめた。
 */
export const CLOSE_ISSUE_MUTATION =
  "mutation($issue: ID!) { closeIssue(input: {issueId: $issue, stateReason: COMPLETED}) { issue { id state } } }";

/**
 * コメントに目(`EYES`)のリアクションをつける GraphQL の変更。つけたリアクションと、宛先の ID だけを返させる。
 *
 * `addReaction` の入力は `subjectId`(必須)と `content`(必須)を持つ。宛先は、`Reactable` を実装する型である。
 * 会話のコメント(`IssueComment`)、レビューのコメント(`PullRequestReviewComment`)、レビューの本文(`PullRequestReview`)は、どれも `Reactable` である。
 * 同じ変更で、3つの宛先に、ノードの ID だけでつけられる。
 * REST は、会話のコメント(`issues/comments/{id}/reactions`)とレビューのコメント(`pulls/comments/{id}/reactions`)で道が違い、レビューの本文には道がない。
 * 名前と引数、宛先の型、`EYES` の値は、GitHub の GraphQL のスキーマを読んで確かめた。REST の道は、GitHub が公開する OpenAPI の定義を読んで確かめた。
 */
export const ADD_EYES_MUTATION =
  "mutation($subject: ID!) { addReaction(input: {subjectId: $subject, content: EYES}) { reaction { content } subject { id } } }";

// 本文の長さの上限。GitHub のコメントの上限(65536)より小さく、想定外の大きさを断るためだけに置く。
const BODY_MAX_LENGTH = 60_000;

// 書いたコメント。GitHub が返す3つの値のうち、ID と URL を使う。
const writtenSchema = z.object({
  id: z.string().regex(NODE_ID),
  databaseId: z.number().int(),
  url: z.string().min(1),
});

const threadReplySchema = z.object({
  data: z.object({
    addPullRequestReviewThreadReply: z.object({ comment: writtenSchema }),
  }),
});

// Issue を閉じた答え。閉じた Issue が返る。
// `state` は `CLOSED` だけを成功とする。終了コード 0 でも別の値なら、閉じたと言えないので、読めない答えと同じく `unknown` になる。
// `unknown` は、次の回に閉じ直す。閉じる操作は、重ねても何も変わらないので、二重の害がない。
const closeIssueSchema = z.object({
  data: z.object({
    closeIssue: z.object({
      issue: z.object({
        id: z.string().regex(NODE_ID),
        state: z.literal("CLOSED"),
      }),
    }),
  }),
});

// スレッドを解決した答え。`isResolved` が真のときだけ、解決したと言う。
// 終了コード 0 でも別の値なら、解決したと言えないので、読めない答えと同じく `unknown` になる。
const resolveThreadSchema = z.object({
  data: z.object({
    resolveReviewThread: z.object({
      thread: z.object({
        id: z.string().regex(NODE_ID),
        isResolved: z.literal(true),
      }),
    }),
  }),
});

const hideReviewSchema = z.object({
  data: z.object({
    minimizeComment: z.object({
      minimizedComment: z.object({ isMinimized: z.literal(true) }),
    }),
  }),
});

// リアクションをつけた答え。つけたリアクションが `EYES` のときだけ、つけたと言う。
// 終了コード 0 でも別の値なら、つけたと言えないので、読めない答えと同じく `unknown` になる。
const addReactionSchema = z.object({
  data: z.object({
    addReaction: z.object({
      reaction: z.object({ content: z.literal("EYES") }),
      subject: z.object({ id: z.string().regex(NODE_ID) }),
    }),
  }),
});

const addCommentSchema = z.object({
  data: z.object({
    addComment: z.object({
      commentEdge: z.object({ node: writtenSchema }),
    }),
  }),
});

// GraphQL の誤りの本文。誤りが1つ以上あり、書いたコメントがなければ、GitHub が断ったことである。
// `type` は、読めなければ空文字にする。
const graphqlErrorsSchema = z.object({
  errors: z
    .array(z.object({ type: z.string().optional() }).passthrough())
    .min(1),
});

// GraphQL の誤りの種類のうち、回数の上限。書き込みを断られたのではなく、待つことを表す。
const RATE_LIMITED_TYPE = "RATE_LIMITED";

// GraphQL の誤りの種類のうち、宛先がないこと。
const GONE_TYPE = "NOT_FOUND";

// リクエストを GitHub に送る前に起きた失敗の文。接続できない、名前を引けない。送っていないので、何も書かれていない。
const NEVER_SENT = /^error connecting to |connection refused|no such host/m;

// 読んだ答えを、書いたコメントにする。読めなければ undefined。
function readWritten(
  body: unknown,
  schema: typeof threadReplySchema | typeof addCommentSchema,
): WrittenComment | undefined {
  const parsed = schema.safeParse(body);
  if (!parsed.success) return undefined;
  const comment =
    "addPullRequestReviewThreadReply" in parsed.data.data
      ? parsed.data.data.addPullRequestReviewThreadReply.comment
      : parsed.data.data.addComment.commentEdge.node;
  return { nodeId: comment.id, url: comment.url };
}

// 書き込みを1回動かした結果の読み替え。成功の値(`T`)か、書かれていないか分からないかの別。
type Judged<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly outcome: "rejected" | "rate_limited" | "unknown";
    };

/**
 * `gh api graphql` を1回動かした結果を、成功の値か、断られたか、分からないかに読み替える。
 *
 * 書き込みは、結果が分からないときに、試し直すと二重に書くことがある。そのため、確かに書かれていないと言えるものだけを `rejected` にする。
 * - 回数の上限(GraphQL の `RATE_LIMITED`、標準エラーの回数の上限の文、HTTP 429): `rate_limited`。書かれていないが、試す回数には数えない
 * - 起動できなかった、gh が認証を求めた(終了コード 4)、HTTP 401 と 4xx、送る前の接続の失敗: `rejected`
 * - 終了コード 1 で、本文が GraphQL の誤りを1つ以上持ち、成功の値を持たず、すべての誤りの種類が `REFUSING_TYPES` にある: `rejected`
 * - 同じで、1つでも別の種類(種類がない誤りを含む)がある: `unknown`。書かれたかもしれないため
 * - 終了コード 0 で、成功の値が読める: 成功
 * - 時間切れ、出力が大きすぎた、答えが読めない、HTTP の 5xx、ほかの失敗: `unknown`
 *
 * @param result gh を動かした結果。
 * @param read 答えの本文から、成功の値を読む関数。読めなければ undefined。
 */
function judgeMutation<T>(
  result: CappedCommandResult,
  read: (body: unknown) => T | undefined,
): Judged<T> {
  if (result === "not_started") return { ok: false, outcome: "rejected" };
  if (result === "stopped" || result === "too_large") {
    return { ok: false, outcome: "unknown" };
  }
  const body = parseJson(result.stdout);
  if (result.exitCode === EXIT_OK) {
    const value = read(body);
    return value === undefined
      ? { ok: false, outcome: "unknown" }
      : { ok: true, value };
  }
  if (result.exitCode === EXIT_AUTH_REQUIRED) {
    return { ok: false, outcome: "rejected" };
  }
  if (result.exitCode !== EXIT_FAILED) return { ok: false, outcome: "unknown" };
  const errors = graphqlErrorsSchema.safeParse(body);
  if (errors.success) {
    // 誤りと一緒に、成功の値が返ることはない。返っていれば、書かれているので、結果が分からないものとする。
    if (read(body) !== undefined) return { ok: false, outcome: "unknown" };
    const types = errors.data.errors.map((error) => error.type ?? "");
    if (types.includes(RATE_LIMITED_TYPE)) {
      return { ok: false, outcome: "rate_limited" };
    }
    return types.every((type) => REFUSING_TYPES.has(type))
      ? { ok: false, outcome: "rejected" }
      : { ok: false, outcome: "unknown" };
  }
  const { stderr } = result;
  if (RATE_LIMIT_TEXT.test(stderr) || stderr.includes(HTTP_TOO_MANY_REQUESTS)) {
    return { ok: false, outcome: "rate_limited" };
  }
  const refused =
    stderr.includes(HTTP_UNAUTHORIZED) ||
    HTTP_REFUSED.test(stderr) ||
    NEVER_SENT.test(stderr);
  return { ok: false, outcome: refused ? "rejected" : "unknown" };
}

// コメントを書いた結果を、`WriteAnswer` にする。
function judgeWrite(
  result: CappedCommandResult,
  schema: typeof threadReplySchema | typeof addCommentSchema,
): WriteAnswer {
  const judged = judgeMutation(result, (body) => readWritten(body, schema));
  return judged.ok
    ? { ok: true, comment: judged.value }
    : { ok: false, outcome: judged.outcome };
}

// Issue を閉じた結果を、`CloseAnswer` にする。
function judgeClose(result: CappedCommandResult): CloseAnswer {
  const judged = judgeMutation(result, (body) => {
    const parsed = closeIssueSchema.safeParse(body);
    return parsed.success ? true : undefined;
  });
  return judged.ok ? { ok: true } : { ok: false, outcome: judged.outcome };
}

// リアクションをつけた結果を、`ReactAnswer` にする。
function judgeReaction(result: CappedCommandResult): ReactAnswer {
  const judged = judgeMutation(result, (body) =>
    addReactionSchema.safeParse(body).success ? true : undefined,
  );
  return judged.ok ? { ok: true } : { ok: false, outcome: judged.outcome };
}

// すべての GraphQL の誤りが、宛先がないこと(`NOT_FOUND`)か。ほかの断りが混ざるときは偽。
function isGone(result: CappedCommandResult): boolean {
  if (typeof result === "string" || result.exitCode !== EXIT_FAILED) {
    return false;
  }
  const errors = graphqlErrorsSchema.safeParse(parseJson(result.stdout));
  return (
    errors.success &&
    errors.data.errors.every((error) => error.type === GONE_TYPE)
  );
}

// スレッドを解決した結果と、レビューを隠した結果を、`ResolveAnswer` にする。宛先がないことは、断られたこととは分けて返す。
function judgeResolve(
  result: CappedCommandResult,
  schema: typeof resolveThreadSchema | typeof hideReviewSchema,
): ResolveAnswer {
  const judged = judgeMutation(result, (body) =>
    schema.safeParse(body).success ? true : undefined,
  );
  if (judged.ok) return { ok: true };
  return judged.outcome === "rejected" && isGone(result)
    ? { ok: false, outcome: "gone" }
    : { ok: false, outcome: judged.outcome };
}

// `gh api graphql` を1回動かして書く関数。宛先の ID と本文を確かめてから、gh を動かす。
type Mutate = (
  query: string,
  variables: Readonly<Record<string, string>>,
  destination: string,
  body: string,
  schema: typeof threadReplySchema | typeof addCommentSchema,
) => Promise<WriteAnswer>;

/** gh を動かす設定。`createGhReplies` と `createCommentWriter` が同じ形で受ける。 */
type GhWriteOptions = {
  readonly command: string;
  readonly registry?: ProcessRegistry | undefined;
  readonly timeoutMs: number;
  readonly maxStdoutBytes: number;
  readonly log: (message: string) => void;
  /** 書けなかったか、書けたか分からないときに、失敗の種類を、1回の呼び出しにつき1度だけ渡す先。答えは種類を持たないため。GitHub が断っただけなら渡さない。 */
  readonly onUnwritten?: ((failure: GhFailure) => void) | undefined;
};

// GraphQL の変更を、標準入力に JSON で渡して、gh を1回動かす。本文は引数に載らない。
async function runMutation(
  options: GhWriteOptions,
  query: string,
  variables: Readonly<Record<string, string>>,
): Promise<CappedCommandResult> {
  const result = await runCommandResult(
    [options.command, "api", "graphql", "--input", "-"],
    {
      cwd: privateTemp(),
      env: ghQueryEnv(process.env),
      timeoutMs: options.timeoutMs,
      registry: options.registry,
      maxStdoutBytes: options.maxStdoutBytes,
      stdin: JSON.stringify({ query, variables }),
    },
  );
  if (result === "too_large") {
    options.log(
      `Stopped gh: the output of a GraphQL mutation was larger than ${options.maxStdoutBytes} bytes`,
    );
  }
  return result;
}

// 失敗した答えなら、失敗の種類を知らせて、答えをそのまま返す。
function told<Answer extends { readonly ok: boolean }>(
  options: GhWriteOptions,
  result: CappedCommandResult,
  answer: Answer,
): Answer {
  if (!answer.ok) {
    const envToken = usesEnvToken(ghQueryEnv(process.env));
    tellUnwritten(options.onUnwritten, result, envToken);
  }
  return answer;
}

// 宛先か本文の形が違うので、gh を動かさずに断る。
function misshapen(options: GhWriteOptions) {
  options.onUnwritten?.("gh_unexpected");
  return { ok: false, outcome: "rejected" } as const;
}

function createMutate(options: GhWriteOptions): Mutate {
  return async (query, variables, destination, body, schema) => {
    if (
      !NODE_ID.test(destination) ||
      body === "" ||
      body.length > BODY_MAX_LENGTH
    ) {
      return misshapen(options);
    }
    const result = await runMutation(options, query, variables);
    return told(options, result, judgeWrite(result, schema));
  };
}

/**
 * Issue を閉じる関数を作る。理由は「完了」である。
 *
 * ID は、GitHub のノードの ID の形だけを通す。通らなければ、gh を動かさずに `rejected` を返す。
 * 結果の読み替えは、コメントを書くときと同じである(`judgeMutation`)。
 *
 * @param options gh を動かす設定。`createGhReplies` と同じ値を渡す。
 * @returns Issue の ID(GraphQL のノードの ID)を受け取り、結果を返す関数。
 */
export function createIssueCloser(
  options: GhWriteOptions,
): (issueId: string) => Promise<CloseAnswer> {
  return async (issueId) => {
    if (!NODE_ID.test(issueId)) return misshapen(options);
    const result = await runMutation(options, CLOSE_ISSUE_MUTATION, {
      issue: issueId,
    });
    return told(options, result, judgeClose(result));
  };
}

/**
 * `gh api graphql` でコメントに目のリアクションをつける `GithubReactions` を作る。
 *
 * 認証と、gh の動かし方と、結果の読み替えは、コメントを書くとき(`createGhReplies`)と同じである。
 * 宛先の ID は、GitHub のノードの ID の形だけを通す。通らなければ、gh を動かさずに `rejected` を返す。
 *
 * @param options gh を動かす設定。`createGhReplies` と同じ値を渡す。
 * @returns リアクションをつける ports。
 */
export function createGhReactions(options: GhWriteOptions): GithubReactions {
  return {
    async addEyes({ subjectId }) {
      if (!NODE_ID.test(subjectId)) return misshapen(options);
      const result = await runMutation(options, ADD_EYES_MUTATION, {
        subject: subjectId,
      });
      return told(options, result, judgeReaction(result));
    },
  };
}

/**
 * 宛先の会話に、コメントを1つ書く関数を作る。PR と Issue のどちらの宛先にも使える。
 *
 * 書き方と結果の読み替えは、`createGhReplies` の `commentOnPullRequest` と同じである。
 *
 * @param options gh を動かす設定。`createGhReplies` と同じ値を渡す。
 * @returns 宛先の ID(GraphQL のノードの ID)と本文を受け取り、結果を返す関数。
 */
export function createCommentWriter(
  options: GhWriteOptions,
): (input: {
  readonly subjectId: string;
  readonly body: string;
}) => Promise<WriteAnswer> {
  const mutate = createMutate(options);
  return ({ subjectId, body }) =>
    mutate(
      ADD_COMMENT_MUTATION,
      { subject: subjectId, body },
      subjectId,
      body,
      addCommentSchema,
    );
}

/**
 * `gh api graphql` で GitHub にコメントを書く `GithubReplies` を作る。
 *
 * 認証は `gh` に任せる。環境変数は、読む側(`createGhComments`)と同じ作り方で渡す(`ghQueryEnv`)。
 * リクエストの全体を、標準入力に JSON で渡す(`--input -`)。本文は引数に載らないので、`@` や `-` で始まる本文も、ファイルや引数として読まれない。
 * 作業フォルダは、git の文脈のない一時フォルダにする。サーバーを起動したフォルダのリポジトリを、gh に読ませないため。
 * 標準出力の大きさに上限があり、超えたら結果が分からないものとして扱う。
 * ID は、GitHub のノードの ID の形だけを通し、本文は空でなく、上限の長さに収まるものだけを通す。通らなければ、gh を動かさずに `rejected` を返す。
 * ログには、固定の文だけを書く。本文は書かない。
 * 結果の読み替えは、`judgeWrite` が決める。
 *
 * @param options `command` は実行する gh のパスか名前。
 *   `timeoutMs` は、gh を1回動かすのを諦めるまでのミリ秒。
 *   `maxStdoutBytes` は、gh の標準出力の大きさの上限。
 *   `log` は、出力が上限を超えて止めたときに、英語の1行を渡す。出力の中身は渡さない。
 *   どれも `main.ts` が既定を渡し、テストは偽の gh を渡す。
 *   `registry` があれば、動いている gh を登録する。止めるときにまとめて止められ、更新の前の確かめが、動いている数に数える。
 * @returns コメントを書く ports。
 */
export function createGhReplies(options: GhWriteOptions): GithubReplies {
  const mutate = createMutate(options);
  const commentOnSubject = createCommentWriter(options);

  return {
    replyToThread({ threadId, body }) {
      return mutate(
        REPLY_TO_THREAD_MUTATION,
        { thread: threadId, body },
        threadId,
        body,
        threadReplySchema,
      );
    },

    commentOnPullRequest({ pullRequestId, body }) {
      return commentOnSubject({ subjectId: pullRequestId, body });
    },

    async resolveThread({ threadId }) {
      if (!NODE_ID.test(threadId)) return misshapen(options);
      const result = await runMutation(options, RESOLVE_THREAD_MUTATION, {
        thread: threadId,
      });
      return told(options, result, judgeResolve(result, resolveThreadSchema));
    },

    async hideReview({ reviewId }) {
      if (!NODE_ID.test(reviewId)) return misshapen(options);
      const result = await runMutation(options, HIDE_REVIEW_MUTATION, {
        review: reviewId,
      });
      return told(options, result, judgeResolve(result, hideReviewSchema));
    },
  };
}
