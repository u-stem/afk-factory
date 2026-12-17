import {
  type GithubCommentMeta,
  INTAKE_QUIET_PERIOD_MS,
  isFactoryPost,
} from "@/server/domain/github-comment";
import { isOneOf } from "@/server/domain/is-one-of";
import {
  stripHiddenHtml,
  stripInvisibleCharacters,
  truncateText,
} from "@/server/domain/untrusted-text";

/** 1回の再レビューに数える返信の数の上限。古いほうから数え、残りは数えない(`over_limit`)。 */
export const REREVIEW_REPLIES_MAX = 20;

/** 保存する返信の本文の長さの上限(コードポイントの数)。エージェントに渡す前に、この長さに切る。 */
export const REPLY_BODY_MAX = 4000;

/** GitHub のログイン名の形。REST のパスに入れる前に、この形だけを通す。 */
export const LOGIN_SHAPE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/;

/**
 * 返信を、再レビューのきっかけにしなかった理由。`pull_request_review_replies.reason` に、この値で書く。
 *
 * - `minimized`: 折りたたまれている
 * - `email`: メールから作られた
 * - `not_user`: 書いたのが、GitHub のユーザーではない(Bot、消えたユーザーなど)
 * - `edited_by_other`: 書いた本人以外が編集した。編集の時刻があるのに、編集した人が分からないときも含む
 * - `no_write_access`: 書いたのが、PR を書いた人でもログインしているユーザーでもなく、書き込みの権限もない
 * - `unverifiable`: 書き込みの権限を、確かめられない(ログイン名の形が違う)
 * - `permission_unreadable`: 書き込みの権限を、GitHub が答えなかった(読む権限がない、など)
 * - `auto_reply`: ログインしているユーザーが書いた返信で、本文が、ファクトリーの投稿の印で始まる(`isFactoryPost`)
 * - `empty`: 本文が空
 * - `gone`: 本文を読もうとしたときに、コメントが消えていた
 * - `over_limit`: 1回の再レビューに数える上限(`REREVIEW_REPLIES_MAX`)を超えた
 */
export type ReplyIgnoreReason =
  | "minimized"
  | "email"
  | "not_user"
  | "edited_by_other"
  | "no_write_access"
  | "unverifiable"
  | "permission_unreadable"
  | "auto_reply"
  | "empty"
  | "gone"
  | "over_limit";

const REPLY_IGNORE_REASONS: readonly ReplyIgnoreReason[] = [
  "minimized",
  "email",
  "not_user",
  "edited_by_other",
  "no_write_access",
  "unverifiable",
  "permission_unreadable",
  "auto_reply",
  "empty",
  "gone",
  "over_limit",
];

/**
 * 値が `ReplyIgnoreReason` かを答える。DB の理由の列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isReplyIgnoreReason(value: string): value is ReplyIgnoreReason {
  return isOneOf(REPLY_IGNORE_REASONS, value);
}

/** 返信を書いた人。GitHub のユーザー以外(Bot、消えたユーザーなど)は `other` である。 */
export type ReplyAuthor =
  | {
      readonly kind: "user";
      /** ユーザーの ID(GraphQL のノードの ID)。 */
      readonly id: string;
      /** GitHub のログイン名。書き込みの権限を読むときと、エージェントに渡す、書いた人の名前に使う。 */
      readonly login: string;
    }
  | { readonly kind: "other" };

/**
 * 返信を読む前に、GitHub から読んだ、返信の印。本文は含まない。
 *
 * 数えるかどうかは、まずこの値だけで決める。他人の文を、読む前に断るため。
 */
export type ReplyMeta = {
  /** 返信の ID(GraphQL のノードの ID)。 */
  readonly id: string;
  /** 返信があるスレッドの、最初のコメントの ID。ファクトリーの指摘かを見分けるために使う。 */
  readonly rootId: string;
  /** スレッドの最初のコメントを書いた時刻。 */
  readonly rootCreatedAt: Date;
  /** 返信があるスレッドが、解決済みか。 */
  readonly resolved: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  /** 最後に編集した時刻。編集されていなければ null。 */
  readonly lastEditedAt: Date | null;
  readonly author: ReplyAuthor;
  /** 最後に編集した人のユーザーの ID。編集されていなければ null。ユーザーでない人が編集したときは、空の文字列。 */
  readonly editorId: string | null;
  /** レビューのコメントの状態。送ったレビューのコメントだけが `SUBMITTED`。 */
  readonly state: string;
  readonly isMinimized: boolean;
  readonly createdViaEmail: boolean;
  /** GitHub が付ける、リポジトリとの関係(`OWNER`、`MEMBER`、`COLLABORATOR`、`CONTRIBUTOR`、`NONE` など)。 */
  readonly authorAssociation: string;
};

