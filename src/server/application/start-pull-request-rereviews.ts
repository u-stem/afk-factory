import {
  addEyesReactions,
  newReactionRound,
  type ReactionRound,
} from "@/server/application/add-eyes-reactions";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GithubComments } from "@/server/application/ports/github-comments";
import type { GithubReactions } from "@/server/application/ports/github-reactions";
import type { GithubReviewReplies } from "@/server/application/ports/github-review-replies";
import type { ReviewPostStore } from "@/server/application/ports/review-post-store";
import type {
  ReplyDecision,
  ReplyTarget,
  ReviewReplyStore,
} from "@/server/application/ports/review-reply-store";
import { createRefusedReads } from "@/server/application/refused-reads";
import type { GithubCommentContent } from "@/server/domain/github-comment";
import { REREVIEW_LIMIT } from "@/server/domain/pull-request-review";
import {
  hasWriteAccess,
  isReplyBurstOver,
  isReplyCandidate,
  judgeReplyContent,
  judgeReplyMeta,
  type ReplyIgnoreReason,
  type ReplyMeta,
  REREVIEW_REPLIES_MAX,
} from "@/server/domain/review-reply";

export type StartPullRequestRereviews = () => Promise<void>;

// 数える候補になった返信と、書いたのが、ログインしているユーザーか。
type Survivor = {
  readonly meta: ReplyMeta;
  readonly authorIsViewer: boolean;
};

// ユーザーが書いた返信の、書いた人のユーザーの ID とログイン名。ユーザーでなければ null。
function authorOf(
  meta: ReplyMeta,
): { readonly id: string; readonly login: string } | null {
  return meta.author.kind === "user"
    ? { id: meta.author.id, login: meta.author.login }
    : null;
}

function ignored(
  meta: ReplyMeta,
  authorIsViewer: boolean,
  reason: ReplyIgnoreReason,
): ReplyDecision {
  return {
    id: meta.id,
    reviewCommentId: meta.rootId,
    createdAt: meta.createdAt,
    authorIsViewer,
    authorLogin: authorOf(meta)?.login ?? null,
    outcome: { kind: "ignored", reason },
  };
}

// 本文を読んだ返信を、数えるかを決める。`content` がないのは、本文を読む前に消えた返信である。断られた返信は、渡さない。
function decideContent(
  { meta, authorIsViewer }: Survivor,
  content: GithubCommentContent | undefined,
): ReplyDecision {
  const author = authorOf(meta);
  if (content === undefined || author === null) {
    return ignored(meta, authorIsViewer, "gone");
  }
  const verdict = judgeReplyContent(
    {
      body: content.body,
      isMinimized: content.isMinimized,
      editorId:
        content.editor === null
          ? null
          : content.editor.kind === "user"
            ? content.editor.id
            : "",
    },
    { id: author.id, isViewer: authorIsViewer },
  );
  if (verdict.verdict === "ignored") {
    return ignored(meta, authorIsViewer, verdict.reason);
  }
  return {
    id: meta.id,
    reviewCommentId: meta.rootId,
    createdAt: meta.createdAt,
    authorIsViewer,
    authorLogin: author.login,
    outcome: {
      kind: "counted",
      body: verdict.body,
      path: content.path,
      line: content.line,
    },
  };
}

