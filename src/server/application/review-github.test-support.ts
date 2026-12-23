import type { GithubComments } from "@/server/application/ports/github-comments";
import type { GithubReplies } from "@/server/application/ports/github-replies";
import type {
  GithubReviewPullRequests,
  PullRequestSnapshot,
} from "@/server/application/ports/github-review-pull-requests";
import type {
  GithubReviewReplies,
  ReplyScan,
} from "@/server/application/ports/github-review-replies";
import type {
  GithubReviews,
  ReviewLineComment,
} from "@/server/application/ports/github-reviews";
import type {
  GithubCommentContent,
  GithubCommentMeta,
} from "@/server/domain/github-comment";
import type { ReadBackComment } from "@/server/domain/review-post";
import type { ReplyMeta } from "@/server/domain/review-reply";

// PR 1つの、レビューと返信の側の、メモリの GitHub。
// 書き込みは、前の段が GitHub に渡した値のまま持つ。次の段の読み出しは、その値から答える。
// (行のコメントの ID とスレッドは、レビューを書いたときに決まり、返信の宛先と、再レビューのきっかけになる。)
// 連鎖のテスト(`*.chain.medium.test.ts`)が、レビューの投稿、指摘への返信、返信の受け取りの間で、同じ GitHub を共有するために使う。

const ME = { kind: "user", id: "U_me", login: "me" } as const;

type PostedComment = {
  /** この行のコメントを持つレビューの整数の ID。 */
  readonly reviewId: number;
  readonly nodeId: string;
  readonly path: string;
  readonly line: number;
  readonly body: string;
  readonly createdAt: Date;
};

type HumanReply = {
  readonly id: string;
  readonly rootId: string;
  readonly author: { readonly id: string; readonly login: string };
  readonly body: string;
  readonly createdAt: Date;
};

/** 偽の GitHub の、PR 1つの設定。 */
export type FakeReviewGithubOptions = {
  readonly repository: string;
  readonly number: number;
  /** PR の ID(GraphQL のノードの ID)。 */
  readonly pullRequestId: string;
  /** PR を書いた人のユーザーの ID。 */
  readonly authorId: string;
  /** PR の今の先頭のコミット。 */
  readonly head: () => string;
  /** レビューを頼んだラベルを付けた時刻。 */
  readonly labeledAt: Date;
  /** 書いた時刻。レビューの行のコメントの時刻になる。 */
  readonly now: () => Date;
  /** レビューの行のコメントを付けられる行。PR の今の差分と、レビューした版の差分の、どちらも同じである。 */
  readonly diff: ReadonlyMap<string, ReadonlySet<number>>;
};

/**
 * レビューの投稿、返信の投稿、返信の読み出しを、同じ PR の上で受ける、メモリの GitHub を作る。
 *
 * @param options PR の設定。
 * @returns 各 ports の偽物と、書かれたものの記録。`addHumanReply` は、書き込める人が、行のコメントのスレッドに返信したことにする。
 */