// 関係が、書き込みの権限を持ちうる人を指すか。これで絞ってから、権限を GitHub に尋ねる。
const WRITE_ASSOCIATIONS: ReadonlySet<string> = new Set([
  "OWNER",
  "MEMBER",
  "COLLABORATOR",
]);

/** `judgeReplyMeta` の答え。 */
export type ReplyMetaVerdict =
  | { readonly verdict: "ignored"; readonly reason: ReplyIgnoreReason }
  | { readonly verdict: "trusted"; readonly authorIsViewer: boolean }
  | { readonly verdict: "check_access"; readonly login: string };

/**
 * 返信を、本文を読まずに、印だけで、数えてよいかを決める。
 *
 * 次の順に確かめる。
 * 1. 折りたたまれていない
 * 2. メールから作られていない
 * 3. 書いたのが、GitHub のユーザーである
 * 4. 書いた本人以外が、編集していない。編集の時刻があるのに、編集した人が分からないときも、数えない
 * 5. 書いたのが、ログインしているユーザーである。ユーザーの ID で見分ける。ログイン名では見分けない
 * 6. 書いたのが、PR を書いた人である。ユーザーの ID で見分ける
 * 7. 書いた人の、リポジトリとの関係が、持ち主、組織の一員、共同作業者のどれかである(`authorAssociation`)。それ以外は、権限を尋ねずに数えない
 * 8. ログイン名の形が正しい。権限を尋ねる、REST のパスに入れるため
 * 関係の確かめを通った人は、書き込みの権限を、GitHub に尋ねて確かめる(`check_access`)。権限の答えは、呼ぶ側が `hasWriteAccess` で判断する。
 *
 * @param meta 返信の印。
 * @param viewerId ログインしているユーザーの ID。
 * @param pullRequestAuthorId PR を書いた人のユーザーの ID。ユーザーでなければ null。
 */
export function judgeReplyMeta(
  meta: ReplyMeta,
  viewerId: string,
  pullRequestAuthorId: string | null,
): ReplyMetaVerdict {
  const ignored = (reason: ReplyIgnoreReason): ReplyMetaVerdict => ({
    verdict: "ignored",
    reason,
  });
  if (meta.isMinimized) return ignored("minimized");
  if (meta.createdViaEmail) return ignored("email");
  if (meta.author.kind !== "user") return ignored("not_user");
  const { id, login } = meta.author;
  // 編集した人が分からないのは、編集されたのに、本人でないと言えない状態である。
  if (
    meta.editorId === null ? meta.lastEditedAt !== null : meta.editorId !== id
  ) {
    return ignored("edited_by_other");
  }
  if (id === viewerId) return { verdict: "trusted", authorIsViewer: true };
  if (id === pullRequestAuthorId) {
    return { verdict: "trusted", authorIsViewer: false };
  }
  if (!WRITE_ASSOCIATIONS.has(meta.authorAssociation)) {
    return ignored("no_write_access");
  }
  return LOGIN_SHAPE.test(login)
    ? { verdict: "check_access", login }
    : ignored("unverifiable");
}

/**
 * リポジトリでの役割が、書き込みの権限を持つかを答える。
 *
 * 持つのは、`admin`、`maintain`、`write` である。`triage`、`read`、`none` と、知らない役割は、持たない。
 *
 * @param role GitHub が答えた、リポジトリでの役割。
 */
export function hasWriteAccess(role: string): boolean {
  return role === "admin" || role === "maintain" || role === "write";
}

/** `judgeReplyContent` の答え。 */
export type ReplyContentVerdict =
  | { readonly verdict: "ignored"; readonly reason: ReplyIgnoreReason }
  | { readonly verdict: "counted"; readonly body: string };

/**
 * 返信の本文を読んだ答えで、数えてよいかを、もう一度決める。
 *
 * 印を読んでから本文を読むまでの間に、折りたたまれたか、ほかの人が編集した返信を、数えないため。
 * 本文が空か、ファクトリーの投稿(`isFactoryPost`)も、数えない。ほかの人が、印で始めた返信は、ファクトリーの投稿としない。
 * 数える本文は、見えない文字と、描画されない HTML を除き、決まった長さ(`REPLY_BODY_MAX`)に切る。
 *
 * @param content 本文を読んだ答え。`editorId` は最後に編集した人のユーザーの ID で、編集されていなければ null。
 * @param author 返信を書いた人。`id` はユーザーの ID。`isViewer` は、ログインしているユーザーか。
 */
