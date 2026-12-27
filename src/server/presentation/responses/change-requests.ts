import {
  type ChangeRequestEntry,
  entryLocation,
  findingLocation,
} from "@/server/domain/change-request";
import type { FindingFixStatus } from "@/server/domain/finding-fix-status";
import type { ReplyPost, ThreadResolve } from "@/server/domain/github-reply";
import { MAX_POST_ATTEMPTS } from "@/server/domain/post-attempt";

/**
 * GitHub への返信の投稿の記録1件を、応答の形にする。
 *
 * 画面と CLI が、返信の下の1行にする。MCP の入口には、出さない。
 * `retry` は、確かに断られた投稿を、これから試し直すか。回数の上限に達していれば、偽。
 *
 * @param post 投稿の記録。なければ undefined。
 * @param resolve 返信したスレッドを解決した結果。解決を試していなければ undefined。
 * @returns 応答の形。`post` がなければ null。`thread` は、`resolve` がなければ null で、`retry` の決め方は同じである。
 */
export function toPostResponse(
  post: ReplyPost | undefined,
  resolve?: ThreadResolve,
) {
  return post === undefined
    ? null
    : {
        state: post.state,
        reason: post.reason,
        url: post.url,
        retry: post.attempts < MAX_POST_ATTEMPTS,
        thread:
          resolve === undefined
            ? null
            : {
                state: resolve.state,
                reason: resolve.reason,
                retry: resolve.attempts < MAX_POST_ATTEMPTS,
              },
      };
}

/**
 * 修正依頼の中身1件を、応答の形にする。
 *
 * 画面と CLI が、種別と文と、修正の実行の答えと、その答えの GitHub への投稿の状態を出す。
 * 答えは、エージェントの出力なので、画面と CLI は平文で出す。MCP の入口には、出さない。
 *
 * @param entry 修正依頼の中身。
 * @param post 答えの GitHub への投稿の記録。依頼を始めていなければ undefined。
 * @param resolve 答えたスレッドを解決した結果。解決を試していなければ undefined。
 * @param findingStatus 指摘の、依頼を始めた実行での直し方の状態。依頼を始めていないか、状態を言えなければ undefined。
 * @returns 応答の形。
 */
export function toEntryResponse(
  entry: ChangeRequestEntry,
  post: ReplyPost | undefined,
  resolve: ThreadResolve | undefined,
  findingStatus: FindingFixStatus | undefined,
) {
  return {
    id: entry.id,
    kind: entry.kind,
    body: entry.body,
    // GitHub のコメントの出どころ。画面と CLI が、出どころの印に使う。`location` は `ファイル:行` で、ファイルを持たない種別は null になる。
    github:
      entry.github === null
        ? null
        : {
            location: entryLocation(entry.github) ?? null,
            outdated: entry.github.outdated,
          },
    // レビューの指摘の出どころ。画面と CLI が、出どころの印と、場所と、印と題に使う。`location` は `ファイル:行` で、PR 全体への指摘は null になる。`status` は、依頼を始めた実行が、その指摘をどうしたかで、画面が使う。指摘でない種別は null。
    finding:
      entry.finding == null
        ? null
        : {
            location: findingLocation(entry.finding) ?? null,
            label: entry.finding.label,
            title: entry.finding.title,
            status: findingStatus ?? null,
          },
    reply:
      entry.reply === null
        ? null
        : {
            kind: entry.reply.kind,
            body: entry.reply.body,
            repliedAt: entry.reply.repliedAt.toISOString(),
            post: toPostResponse(post, resolve),
          },
  };
}
