import { z } from "zod";

import type {
  CommentToRead,
  GithubComments,
} from "@/server/application/ports/github-comments";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type {
  GithubActor,
  GithubCommentContent,
  GithubCommentKind,
  GithubCommentMeta,
} from "@/server/domain/github-comment";
import { isFullName } from "@/server/domain/repository-name";
import { ghQueryEnv } from "@/server/infrastructure/gh/gh-env";
import {
  judgeGraphql,
  refusalsOf,
  usesEnvToken,
} from "@/server/infrastructure/gh/gh-outcome";
import { privateTemp } from "@/server/infrastructure/private-temp";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

// 他人の文を読む前に、印だけを読む問い合わせ(1回目)。本文、パス、差分の断片は、1つも頼まない。
// 3つの一覧は、それぞれ `$with…` が真のときだけ読み、次のページがあるものだけを、次の回に読む。
// 応答の大きさを抑えるため、会話とレビューは100件、スレッドは50件、スレッドの中のコメントは50件ずつ読む。
const ACTOR = "__typename ... on User { id }";
const COMMENT_FIELDS = `id databaseId createdAt updatedAt lastEditedAt isMinimized createdViaEmail author { ${ACTOR} } editor { ${ACTOR} }`;
const PAGE_INFO = "pageInfo { hasNextPage endCursor }";
/**
 * コメントの印を読む問い合わせ(1回目)。
 *
 * @public
 */
export const META_QUERY = `query($owner: String!, $name: String!, $number: Int!, $withComments: Boolean!, $commentsAfter: String, $withReviews: Boolean!, $reviewsAfter: String, $withThreads: Boolean!, $threadsAfter: String) { viewer { id } repository(owner: $owner, name: $name) { pullRequest(number: $number) { id headRefOid state author { ${ACTOR} } comments(first: 100, after: $commentsAfter) @include(if: $withComments) { ${PAGE_INFO} nodes { ${COMMENT_FIELDS} } } reviews(first: 100, after: $reviewsAfter) @include(if: $withReviews) { ${PAGE_INFO} nodes { ${COMMENT_FIELDS} state } } reviewThreads(first: 50, after: $threadsAfter) @include(if: $withThreads) { ${PAGE_INFO} nodes { id isResolved comments(first: 50) { ${PAGE_INFO} nodes { ${COMMENT_FIELDS} state } } } } } } }`;

/**
 * PR の ID と状態と先頭だけを読む軽い問い合わせ。
 *
 * 書き込みの直前の確かめに使う。コメントは1つも頼まない。
 *
 * @public
 */
export const HEAD_QUERY =
  "query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { id headRefOid state } } }";

const CONTENT_COMMON = `id updatedAt isMinimized editor { ${ACTOR} } body`;
/**
 * 受け取ると決めたコメントの本文と位置だけを読む問い合わせ(2回目)。
 *
 * ID で引き、書いた人は読み直さない。
 * `updatedAt`、`editor`、`isMinimized` は、1回目から本文を読むまでの間に、編集か折りたたみが起きていないかを確かめるために読む。
 *
 * @public
 */
export const CONTENT_QUERY = `query($ids: [ID!]!) { nodes(ids: $ids) { __typename ... on IssueComment { ${CONTENT_COMMON} } ... on PullRequestReview { ${CONTENT_COMMON} } ... on PullRequestReviewComment { ${CONTENT_COMMON} path line originalLine startLine diffHunk outdated originalCommit { oid } } } }`;

// 1回の問い合わせで引く ID の数。GitHub の `nodes` の上限は 100 である。
const CONTENT_CHUNK = 100;

// 保存する本文と差分の断片の長さの上限。GitHub の本文の上限(65536)より大きく、想定外の大きさを止めるためだけに置く。
const STORED_TEXT_MAX = 100_000;

// GitHub のノードの ID。問い合わせの変数に渡す前に、この形だけを通す。
export const NODE_ID = /^[A-Za-z0-9_=-]{1,200}$/;

const nodeIdSchema = z.string().regex(NODE_ID);

const timeSchema = z.iso.datetime().transform((value) => new Date(value));