export function judgeReplyContent(
  content: {
    readonly body: string;
    readonly isMinimized: boolean;
    readonly editorId: string | null;
  },
  author: { readonly id: string; readonly isViewer: boolean },
): ReplyContentVerdict {
  if (content.isMinimized) return { verdict: "ignored", reason: "minimized" };
  if (content.editorId !== null && content.editorId !== author.id) {
    return { verdict: "ignored", reason: "edited_by_other" };
  }
  const trimmed = content.body.trim();
  if (trimmed === "") return { verdict: "ignored", reason: "empty" };
  if (isFactoryPost({ authorIsViewer: author.isViewer, body: trimmed })) {
    return { verdict: "ignored", reason: "auto_reply" };
  }
  const visible = stripHiddenHtml(
    stripInvisibleCharacters(trimmed),
  ).text.trim();
  if (visible === "") return { verdict: "ignored", reason: "empty" };
  return {
    verdict: "counted",
    body: truncateText(visible, REPLY_BODY_MAX, "start").text,
  };
}

/**
 * 候補の中で一番新しい更新から、静かな時間が過ぎたかを答える。
 *
 * 続けて書いている途中を、分けて数えないため。1つの返信の連なりが、1回の再レビューになる。候補がなければ、真である。
 *
 * @param candidates 候補の印。
 * @param now 今の時刻。
 */
export function isReplyBurstOver(
  candidates: readonly Pick<ReplyMeta, "updatedAt">[],
  now: Date,
): boolean {
  return candidates.every(
    (candidate) =>
      now.getTime() - candidate.updatedAt.getTime() >= INTAKE_QUIET_PERIOD_MS,
  );
}

/**
 * スレッドのコメントが、人が書いた、数えうる返信かを、印だけで答える。
 *
 * 次をすべて満たすものである。
 * - 送ったレビューのコメントである
 * - 書いたのが、GitHub のユーザーである(Bot や、消えたユーザーは、数えない)
 * - 折りたたまれていない
 * - メールから作られていない
 * - 書いた本人以外が、編集していない
 * 返信を数える決まり(`judgeReplyMeta`)の、書き込みの権限を除いた前半と同じ印である。
 * ファクトリーが書いた返信は、書いた人では見分けられないので、含む。呼ぶ側が、記録の ID で除く。
 *
 * @param comment スレッドの中のコメントの印。
 */
export function isHumanReply(comment: GithubCommentMeta): boolean {
  const { author, editor } = comment;
  return (
    comment.state === "SUBMITTED" &&
    author.kind === "user" &&
    !comment.isMinimized &&
    !comment.createdViaEmail &&
    (editor === null || (editor.kind === "user" && editor.id === author.id))
  );
}

/**
 * ファクトリーの指摘の下にあって、まだ見ていない、数える候補の返信かを答える。
 *
 * 次をすべて満たすものを候補にする。
 * - スレッドの最初のコメントが、ファクトリーがこの PR に書いた、行のコメントである(`rootIds`)
 * - 返信そのものが、ファクトリーが書いた行のコメントではない
 * - 送ったレビューのコメントである(下書きは、本人にしか見えない)
 * - スレッドが、解決済みでない。ただし、ファクトリーが解決したスレッド(`factoryResolved`)は、解決済みでも、候補にする
 * - スレッドの最初のコメントより後に書かれた
 *
 * ファクトリーは、再レビューが片づいたと判断した指摘のスレッドを、解決する。
 * その返信のうち、再レビューが読んでいないものを、埋もれさせないため、ファクトリーが解決したスレッドの返信は、解決の時刻によらず、まだ見ていなければ数える。
 * 再レビューが読んだ返信は、見た返信(`seen`)に入っているので、二重には数えない。
 * 人が解決したスレッドは、今までどおり、返信を数えない。
 *
 * 見た返信(`seen`)は、候補にしない。1つの返信が、2回、再レビューを始めないため。
 *
 * @param meta 返信の印。
 * @param scope `rootIds` はこの PR にファクトリーが書いた行のコメントの ID(どの投稿のものも含む)。`factoryIds` はこの PR にファクトリーが書いたレビューと行のコメントの ID。`seen` は見た返信の ID。`factoryResolved` は、ファクトリーが解決したスレッドの、最初のコメントの ID。
 */
export function isReplyCandidate(
  meta: ReplyMeta,
  scope: {
    readonly rootIds: ReadonlySet<string>;
    readonly factoryIds: ReadonlySet<string>;
    readonly seen: ReadonlySet<string>;
    readonly factoryResolved: ReadonlySet<string>;
  },
): boolean {
  return (
    scope.rootIds.has(meta.rootId) &&
    !scope.factoryIds.has(meta.id) &&
    !scope.seen.has(meta.id) &&
    meta.state === "SUBMITTED" &&
    (!meta.resolved || scope.factoryResolved.has(meta.rootId)) &&
    meta.createdAt.getTime() > meta.rootCreatedAt.getTime()
  );
}
