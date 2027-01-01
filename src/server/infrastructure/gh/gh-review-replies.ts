import { z } from "zod";

import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type {
  GithubReviewReplies,
  ReplyScan,
} from "@/server/application/ports/github-review-replies";
import { isFullName } from "@/server/domain/repository-name";
import {
  LOGIN_SHAPE,
  type ReplyAuthor,
  type ReplyMeta,
} from "@/server/domain/review-reply";
import { NODE_ID } from "@/server/infrastructure/gh/gh-comments";
import { ghQueryEnv } from "@/server/infrastructure/gh/gh-env";
import {
  judgeGraphql,
  usesEnvToken,
} from "@/server/infrastructure/gh/gh-outcome";
import { judgeRest } from "@/server/infrastructure/gh/gh-rest-outcome";
import { privateTemp } from "@/server/infrastructure/private-temp";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

// 返信の印だけを読む(`REPLIES_QUERY`)。本文、パス、差分の断片は、1つも頼まない。
// スレッドは50件、スレッドの中のコメントは50件ずつ読む。書いた人は、ログイン名と、ユーザーの ID だけを頼む。
const ACTOR = "__typename ... on User { id }";
const COMMENT_FIELDS = `id createdAt updatedAt lastEditedAt isMinimized createdViaEmail state authorAssociation author { __typename login ... on User { id } } editor { ${ACTOR} }`;
const PAGE_INFO = "pageInfo { hasNextPage endCursor }";
/**
 * 返信の印を読む問い合わせ。
 *
 * @public
 */
export const REPLIES_QUERY = `query($owner: String!, $name: String!, $number: Int!, $after: String) { viewer { id } repository(owner: $owner, name: $name) { pullRequest(number: $number) { id state author { ${ACTOR} } reviewThreads(first: 50, after: $after) { ${PAGE_INFO} nodes { isResolved comments(first: 50) { ${PAGE_INFO} nodes { ${COMMENT_FIELDS} } } } } } } }`;

const timeSchema = z.iso.datetime().transform((value) => new Date(value));

const actorSchema = z
  .object({ __typename: z.string(), id: z.string().optional() })
  .nullable();

const authorSchema = z
  .object({
    __typename: z.string(),
    login: z.string(),
    id: z.string().optional(),
  })
  .nullable();

const commentSchema = z.object({
  id: z.string().regex(NODE_ID),
  createdAt: timeSchema,
  updatedAt: timeSchema,
  lastEditedAt: timeSchema.nullable(),
  isMinimized: z.boolean(),
  createdViaEmail: z.boolean(),
  state: z.string(),
  authorAssociation: z.string(),
  author: authorSchema,
  editor: actorSchema,
});

const pageInfoSchema = z.union([
  z.object({ hasNextPage: z.literal(true), endCursor: z.string().min(1) }),
  z.object({ hasNextPage: z.literal(false) }),
]);

const threadSchema = z.object({
  isResolved: z.boolean(),
  comments: z.object({
    pageInfo: pageInfoSchema,
    nodes: z.array(commentSchema.nullable()),
  }),
});

const repliesPageSchema = z.object({
  data: z.object({
    viewer: z.object({ id: z.string().min(1) }),
    repository: z
      .object({
        pullRequest: z
          .object({
            id: z.string().min(1),
            state: z.string(),
            author: actorSchema,
            reviewThreads: z.object({
              pageInfo: pageInfoSchema,
              nodes: z.array(threadSchema.nullable()),
            }),
          })
          .nullable(),
      })
      .nullable(),
  }),
});

type RepliesPage = z.infer<typeof repliesPageSchema>;

const roleSchema = z.object({
  permission: z.string(),
  role_name: z.string().optional(),
});

// ユーザーの ID を持つのは、`... on User` だけである。Bot、組織、消えたユーザー(null)は、ユーザーでないものとして扱う。
function toAuthor(raw: z.infer<typeof authorSchema>): ReplyAuthor {
  return raw?.__typename === "User" && raw.id !== undefined
    ? { kind: "user", id: raw.id, login: raw.login }
    : { kind: "other" };
}

// 編集した人のユーザーの ID。編集されていなければ null。ユーザーでない人が編集したときは、どの本人の ID とも合わない空の文字列。
function toEditorId(raw: z.infer<typeof actorSchema>): string | null {
  if (raw === null) return null;
  return raw.__typename === "User" && raw.id !== undefined ? raw.id : "";
}

/**
 * `gh api` で、ファクトリーの指摘への返信を読む `GithubReviewReplies` を作る。
 *
 * 認証は `gh` に任せる。読むだけで、GitHub に書く呼び出しはしない。
 * GraphQL の変数は `-f` で渡す。`-F` に渡すのは、PR の番号(安全な正の整数だけ)と、このファイルが書く値だけである。
 * REST のパスに入れるのは、形を確かめた `owner/name` と、形を確かめたログイン名だけである。
 * 作業フォルダは、git の文脈のない一時フォルダにする。サーバーを起動したフォルダのリポジトリを、gh に読ませないため。
 * 標準出力の大きさに上限があり、超えたら読めなかったものとして扱う(時間切れとは分ける)。
 * 失敗の種類は `judgeGraphql` と `judgeRest` が決める。答えの形が読めなければ `gh_unexpected` にする。
 *
 * @param options `command` は実行する gh のパスか名前。
 *   `timeoutMs` は、gh を1回動かすのを諦めるまでのミリ秒。
 *   `pageCap` は、スレッドを読む回の数の上限。
 *   `maxStdoutBytes` は、gh の標準出力の大きさの上限。超えたら、時間切れではなく、読めない答えとして扱う。
 *   `log` は、出力が上限を超えて止めたときに、英語の1行を渡す。出力の中身は渡さない。
 *   `registry` があれば、動いている gh を登録する。止めるときにまとめて止められ、更新の前の確かめが、動いている数に数える。
 * @returns 返信を読む ports。
 */