// `... on User { id }` だけを頼むので、ID を持つのは User だけである。Bot、組織、消えたユーザー(null)は `other` にする。
const rawActorSchema = z
  .object({ __typename: z.string(), id: z.string().optional() })
  .nullable();

function toActor(raw: z.infer<typeof rawActorSchema>): GithubActor {
  return raw?.__typename === "User" && raw.id !== undefined
    ? { kind: "user", id: raw.id }
    : { kind: "other" };
}

// 書いた人が分からないコメント。ユーザー以外の人が書いたものとして扱う。
const NOT_A_USER: GithubActor = { kind: "other" };

// 書いた人。消えたユーザー(null)は、ユーザーではないものとして扱う。
const authorSchema = rawActorSchema.transform(toActor);

// 編集した人。null は、編集されていないこと。
const editorSchema = rawActorSchema.transform((raw) =>
  raw === null ? null : toActor(raw),
);

const commentFields = {
  id: nodeIdSchema,
  databaseId: z.number().int(),
  createdAt: timeSchema,
  updatedAt: timeSchema,
  lastEditedAt: timeSchema.nullable(),
  isMinimized: z.boolean(),
  createdViaEmail: z.boolean(),
  author: authorSchema,
  editor: editorSchema,
};

// 一覧の1ページ。次のページがあるのにカーソルがなければ、形が違うものとして扱う。
// 読めないノード(null)は、読めなかったコメントなので、後で飛ばす。
function connection<T extends z.ZodType>(node: T) {
  return z.object({
    pageInfo: z.union([
      z.object({ hasNextPage: z.literal(true), endCursor: z.string().min(1) }),
      z.object({ hasNextPage: z.literal(false) }),
    ]),
    nodes: z.array(node.nullable()),
  });
}

type PageInfo = z.infer<ReturnType<typeof connection>>["pageInfo"];

const issueCommentSchema = z.object(commentFields);

const reviewSchema = z.object({ ...commentFields, state: z.string() });

const threadSchema = z.object({
  id: nodeIdSchema,
  isResolved: z.boolean(),
  comments: connection(reviewSchema),
});

const headSchema = z.object({
  data: z.object({
    repository: z
      .object({
        pullRequest: z
          .object({
            id: z.string().min(1),
            headRefOid: z.string().regex(/^[0-9a-f]{40,64}$/),
            state: z.string(),
          })
          .nullable(),
      })
      .nullable(),
  }),
});

const metaPageSchema = z.object({
  data: z.object({
    viewer: z.object({ id: z.string().min(1) }),
    repository: z
      .object({
        pullRequest: z
          .object({
            id: z.string().min(1),
            headRefOid: z.string().regex(/^[0-9a-f]{40,64}$/),
            state: z.string(),
            author: authorSchema,
            comments: connection(issueCommentSchema).optional(),
            reviews: connection(reviewSchema).optional(),
            reviewThreads: connection(threadSchema).optional(),
          })
          .nullable(),
      })
      .nullable(),
  }),
});

type MetaPage = z.infer<typeof metaPageSchema>;

const contentBase = {
  id: nodeIdSchema,
  updatedAt: timeSchema,
  isMinimized: z.boolean(),
  editor: editorSchema,
  body: z.string(),
};

const contentSchema = z.object({
  data: z.object({
    nodes: z.array(
      z.union([
        z.object({ __typename: z.literal("IssueComment"), ...contentBase }),
        z.object({
          __typename: z.literal("PullRequestReview"),
          ...contentBase,
        }),
        z.object({
          __typename: z.literal("PullRequestReviewComment"),
          ...contentBase,
          path: z.string(),
          line: z.number().int().nullable(),
          originalLine: z.number().int().nullable(),
          startLine: z.number().int().nullable(),
          diffHunk: z.string(),
          outdated: z.boolean(),
          originalCommit: z.object({ oid: z.string() }).nullable(),
        }),
        // 消えたコメント(null)と、知らない種類のノードは、読めなかったものとして飛ばす。
        z.looseObject({}).transform(() => null),
        z.null(),
      ]),
    ),
  }),
});

type ContentNode = NonNullable<
  z.infer<typeof contentSchema>["data"]["nodes"][number]
>;