/**
 * ファクトリーの指摘への返信を受けて、レビューの項目を、もう一度レビューにするユースケースを作る。
 *
 * 結果が出て確認待ちの項目のうち、直近のレビューの投稿が「送った」状態のもの(`ReviewReplyStore.listTargets`)を、1つずつ扱う。
 * 「PR のレビュー」か「レビューの投稿」が切れていれば、GitHub に問い合わせずに終える。何も書いていないか、機能が切れているため。
 * 1つの項目の流れは、次のとおりである。
 * 1. 自動の再レビューの上限(`REREVIEW_LIMIT`)に達していれば、何も読まない。ラベルを付け直すと、数え直す
 * 2. PR の、レビューのスレッドの返信の印を読む(`GithubReviewReplies.readReplies`)。本文は読まない。PR が開いていなければ、何もしない
 *    上限で読み切れなかったとき(`truncated`)は、それをログに残す。同じ文のログは、続けては出さない
 * 3. 返信のうち、まだ見ていない候補(`isReplyCandidate`)を、古い順に印で決める(`judgeReplyMeta`)
 *    ファクトリーが書いた返信(受け取り記録の `factory_posted`)は、書いた人によらず、候補にしない(`ReviewReplyStore.findFactoryPosted`)
 *    数えない返信は、理由を付けて記録する。書いたのが、PR を書いた人でもログインしているユーザーでもない返信は、書き込みの権限を GitHub で確かめる(`readRole`)
 *    権限を読めなかったとき(ネットワーク、回数の上限)は、記録せず、次の回にもう一度決める。権限の答えがないときは、数えない
 * 4. 数える候補のうち、一番新しい更新から、静かな時間(`INTAKE_QUIET_PERIOD_MS`)が過ぎていなければ、待つ。続けて書かれた返信が、1回の再レビューになる
 * 5. 数える候補を、古い順に上限(`REREVIEW_REPLIES_MAX`)まで取り、本文を読んで、もう一度決める(`judgeReplyContent`)。上限を超えた返信は、見たものとして記録する
 *    GitHub に断られた返信は、記録せず、次の回から、ほかの返信の後ろに回して読み直す(`createRefusedReads`)。ほかの返信は、いつもどおり決める
 *    断られた返信があった回と、本文を読めなかった回は、上限を超えた返信も記録せず、次の回に決め直す
 * 6. 決めたことを書き、数えた返信が1つでもあれば、同じトランザクションで項目を着手待ちに戻す(`ReviewReplyStore.record`)。履歴の理由は `rereview`
 * 数えた返信を、再レビューの準備が、実行の記録に結ぶ。同意した先頭のコミットは、書き換えない。
 * 再レビューを始めたときは、数えた返信に、目(`EYES`)のリアクションをつける(`addEyesReactions`)。再レビューの記録を書いた後に、1回だけ試す。つけられなくても、再レビューは止めない。
 * GitHub に書くのは、このリアクションだけである。
 * ログには、固定の文と、PR の場所だけを書く。返信の本文と書いた人は書かない。
 * 1つの項目の例外は、`onError` に渡し、次の項目に進む。回数の上限に当たったときは、残りの項目も、この回は読まない。
 *
 * @param deps 設定、返信の記録の保存先、レビューの投稿の保存先(ファクトリーが書いた ID を読む)、返信と権限を読む ports、本文を読む ports、リアクションをつける ports、時刻の ports、再レビューを始めた後に着手の確かめを促す関数、記録の出し先。
 *   `pause` は、続けてリアクションをつける2つの間の待ち(ミリ秒を渡す)。テストは、眠らずに長さだけを控える。
 * @returns 1回分を流す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createStartPullRequestRereviews(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly store: ReviewReplyStore;
  readonly reviewPosts: Pick<ReviewPostStore, "factoryNodeIds">;
  readonly github: GithubReviewReplies;
  readonly comments: Pick<GithubComments, "readContents">;
  /** 数えた返信に、目のリアクションをつける。 */
  readonly reactions: GithubReactions;
  readonly clock: Clock;
  /** 続けてリアクションをつける2つの間の待ち。ミリ秒を渡す。 */
  readonly pause: (ms: number) => Promise<void>;
  /** 再レビューを始めた後に呼ぶ。着手の確かめを、次の間隔を待たずに始めるため。 */
  readonly onMayStart: () => void;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): StartPullRequestRereviews {
  // 返信を読むのは、レビューも投稿も入っているときだけ。投稿が切れていれば、PR には何も書いていない。
  const enabled = () => {
    const settings = deps.settings.get();
    return settings.pullRequestReview && settings.pullRequestReviewPosting;
  };
  // 毎回の回で同じ文になる記録は、前の回と同じ間は、出さない。メモリだけに持つ。
  const lastNoted = new Map<string, string>();
  const refusedReads = createRefusedReads();
  const note = (key: string, message: string) => {
    if (lastNoted.get(key) === message) return;
    lastNoted.set(key, message);
    deps.log(message);
  };
  const forget = (key: string) => {
    lastNoted.delete(key);
  };

  // 1つの項目を扱う。回数の上限に当たったか、設定が切れたら `stop` を返し、残りの項目を読まない。
  async function scan(
    target: ReplyTarget,
    roles: Map<string, "write" | "other" | "unreadable">,
    reactions: ReactionRound,
  ): Promise<{ readonly stop: boolean }> {
    const where = `${target.repository}#${target.number}`;
    const limitKey = `limit|${target.pullRequestId}`;
    if (target.streak >= REREVIEW_LIMIT) {
      note(
        limitKey,
        `Did not read the replies of the pull request ${where}: ${REREVIEW_LIMIT} automatic re-reviews were done in a row`,
      );
      return { stop: false };
    }
    forget(limitKey);
    const readKey = `read|${target.pullRequestId}`;
    const answer = await deps.github.readReplies(
      target.repository,
      target.number,
    );
    if (!answer.ok) {
      note(
        readKey,
        `Could not read the replies of the pull request ${where} (${answer.failure})`,
      );
      return { stop: answer.failure === "gh_rate_limited" };
    }
    forget(readKey);
    // 待つ間に、設定が切れたかもしれない。
    if (!enabled()) return { stop: true };
    const read = answer.value;
    if (read === null || read.pullRequest.id !== target.pullRequestId) {
      return { stop: false };
    }
    if (read.pullRequest.state !== "OPEN") return { stop: false };
    // 上限で読み切れなかった返信は、次の回にも読み切れない。見落としうることを、1回だけ伝える。
    const truncatedKey = `truncated|${target.pullRequestId}`;
    if (read.truncated) {
      note(
        truncatedKey,
        `Read only a part of the replies of the pull request ${where}: there are more than the limit of the read`,
      );
    } else {
      forget(truncatedKey);
    }
    const seen = deps.store.findSeen(read.replies.map((reply) => reply.id));
    // ファクトリーが書いたものは、レビューと行のコメントの ID と、返信の ID の、どちらでも見分ける。
    // 返信の印だけでは、書いたアカウントが替わった後の返信を、人の返信と見分けられない。
    const factoryIds = new Set([
      ...deps.reviewPosts.factoryNodeIds(target.pullRequestId),
      ...deps.store.findFactoryPosted(read.replies.map((reply) => reply.id)),
    ]);
    // ファクトリーが解決したスレッドが、開き直されていれば、ファクトリーが解決した印を外す。
    // 開き直した人が、あとで解決し直したスレッドの返信は、人が解決したものとして、数えないため。
    // 開き直したことは、返信のあるスレッドでだけ、読める。
    const reopened = new Set(
      read.replies
        .filter(
          (meta) => !meta.resolved && target.factoryResolved.has(meta.rootId),
        )
        .map((meta) => meta.rootId),
    );
    if (reopened.size > 0) deps.store.forgetFactoryResolved([...reopened]);
    const candidates = read.replies
      .filter((meta) =>
        isReplyCandidate(meta, {
          rootIds: target.rootIds,
          factoryIds,
          seen,
          factoryResolved: new Set(
            [...target.factoryResolved].filter((id) => !reopened.has(id)),
          ),
        }),
      )
      .toSorted(
        (left, right) =>
          left.createdAt.getTime() - right.createdAt.getTime() ||
          Number(left.id > right.id) - Number(left.id < right.id),
      );
    if (candidates.length === 0) return { stop: false };

    const decisions: ReplyDecision[] = [];
    const survivors: Survivor[] = [];
    let undecided = false;
    let stop = false;
    for (const meta of candidates) {
      const verdict = judgeReplyMeta(
        meta,
        read.viewerId,
        read.pullRequest.authorId,
      );
      if (verdict.verdict === "ignored") {
        decisions.push(ignored(meta, false, verdict.reason));
        continue;
      }
      if (verdict.verdict === "trusted") {
        survivors.push({ meta, authorIsViewer: verdict.authorIsViewer });
        continue;
      }
      const roleKey = `${target.repository}|${verdict.login.toLowerCase()}`;
      let role = roles.get(roleKey);
      if (role === undefined && !stop) {
        const asked = await deps.github.readRole(
          target.repository,
          verdict.login,
        );
        if (asked.ok) {
          role =
            asked.value === null
              ? "unreadable"
              : hasWriteAccess(asked.value)
                ? "write"
                : "other";
          roles.set(roleKey, role);
        } else {
          stop = asked.failure === "gh_rate_limited";
        }
      }
      if (role === undefined) {
        // 権限を読めなかった返信は、記録せず、次の回に決め直す。
        undecided = true;
      } else if (role === "write") {
        survivors.push({ meta, authorIsViewer: false });
      } else {
        decisions.push(
          ignored(
            meta,
            false,
            role === "unreadable" ? "permission_unreadable" : "no_write_access",
          ),
        );
      }
    }
    // 待つ間に、設定が切れたかもしれない。
    if (!enabled()) return { stop: true };
    const write = (start: boolean) =>
      deps.store.record({
        pullRequestId: target.pullRequestId,
        workItemId: target.workItemId,
        decisions,
        start,
        at: deps.clock.now(),
      });
    // 続けて書かれている途中か、権限を決められない返信があれば、数える返信は、次の回に回す。数えないと決めた返信だけを書く。
    const waiting =
      undecided ||
      !isReplyBurstOver(
        survivors.map((survivor) => survivor.meta),
        deps.clock.now(),
      );
    if (survivors.length === 0 || waiting) {
      if (decisions.length > 0) write(false);
      return { stop };
    }
    const picked = refusedReads.pick(
      survivors.map(({ meta }) => meta.id),
      REREVIEW_REPLIES_MAX,
    );
    const counting = survivors.filter(({ meta }) => picked.has(meta.id));
    const contents = await deps.comments.readContents(
      counting.map((survivor) => ({
        kind: "review_comment",
        id: survivor.meta.id,
      })),
    );
    const textKey = `text|${target.pullRequestId}`;
    if (!contents.ok) {
      note(
        textKey,
        `Could not read the text of the replies of the pull request ${where} (${contents.failure})`,
      );
      if (decisions.length > 0) write(false);
      return { stop: contents.failure === "gh_rate_limited" };
    }
    if (!enabled()) return { stop: true };
    const { refused } = contents.value;
    refusedReads.record(picked, refused);
    const byId = new Map(
      contents.value.contents.map((content) => [content.id, content]),
    );
    // 断られた返信は、消えた返信と違い、今もあるかもしれない。記録すると二度と読まないので、記録せず、次の回に読み直す。
    const settled = counting
      .filter(({ meta }) => !refused.has(meta.id))
      .map((survivor) => decideContent(survivor, byId.get(survivor.meta.id)));
    if (refused.size > 0) {
      note(
        textKey,
        `GitHub refused to show the text of ${refused.size} reply(ies) of the pull request ${where}`,
      );
    } else {
      forget(textKey);
    }
    decisions.push(...settled);
    // 上限を超えた返信は、断られたものが枠を使わなかった回にだけ、見たものとして記録する。
    // 断られたものが枠を使った回に記録すると、枠に入れたはずの返信まで、二度と読まれない。前に断られて後ろに回した返信も、記録しない。
    if (refused.size === 0) {
      decisions.push(
        ...survivors
          .filter(({ meta }) => !picked.has(meta.id))
          .filter(({ meta }) => !refusedReads.has(meta.id))
          .map(({ meta, authorIsViewer }) =>
            ignored(meta, authorIsViewer, "over_limit"),
          ),
      );
    }
    if (decisions.length === 0) return { stop };
    const countedIds = settled
      .filter((decision) => decision.outcome.kind === "counted")
      .map((decision) => decision.id);
    const outcome = write(countedIds.length > 0);
    if (outcome === "started") {
      deps.log(
        `Started a re-review of the pull request ${where}: ${countedIds.length} reply(ies) to the findings`,
      );
      deps.onMayStart();
      // 再レビューを始めた後に、数えた返信へ、受け取ったことを伝える。
      const reacted = await addEyesReactions(
        reactions,
        deps,
        countedIds,
        where,
      );
      return { stop: stop || reacted === "backoff" };
    }
    if (outcome === "item_moved") {
      note(
        `moved|${target.pullRequestId}`,
        `Did not start a re-review of the pull request ${where}: its review item is no longer waiting for a reader`,
      );
    }
    return { stop };
  }

  return async () => {
    if (!enabled()) return;
    // 権限の答えは、1回の回の間だけ覚える。同じ人の返信が複数あっても、1回しか尋ねないため。
    const roles = new Map<string, "write" | "other" | "unreadable">();
    // リアクションの数と間は、PR をまたいで、この回ぜんたいで数える。
    const reactions = newReactionRound();
    for (const target of deps.store.listTargets()) {
      try {
        const result = await scan(target, roles, reactions);
        if (result.stop) break;
      } catch (error) {
        deps.onError(error);
      }
    }
  };
}