export function createGhReviewReplies(options: {
  readonly command: string;
  readonly registry?: ProcessRegistry | undefined;
  readonly timeoutMs: number;
  readonly pageCap: number;
  readonly maxStdoutBytes: number;
  readonly log: (message: string) => void;
}): GithubReviewReplies {
  async function run(argv: readonly string[]) {
    const env = ghQueryEnv(process.env);
    const result = await runCommandResult([options.command, ...argv], {
      cwd: privateTemp(),
      env,
      timeoutMs: options.timeoutMs,
      registry: options.registry,
      maxStdoutBytes: options.maxStdoutBytes,
    });
    if (result === "too_large") {
      options.log(
        `Stopped gh: the output was larger than ${options.maxStdoutBytes} bytes`,
      );
    }
    return { result, envToken: usesEnvToken(env) };
  }

  return {
    async readReplies(fullName, number) {
      // 外から来た値は、gh に渡す前に確かめる。番号は `-F` で整数として渡すので、安全な正の整数だけを通す。
      if (
        !isFullName(fullName) ||
        !Number.isSafeInteger(number) ||
        number < 1
      ) {
        return { ok: false, failure: "gh_unexpected" };
      }
      const slash = fullName.indexOf("/");
      const replies: ReplyMeta[] = [];
      let first: { id: string; viewer: string } | undefined;
      let cursor: string | null = null;
      let truncated = false;
      for (let round = 1; ; round += 1) {
        const { result, envToken } = await run([
          "api",
          "graphql",
          "-f",
          `query=${REPLIES_QUERY}`,
          "-f",
          `owner=${fullName.slice(0, slash)}`,
          "-f",
          `name=${fullName.slice(slash + 1)}`,
          "-F",
          `number=${number}`,
          ...(cursor === null ? [] : ["-f", `after=${cursor}`]),
        ]);
        const answer = judgeGraphql(result, envToken);
        if (!answer.ok) return answer;
        const parsed = repliesPageSchema.safeParse(answer.body);
        if (!parsed.success) return { ok: false, failure: "gh_unexpected" };
        const page: RepliesPage["data"] = parsed.data.data;
        const pullRequest = page.repository?.pullRequest ?? null;
        // 読めない PR(見つからない、権限がない)は、返信がないのではなく、読めなかったことである。
        if (pullRequest === null) return { ok: true, value: null };
        first ??= { id: pullRequest.id, viewer: page.viewer.id };
        // 読んでいる間に、別の PR か別の読み手になったら、印がつながらないので、この回は諦める。
        if (first.id !== pullRequest.id || first.viewer !== page.viewer.id) {
          return { ok: false, failure: "gh_unexpected" };
        }
        for (const thread of pullRequest.reviewThreads.nodes) {
          if (thread === null) continue;
          if (thread.comments.pageInfo.hasNextPage) truncated = true;
          const [root, ...rest] = thread.comments.nodes;
          // 最初のコメントが読めないスレッドは、ファクトリーの指摘かを見分けられないので、飛ばす。
          if (root === null || root === undefined) continue;
          for (const node of rest) {
            if (node === null) continue;
            replies.push({
              id: node.id,
              rootId: root.id,
              rootCreatedAt: root.createdAt,
              resolved: thread.isResolved,
              createdAt: node.createdAt,
              updatedAt: node.updatedAt,
              lastEditedAt: node.lastEditedAt,
              author: toAuthor(node.author),
              editorId: toEditorId(node.editor),
              state: node.state,
              isMinimized: node.isMinimized,
              createdViaEmail: node.createdViaEmail,
              authorAssociation: node.authorAssociation,
            });
          }
        }
        const { pageInfo } = pullRequest.reviewThreads;
        const done = !pageInfo.hasNextPage;
        // 上限に達しても残りがあれば、読んだところまでを返して、読み切れなかったことを伝える。
        if (done || round >= options.pageCap) {
          return {
            ok: true,
            value: {
              viewerId: first.viewer,
              pullRequest: {
                id: first.id,
                state: pullRequest.state,
                authorId:
                  pullRequest.author?.__typename === "User"
                    ? (pullRequest.author.id ?? null)
                    : null,
              },
              replies,
              truncated: truncated || !done,
            } satisfies ReplyScan,
          };
        }
        cursor = pageInfo.endCursor;
      }
    },

    async readRole(fullName, login): Promise<GithubAnswer<string | null>> {
      if (!isFullName(fullName) || !LOGIN_SHAPE.test(login)) {
        return { ok: false, failure: "gh_unexpected" };
      }
      const { result, envToken } = await run([
        "api",
        "--method",
        "GET",
        `repos/${fullName}/collaborators/${login}/permission`,
      ]);
      // 出力が大きすぎて止めたのは、時間切れではなく、読める大きさの答えが返らなかったことである。
      if (result === "too_large") {
        return { ok: false, failure: "gh_unexpected" };
      }
      const answer = judgeRest(result, envToken);
      if (answer.kind === "failed") {
        return { ok: false, failure: answer.failure };
      }
      if (answer.kind === "unreadable") return { ok: true, value: null };
      const parsed = roleSchema.safeParse(answer.body);
      if (!parsed.success) return { ok: false, failure: "gh_unexpected" };
      // `role_name` は、`maintain` と `triage` を見分ける。ないときは、`permission` で答える。
      return {
        ok: true,
        value: parsed.data.role_name ?? parsed.data.permission,
      };
    },
  };
}