// 読めたノードだけを残す。
function present<T>(nodes: readonly (T | null)[] | undefined): T[] {
  return (nodes ?? []).filter((node): node is T => node !== null);
}

// 次のページのカーソル。最後のページと、読んでいない一覧は null。
function nextCursor(
  page: { readonly pageInfo: PageInfo } | undefined,
): string | null {
  if (page === undefined || !page.pageInfo.hasNextPage) return null;
  return page.pageInfo.endCursor;
}

function kindOf(typename: ContentNode["__typename"]): GithubCommentKind {
  switch (typename) {
    case "IssueComment":
      return "issue_comment";
    case "PullRequestReview":
      return "review";
    case "PullRequestReviewComment":
      return "review_comment";
  }
}

function toContent(node: ContentNode): GithubCommentContent {
  const base = {
    kind: kindOf(node.__typename),
    id: node.id,
    updatedAt: node.updatedAt,
    editor: node.editor,
    isMinimized: node.isMinimized,
    body: node.body.slice(0, STORED_TEXT_MAX),
  };
  if (node.__typename !== "PullRequestReviewComment") {
    return {
      ...base,
      path: null,
      line: null,
      originalLine: null,
      startLine: null,
      diffHunk: null,
      commitOid: null,
      outdated: false,
    };
  }
  return {
    ...base,
    path: node.path,
    line: node.line,
    originalLine: node.originalLine,
    startLine: node.startLine,
    // 差分の断片は、コメントを付けた行が末尾にあるので、長いときは末尾を残す。
    diffHunk: node.diffHunk.slice(-STORED_TEXT_MAX),
    commitOid: node.originalCommit?.oid ?? null,
    outdated: node.outdated,
  };
}

/**
 * `gh api graphql` で PR のコメントを読む `GithubComments` を作る。
 *
 * 認証は `gh` に任せる。読むだけで、GitHub に書く呼び出しはしない。
 * 文字列の変数は `-f` で渡す。`-F` は `@` で始まる値をファイルとして読むので、外から来た文字列には使わない。
 * `-F` に渡すのは、PR の番号(安全な正の整数だけ)と、このファイルが書く真偽値だけである。
 * 作業フォルダは、git の文脈のない一時フォルダにする。サーバーを起動したフォルダのリポジトリを、gh に読ませないため。
 * 標準出力の大きさに上限があり、超えたら読めなかったものとして扱う(時間切れとは分ける)。
 * 失敗の種類は `judgeGraphql` が決める。答えの形が読めなければ `gh_unexpected` にする。
 *
 * @param options `command` は実行する gh のパスか名前。
 *   `timeoutMs` は、gh を1回動かすのを諦めるまでのミリ秒。
 *   `pageCap` は、印を読む回の数の上限。1回で、3つの一覧の次のページを1ページずつ読む。
 *   `maxStdoutBytes` は、gh の標準出力の大きさの上限。超えたら、時間切れではなく、読めない答えとして扱う。
 *   `log` は、出力が上限を超えて止めたときに、英語の1行を渡す。出力の中身は渡さない。
 *   どれも `main.ts` が既定を渡し、テストは偽の gh と小さな上限を渡す。
 *   `registry` があれば、動いている gh を登録する。止めるときにまとめて止められ、更新の前の確かめが、動いている数に数える。
 * @returns コメントを読む ports。
 */