export function createFakeReviewGithub(options: FakeReviewGithubOptions) {
  const created: {
    readonly body: string;
    readonly comments: readonly ReviewLineComment[];
  }[] = [];
  const posted: PostedComment[] = [];
  const humanReplies: HumanReply[] = [];
  const threadReplies: { readonly threadId: string; readonly body: string }[] =
    [];
  const conversation: string[] = [];
  const hiddenReviews: string[] = [];
  const resolved: string[] = [];
  const eyes: string[] = [];
  const url = `https://github.com/${options.repository}/pull/${options.number}`;

  const threadOf = (nodeId: string) => `THREAD_${nodeId}`;

  const reviews: GithubReviews = {
    readViewerLogin: async () => ({ ok: true, value: ME.login }),
    readViewerReviews: async () => ({
      ok: true,
      value: { reviews: [], complete: true },
    }),
    readDiff: async () => ({ ok: true, value: options.diff }),
    // レビューした版の差分も、同じ行を持つ。
    readDiffAt: async () => ({ ok: true, value: options.diff }),
    createReview: async (input) => {
      created.push({ body: input.body, comments: input.comments });
      const reviewId = 70 + created.length;
      for (const comment of input.comments) {
        posted.push({
          reviewId,
          nodeId: `PRRC_${posted.length + 1}`,
          path: comment.path,
          line: comment.line,
          body: comment.body,
          createdAt: options.now(),
        });
      }
      return {
        ok: true,
        value: {
          databaseId: reviewId,
          nodeId: `PRR_${created.length}`,
          url: `${url}#pullrequestreview-${reviewId}`,
          state: input.draft ? "PENDING" : "COMMENTED",
        },
      };
    },
    // 渡されたレビューの行のコメントだけを、書いた順に読み戻す。作っていないレビューは、引けない(null)。
    readReviewComments: async (_repository, _number, reviewId) => ({
      ok: true,
      value:
        reviewId > 70 && reviewId <= 70 + created.length
          ? posted
              .filter((comment) => comment.reviewId === reviewId)
              .map((comment): ReadBackComment => ({
                nodeId: comment.nodeId,
                path: comment.path,
                body: comment.body,
              }))
          : null,
    }),
    setStatus: async () => ({ ok: true, value: null }),
  };

  const pullRequests: Pick<
    GithubReviewPullRequests,
    "readHeadChecks" | "readJobLog"
  > & {
    readPullRequest: () => Promise<{
      ok: true;
      value: PullRequestSnapshot;
    }>;
  } = {
    // 見本の PR には、チェックがない。
    readHeadChecks: async () => ({ ok: true, value: null }),
    readJobLog: async () => ({ ok: true, value: null }),
    readPullRequest: async () => ({
      ok: true,
      value: {
        viewerId: "U_me",
        viewerLogin: ME.login,
        id: options.pullRequestId,
        state: "open",
        authorId: options.authorId,
        isCrossRepository: false,
        headSha: options.head(),
        baseRefName: "main",
        repositoryId: "R_1",
        repositoryName: options.repository,
        bodyEditedByOther: false,
        titleEditedByOther: false,
        labels: ["afk-agent"],
        events: [
          {
            kind: "labeled",
            label: "afk-agent",
            at: options.labeledAt,
            actor: { kind: "user", id: "U_me" },
            labelUpdatedAt: options.labeledAt,
          },
        ],
      },
    }),
  };

  // 行のコメントは、書いたレビューの行のコメントの ID の、1つのスレッドを持つ。
  const metaOf = (comment: PostedComment): GithubCommentMeta => ({
    kind: "review_comment",
    id: comment.nodeId,
    databaseId: Number(comment.nodeId.replace(/\D/g, "")),
    createdAt: comment.createdAt,
    updatedAt: comment.createdAt,
    lastEditedAt: null,
    author: { kind: "user", id: "U_me" },
    editor: null,
    state: "SUBMITTED",
    isMinimized: false,
    createdViaEmail: false,
    thread: {
      id: threadOf(comment.nodeId),
      rootId: comment.nodeId,
      resolved: resolved.includes(threadOf(comment.nodeId)),
      authors: [
        { kind: "user", id: "U_me" },
        ...humanReplies
          .filter((reply) => reply.rootId === comment.nodeId)
          .map((reply) => ({ kind: "user" as const, id: reply.author.id })),
      ],
    },
  });

  const comments: Pick<
    GithubComments,
    "readPullRequest" | "readPullRequestHead" | "readContents"
  > = {
    readPullRequest: async () => ({
      ok: true,
      value: {
        viewerId: "U_me",
        pullRequest: {
          id: options.pullRequestId,
          author: { kind: "user", id: options.authorId },
          headSha: options.head(),
          state: "OPEN",
        },
        comments: posted.map(metaOf),
        truncated: false,
      },
    }),
    readPullRequestHead: async () => ({
      ok: true,
      value: {
        id: options.pullRequestId,
        state: "OPEN",
        headSha: options.head(),
      },
    }),
    readContents: async (requested) => ({
      ok: true,
      value: {
        refused: new Set<string>(),
        contents: requested.flatMap((wanted): GithubCommentContent[] => {
          const reply = humanReplies.find(
            (candidate) => candidate.id === wanted.id,
          );
          if (reply === undefined) return [];
          return [
            {
              kind: "review_comment",
              id: reply.id,
              updatedAt: reply.createdAt,
              editor: null,
              isMinimized: false,
              body: reply.body,
              path: null,
              line: null,
              originalLine: null,
              startLine: null,
              diffHunk: null,
              commitOid: null,
              outdated: false,
            },
          ];
        }),
      },
    }),
  };

  const replyScan: GithubReviewReplies = {
    readReplies: async () => {
      const scan: ReplyScan = {
        viewerId: "U_me",
        pullRequest: {
          id: options.pullRequestId,
          state: "OPEN",
          authorId: options.authorId,
        },
        replies: humanReplies.map((reply): ReplyMeta => {
          const root = posted.find(
            (comment) => comment.nodeId === reply.rootId,
          );
          return {
            id: reply.id,
            rootId: reply.rootId,
            rootCreatedAt: root?.createdAt ?? options.now(),
            resolved: resolved.includes(threadOf(reply.rootId)),
            createdAt: reply.createdAt,
            updatedAt: reply.createdAt,
            lastEditedAt: null,
            author: {
              kind: "user",
              id: reply.author.id,
              login: reply.author.login,
            },
            editorId: null,
            state: "SUBMITTED",
            isMinimized: false,
            createdViaEmail: false,
            authorAssociation: "COLLABORATOR",
          };
        }),
        truncated: false,
      };
      return { ok: true, value: scan };
    },
    readRole: async () => ({ ok: true, value: "write" }),
  };

  const writer: GithubReplies = {
    replyToThread: async ({ threadId, body }) => {
      threadReplies.push({ threadId, body });
      return {
        ok: true,
        comment: {
          nodeId: `REPLY_${threadReplies.length}`,
          url: `${url}#discussion_r${threadReplies.length}`,
        },
      };
    },
    hideReview: async ({ reviewId }) => {
      hiddenReviews.push(reviewId);
      return { ok: true };
    },
    resolveThread: async ({ threadId }) => {
      resolved.push(threadId);
      return { ok: true };
    },
    commentOnPullRequest: async ({ body }) => {
      conversation.push(body);
      return {
        ok: true,
        comment: {
          nodeId: `CONVERSATION_${conversation.length}`,
          url: `${url}#issuecomment-${conversation.length}`,
        },
      };
    },
  };

  return {
    reviews,
    pullRequests,
    comments,
    replyScan,
    writer,
    created,
    posted,
    threadReplies,
    conversation,
    /** 隠したレビューの ID。隠した順。 */
    hiddenReviews,
    resolved,
    eyes,
    /** 書き込める人が、行のコメントのスレッドに返信する。 */
    addHumanReply(reply: HumanReply) {
      humanReplies.push(reply);
    },
    reactions: {
      addEyes: async ({ subjectId }: { subjectId: string }) => {
        eyes.push(subjectId);
        return { ok: true as const };
      },
    },
  };
}