export function createGhComments(options: {
  readonly command: string;
  readonly registry?: ProcessRegistry | undefined;
  readonly timeoutMs: number;
  readonly pageCap: number;
  readonly maxStdoutBytes: number;
  readonly log: (message: string) => void;
}): GithubComments {
  async function query<T>(
    args: readonly string[],
    parse: (body: unknown) => T | undefined,
  ): Promise<GithubAnswer<T>> {
    const env = ghQueryEnv(process.env);
    const result = await runCommandResult(
      [options.command, "api", "graphql", ...args],
      {
        cwd: privateTemp(),
        env,
        timeoutMs: options.timeoutMs,
        registry: options.registry,
        maxStdoutBytes: options.maxStdoutBytes,
      },
    );
    // 出力が大きすぎて止めたことは、時間切れと分けて残す。文は固定で、出力の中身は書かない。
    if (result === "too_large") {
      options.log(
        `Stopped gh: the output of a GraphQL query was larger than ${options.maxStdoutBytes} bytes`,
      );
    }
    const answer = judgeGraphql(result, usesEnvToken(env));
    if (!answer.ok) return answer;
    const value = parse(answer.body);
    return value === undefined
      ? { ok: false, failure: "gh_unexpected" }
      : { ok: true, value };
  }

  function parseMeta(body: unknown): MetaPage | undefined {
    const parsed = metaPageSchema.safeParse(body);
    return parsed.success ? parsed.data : undefined;
  }

  function parseContents(body: unknown) {
    const parsed = contentSchema.safeParse(body);
    return parsed.success
      ? { nodes: parsed.data.data.nodes, isRefused: refusalsOf(body) }
      : undefined;
  }

  return {
    async readPullRequestHead(fullName, number) {
      if (
        !isFullName(fullName) ||
        !Number.isSafeInteger(number) ||
        number < 1
      ) {
        return { ok: false, failure: "gh_unexpected" };
      }
      const slash = fullName.indexOf("/");
      const answer = await query(
        [
          "-f",
          `query=${HEAD_QUERY}`,
          "-f",
          `owner=${fullName.slice(0, slash)}`,
          "-f",
          `name=${fullName.slice(slash + 1)}`,
          "-F",
          `number=${number}`,
        ],
        (body) => {
          const parsed = headSchema.safeParse(body);
          return parsed.success ? parsed.data : undefined;
        },
      );
      if (!answer.ok) return answer;
      const pullRequest = answer.value.data.repository?.pullRequest ?? null;
      return {
        ok: true,
        value:
          pullRequest === null
            ? null
            : {
                id: pullRequest.id,
                state: pullRequest.state,
                headSha: pullRequest.headRefOid,
              },
      };
    },

    async readPullRequest(fullName, number) {
      // 外から来た値は、gh に渡す前に確かめる。番号は `-F` で整数として渡すので、安全な正の整数だけを通す。
      if (
        !isFullName(fullName) ||
        !Number.isSafeInteger(number) ||
        number < 1
      ) {
        return { ok: false, failure: "gh_unexpected" };
      }
      const slash = fullName.indexOf("/");
      const owner = fullName.slice(0, slash);
      const name = fullName.slice(slash + 1);
      const comments: GithubCommentMeta[] = [];
      // 最初の回に読んだ、PR と読み手の印。後の回が食い違えば、印がつながらない。
      let first: { id: string; head: string; viewer: string } | undefined;
      let threadsTruncated = false;
      // 次に読む一覧と、そのカーソル。カーソルが null で `pending` が真なら、最初のページ。
      let cursors: Record<"comments" | "reviews" | "threads", string | null> = {
        comments: null,
        reviews: null,
        threads: null,
      };
      let pending = { comments: true, reviews: true, threads: true };
      for (let round = 1; ; round += 1) {
        const answer = await query(
          [
            "-f",
            `query=${META_QUERY}`,
            "-f",
            `owner=${owner}`,
            "-f",
            `name=${name}`,
            "-F",
            `number=${number}`,
            "-F",
            `withComments=${pending.comments}`,
            "-F",
            `withReviews=${pending.reviews}`,
            "-F",
            `withThreads=${pending.threads}`,
            ...Object.entries(cursors).flatMap(([list, cursor]) =>
              cursor === null ? [] : ["-f", `${list}After=${cursor}`],
            ),
          ],
          parseMeta,
        );
        if (!answer.ok) return answer;
        const pullRequest = answer.value.data.repository?.pullRequest ?? null;
        // 読めない PR(見つからない、権限がない)は、コメントがないのではなく、読めなかったことである。
        if (pullRequest === null) return { ok: true, value: null };
        const seen = {
          id: pullRequest.id,
          head: pullRequest.headRefOid,
          viewer: answer.value.data.viewer.id,
        };
        first ??= seen;
        // 読んでいる間に、PR の先頭が動いたか、別の PR になったかしたら、印がつながらないので、この回は諦める。
        if (
          first.id !== seen.id ||
          first.head !== seen.head ||
          first.viewer !== seen.viewer
        ) {
          return { ok: false, failure: "gh_unexpected" };
        }
        const { comments: issueComments, reviews, reviewThreads } = pullRequest;
        // 頼んだ一覧が答えにないのは、最後のページまで読めたことではなく、答えの形が違うことである。
        if (
          (pending.comments && issueComments === undefined) ||
          (pending.reviews && reviews === undefined) ||
          (pending.threads && reviewThreads === undefined)
        ) {
          return { ok: false, failure: "gh_unexpected" };
        }
        for (const node of present(issueComments?.nodes)) {
          comments.push({
            ...node,
            kind: "issue_comment",
            state: null,
            thread: null,
          });
        }
        for (const node of present(reviews?.nodes)) {
          comments.push({ ...node, kind: "review", thread: null });
        }
        for (const thread of present(reviewThreads?.nodes)) {
          // スレッドの中のコメントが、1ページに収まらないときは、読み切れていない。
          if (thread.comments.pageInfo.hasNextPage) threadsTruncated = true;
          // 読めなかったコメント(null)は、書いた人が分からないので、ユーザー以外の人が書いたものとして数える。
          const threadAuthors = thread.comments.nodes.map((node) =>
            node === null ? NOT_A_USER : node.author,
          );
          for (const node of present(thread.comments.nodes)) {
            comments.push({
              ...node,
              kind: "review_comment",
              thread: {
                id: thread.id,
                // スレッドの最初のコメント。読めなかったときは null。
                rootId: thread.comments.nodes[0]?.id ?? null,
                resolved: thread.isResolved,
                authors: threadAuthors,
              },
            });
          }
        }
        cursors = {
          comments: nextCursor(issueComments),
          reviews: nextCursor(reviews),
          threads: nextCursor(reviewThreads),
        };
        pending = {
          comments: cursors.comments !== null,
          reviews: cursors.reviews !== null,
          threads: cursors.threads !== null,
        };
        const done = !pending.comments && !pending.reviews && !pending.threads;
        // 上限に達しても残りがあれば、読んだところまでを返して、読み切れなかったことを伝える。
        if (done || round >= options.pageCap) {
          return {
            ok: true,
            value: {
              viewerId: first.viewer,
              pullRequest: {
                id: first.id,
                author: pullRequest.author,
                headSha: first.head,
                state: pullRequest.state,
              },
              comments,
              truncated: threadsTruncated || !done,
            },
          };
        }
      }
    },

    async readContents(requested: readonly CommentToRead[]) {
      const wanted = new Map(requested.map((comment) => [comment.id, comment]));
      const ids = [...wanted.keys()];
      const contents: GithubCommentContent[] = [];
      const refused = new Set<string>();
      for (let start = 0; start < ids.length; start += CONTENT_CHUNK) {
        const chunk = ids.slice(start, start + CONTENT_CHUNK);
        // ID は、変数に渡す前に、GitHub のノードの ID の形だけを通す。
        if (!chunk.every((id) => NODE_ID.test(id))) {
          return { ok: false, failure: "gh_unexpected" };
        }
        // 消えたコメントは `NOT_FOUND`、組織に断られたコメントは `FORBIDDEN` の誤りと null で返る。どちらも答えとして読む。
        // 読めない1件のために、ほかのコメントの本文まで失わないため。
        const answer = await query(
          [
            "-f",
            `query=${CONTENT_QUERY}`,
            ...chunk.flatMap((id) => ["-f", `ids[]=${id}`]),
          ],
          parseContents,
        );
        if (!answer.ok) return answer;
        const { nodes, isRefused } = answer.value;
        for (const [index, id] of chunk.entries()) {
          if (isRefused(index)) refused.add(id);
        }
        for (const node of present(nodes)) {
          const content = toContent(node);
          const request = wanted.get(content.id);
          // 一部の欄だけを断られたコメントも、返さない。null の編集した人を、編集がないことと読み違えないため。
          if (refused.has(content.id)) continue;
          // 頼んだコメントで、頼んだ種別と同じものだけを返す。
          if (request?.kind === content.kind) contents.push(content);
        }
      }
      return { ok: true, value: { contents, refused } };
    },
  };
}
